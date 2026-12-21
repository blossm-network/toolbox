import assert from "node:assert/strict";
import crypto from "node:crypto";
import { fake, replace, restore, useFakeTimers } from "sinon";
import verifyAccessToken from "../index.js";

import deps from "../deps.js";

const message = "a message";
const algorithm = "ML-DSA-65";
const keyPair = (type = "ml-dsa-65") => crypto.generateKeyPairSync(type);
const signed = (key, keyId = "1") => ({
  message,
  signature: crypto
    .sign(null, Buffer.from(message), key.privateKey)
    .toString("base64"),
  keyId,
  algorithm,
});
const found = (key) => ({
  statusCode: 200,
  body: JSON.stringify({
    key: key.publicKey.export({ type: "spki", format: "pem" }),
  }),
});
const url = () => `https://keys.test/${crypto.randomUUID()}`;

describe("Verify access token", () => {
  afterEach(restore);

  it("verifies against the key version the signature names", async () => {
    const versions = { 1: keyPair(), 2: keyPair() };
    const get = fake(async (_, { query }) => found(versions[query.version]));
    replace(deps, "get", get);
    const source = url();
    const verify = verifyAccessToken({ url: source });
    assert.equal(await verify(signed(versions[2], "2")), true);
    assert.deepEqual(get.firstCall.args, [source, { query: { version: "2" } }]);
    assert.equal(await verify(signed(versions[2], "1")), false);
    assert.equal(await verify(signed(versions[1], "1")), true);
    assert.equal(await verify(signed(versions[2], "2")), true);
    assert.equal(get.callCount, 2);
  });

  it("refuses a version the source does not have, and remembers that", async () => {
    const get = fake(async () => ({ statusCode: 404, body: "{}" }));
    replace(deps, "get", get);
    const verify = verifyAccessToken({ url: url() });
    assert.equal(await verify(signed(keyPair(), "7")), false);
    assert.equal(await verify(signed(keyPair(), "7")), false);
    assert.equal(get.callCount, 1);
  });

  it("refuses a key of an algorithm that was not asked for", async () => {
    const weaker = keyPair("ml-dsa-44");
    const curve = crypto.generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    for (const key of [weaker, curve]) {
      replace(deps, "get", async () => found(key));
      const signature = crypto
        .sign(
          key == curve ? "sha256" : null,
          Buffer.from(message),
          key.privateKey,
        )
        .toString("base64");
      assert.equal(
        await verifyAccessToken({ url: url() })({
          message,
          signature,
          keyId: "1",
          algorithm,
        }),
        false,
      );
      restore();
    }
  });

  it("does not read a failing source as a wrong signature", async () => {
    const key = keyPair();
    let answer = { statusCode: 503, body: "" };
    replace(deps, "get", async () => answer);
    const verify = verifyAccessToken({ url: url() });
    await assert.rejects(verify(signed(key)), /answered 503/);
    answer = found(key);
    assert.equal(await verify(signed(key)), true);
  });

  it("keeps differently configured key sources separate", async () => {
    const a = keyPair();
    const b = keyPair();
    const urlA = url();
    const get = fake(async (source) => found(source === urlA ? a : b));
    replace(deps, "get", get);
    const verifyA = verifyAccessToken({ url: urlA });
    const verifyB = verifyAccessToken({ url: url() });
    assert.equal(await verifyA(signed(a)), true);
    assert.equal(await verifyB(signed(a)), false);
    assert.equal(await verifyB(signed(b)), true);
    assert.equal(get.callCount, 2);
  });

  it("bounds the shared cache and supports bypassing it", async () => {
    const key = keyPair();
    const get = fake(async () => found(key));
    replace(deps, "get", get);
    const prefix = url();
    for (let index = 0; index < 101; index++)
      assert.equal(
        await verifyAccessToken({ url: `${prefix}/${index}` })(signed(key)),
        true,
      );
    await verifyAccessToken({ url: `${prefix}/100` })(signed(key));
    assert.equal(get.callCount, 101);
    await verifyAccessToken({ url: `${prefix}/0` })(signed(key));
    assert.equal(get.callCount, 102);
    await verifyAccessToken({ url: `${prefix}/0`, cacheMilliseconds: 0 })(
      signed(key),
    );
    assert.equal(get.callCount, 103);
  });

  it("drops a key five minutes after fetching it, so a disabled version stops verifying", async () => {
    const clock = useFakeTimers(Date.now());
    try {
      const key = keyPair();
      let answer = found(key);
      replace(deps, "get", async () => answer);
      const verify = verifyAccessToken({ url: url() });
      assert.equal(await verify(signed(key)), true);
      answer = { statusCode: 404, body: "{}" };
      assert.equal(await verify(signed(key)), true);
      clock.tick(5 * 60 * 1000);
      assert.equal(await verify(signed(key)), false);
    } finally {
      clock.restore();
    }
  });

  it("rejects malformed key versions before fetching and keeps negative lookups from evicting valid keys", async () => {
    const key = keyPair();
    const get = fake(async (_, { query }) =>
      query.version == "1" ? found(key) : { statusCode: 404, body: "{}" },
    );
    replace(deps, "get", get);
    const verify = verifyAccessToken({ url: url() });

    for (const bad of ["1/../1", "01", "", "abc", "1e0", undefined])
      assert.equal(await verify({ ...signed(key), keyId: bad }), false);
    assert.equal(get.callCount, 0);

    assert.equal(await verify(signed(key, "1")), true);
    assert.equal(get.callCount, 1);

    for (let bogus = 100; bogus < 300; bogus++)
      assert.equal(await verify(signed(key, `${bogus}`)), false);

    // Valid key version 1 must still be cached despite 200 distinct 404 misses.
    const callsBefore = get.callCount;
    assert.equal(await verify(signed(key, "1")), true);
    assert.equal(get.callCount, callsBefore);
  });

  it("forwards extra query parameters and caches distinct keys separately", async () => {
    const accessKey = keyPair();
    const updatesKey = keyPair();
    const get = fake(async (_, { query }) =>
      found(query.key == "updates" ? updatesKey : accessKey),
    );
    replace(deps, "get", get);
    const source = url();
    const verifyAccess = verifyAccessToken({ url: source });
    const verifyUpdates = verifyAccessToken({
      url: source,
      query: { key: "updates" },
    });

    assert.equal(await verifyAccess(signed(accessKey)), true);
    assert.equal(await verifyUpdates(signed(updatesKey)), true);
    assert.equal(await verifyUpdates(signed(accessKey)), false);
    assert.deepEqual(get.secondCall.args, [
      source,
      { query: { key: "updates", version: "1" } },
    ]);
    assert.equal(get.callCount, 2);
  });
});
