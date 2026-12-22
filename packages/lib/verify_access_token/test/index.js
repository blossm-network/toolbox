import assert from "node:assert/strict";
import crypto from "node:crypto";
import { fake, replace, restore, useFakeTimers } from "sinon";
import verifyAccessToken from "../index.js";

import deps from "../deps.js";

const message = "a message";
const algorithm = "ML-DSA-65";
const keyPair = (type = "ml-dsa-65") => crypto.generateKeyPairSync(type);
const jwkOf = (key, kid, alg = algorithm) => {
  const exported = key.publicKey.export({ format: "jwk" });
  return {
    kty: exported.kty,
    alg,
    use: "sig",
    kid,
    pub: exported.pub,
  };
};
const signed = (key, keyId = "access-1") => ({
  message,
  signature: crypto
    .sign(null, Buffer.from(message), key.privateKey)
    .toString("base64"),
  keyId,
  algorithm,
});
const jwksResponse = (entries) => ({
  statusCode: 200,
  body: JSON.stringify({ keys: entries }),
});
const url = () => `https://keys.test/${crypto.randomUUID()}/.well-known/jwks.json`;

describe("Verify access token", () => {
  afterEach(restore);

  it("verifies against the namespaced kid from a single JWKS fetch", async () => {
    const versions = { 1: keyPair(), 2: keyPair() };
    const get = fake(async () =>
      jwksResponse([
        jwkOf(versions[2], "access-2"),
        jwkOf(versions[1], "access-1"),
      ]),
    );
    replace(deps, "get", get);
    const source = url();
    const verify = verifyAccessToken({ url: source, key: "access" });
    assert.equal(await verify(signed(versions[2], "access-2")), true);
    assert.deepEqual(get.firstCall.args, [source, {}]);
    assert.equal(await verify(signed(versions[2], "access-1")), false);
    assert.equal(await verify(signed(versions[1], "access-1")), true);
    assert.equal(await verify(signed(versions[2], "access-2")), true);
    // All versions served from one cached JWKS fetch.
    assert.equal(get.callCount, 1);
  });

  it("refuses a kid absent from JWKS and rate-limits negative refreshes", async () => {
    const get = fake(async () => jwksResponse([]));
    replace(deps, "get", get);
    const verify = verifyAccessToken({ url: url(), key: "access" });
    assert.equal(await verify(signed(keyPair(), "access-7")), false);
    assert.equal(await verify(signed(keyPair(), "access-7")), false);
    assert.equal(get.callCount, 1);
  });

  it("refuses a key of an algorithm that was not asked for", async () => {
    const weaker = keyPair("ml-dsa-44");
    const curve = crypto.generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    for (const [key, alg] of [
      [weaker, "ML-DSA-44"],
      [curve, "ES256"],
    ]) {
      replace(deps, "get", async () =>
        jwksResponse([jwkOf(key, "access-1", alg)]),
      );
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
          keyId: "access-1",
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
    answer = jwksResponse([jwkOf(key, "access-1")]);
    assert.equal(await verify(signed(key)), true);
  });

  it("keeps differently configured key sources separate and enforces key prefix", async () => {
    const a = keyPair();
    const b = keyPair();
    const urlA = url();
    const get = fake(async (source) =>
      jwksResponse([jwkOf(source === urlA ? a : b, "access-1")]),
    );
    replace(deps, "get", get);
    const verifyA = verifyAccessToken({ url: urlA, key: "access" });
    const verifyB = verifyAccessToken({ url: url(), key: "access" });
    assert.equal(await verifyA(signed(a, "access-1")), true);
    assert.equal(await verifyA(signed(a, "updates-1")), false);
    assert.equal(await verifyB(signed(a, "access-1")), false);
    assert.equal(await verifyB(signed(b, "access-1")), true);
    assert.equal(get.callCount, 2);
  });

  it("bounds the shared cache and supports bypassing it", async () => {
    const key = keyPair();
    const get = fake(async () => jwksResponse([jwkOf(key, "access-1")]));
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

  it("drops a keyset five minutes after fetching it, so a disabled version stops verifying", async () => {
    const clock = useFakeTimers(Date.now());
    try {
      const key = keyPair();
      let answer = jwksResponse([jwkOf(key, "access-1")]);
      replace(deps, "get", async () => answer);
      const verify = verifyAccessToken({ url: url() });
      assert.equal(await verify(signed(key)), true);
      answer = jwksResponse([]);
      assert.equal(await verify(signed(key)), true);
      clock.tick(5 * 60 * 1000);
      assert.equal(await verify(signed(key)), false);
    } finally {
      clock.restore();
    }
  });

  it("rejects malformed kids before fetching and keeps negative lookups from evicting valid keysets", async () => {
    const key = keyPair();
    const get = fake(async () => jwksResponse([jwkOf(key, "access-1")]));
    replace(deps, "get", get);
    const verify = verifyAccessToken({ url: url(), key: "access" });

    for (const bad of ["1", "access-1/../1", "access-01", "", "abc", "updates-1", undefined])
      assert.equal(await verify({ ...signed(key), keyId: bad }), false);
    assert.equal(get.callCount, 0);

    assert.equal(await verify(signed(key, "access-1")), true);
    assert.equal(get.callCount, 1);

    for (let bogus = 100; bogus < 300; bogus++)
      assert.equal(await verify(signed(key, `access-${bogus}`)), false);

    // Valid keyset must still be cached despite 200 distinct misses within cooldown.
    assert.equal(get.callCount, 1);
    assert.equal(await verify(signed(key, "access-1")), true);
    assert.equal(get.callCount, 1);
  });

  it("forwards extra query parameters and caches distinct keys separately", async () => {
    const accessKey = keyPair();
    const updatesKey = keyPair();
    const get = fake(async (_, { query } = {}) =>
      jwksResponse([
        query?.key == "updates"
          ? jwkOf(updatesKey, "updates-1")
          : jwkOf(accessKey, "access-1"),
      ]),
    );
    replace(deps, "get", get);
    const source = url();
    const verifyAccess = verifyAccessToken({ url: source, key: "access" });
    const verifyUpdates = verifyAccessToken({
      url: source,
      key: "updates",
      query: { key: "updates" },
    });

    assert.equal(await verifyAccess(signed(accessKey, "access-1")), true);
    assert.equal(await verifyUpdates(signed(updatesKey, "updates-1")), true);
    assert.equal(await verifyUpdates(signed(accessKey, "access-1")), false);
    assert.equal(await verifyUpdates(signed(accessKey, "updates-1")), false);
    assert.deepEqual(get.secondCall.args, [
      source,
      { query: { key: "updates" } },
    ]);
    assert.equal(get.callCount, 2);
  });
});
