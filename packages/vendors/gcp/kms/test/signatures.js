import assert from "node:assert/strict";
import crypto from "node:crypto";
import { replace, restore, useFakeTimers } from "sinon";
import kms from "../index.js";

const message = "a message";
const algorithm = "ML-DSA-65";
const FIVE_MINUTES = 5 * 60 * 1000;

const mlDsa = (type = "ml-dsa-65") => {
  const pair = crypto.generateKeyPairSync(type);
  return {
    pair,
    state: "ENABLED",
    algorithm: `PQ_SIGN_${type.toUpperCase().replace(/-/g, "_")}`,
  };
};
const ellipticCurve = () => ({
  pair: crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }),
  state: "ENABLED",
  algorithm: "EC_SIGN_P256_SHA256",
});
const refusal = (code) => Object.assign(new Error("refused"), { code });

// One KMS key, as its versions by number. Each test names its own project,
// since the package caches by key.
let project = 0;
const keyOf = (versions) => {
  const calls = { getPublicKey: 0, list: 0 };
  const numbered = (name) => versions[name.split("/").pop()];
  replace(kms.__client, "getPublicKey", async ({ name, publicKeyFormat }) => {
    calls.getPublicKey++;
    assert.equal(publicKeyFormat, "NIST_PQC");
    const version = numbered(name);
    if (!version) throw refusal(5);
    if (version.state != "ENABLED") throw refusal(9);
    if (!version.algorithm.startsWith("PQ_")) throw refusal(3);
    return [
      {
        algorithm: version.algorithm,
        publicKey: {
          data: Buffer.from(
            version.pair.publicKey.export({ format: "jwk" }).pub,
            "base64url",
          ),
        },
      },
    ];
  });
  replace(kms.__client, "listCryptoKeyVersions", async ({ parent }) => {
    calls.list++;
    return [
      Object.entries(versions).map(([number, { state, algorithm }]) => ({
        name: `${parent}/cryptoKeyVersions/${number}`,
        state,
        algorithm,
      })),
    ];
  });
  replace(kms.__client, "asymmetricSign", async ({ name, data }) => [
    { signature: crypto.sign(null, data, numbered(name).pair.privateKey) },
  ]);
  return {
    calls,
    key: {
      project: `project-${project++}`,
      location: "global",
      ring: "ring",
      key: "key",
    },
  };
};

describe("KMS signatures", () => {
  afterEach(restore);

  it("signs with the newest enabled ML-DSA version and verifies by the version named", async () => {
    const { key } = keyOf({
      1: mlDsa(),
      2: ellipticCurve(),
      3: mlDsa(),
      4: { ...mlDsa(), state: "DISABLED" },
      5: ellipticCurve(),
    });
    const { keyId, signFn } = await kms.signer(key);
    assert.equal(keyId, "key-3");
    const signature = await signFn(message);
    const verify = kms.verify(key);
    assert.equal(await verify({ message, signature, keyId, algorithm }), true);
    assert.equal(
      await verify({ message: "another", signature, keyId, algorithm }),
      false,
    );
    assert.equal(
      await verify({ message, signature, keyId: "key-1", algorithm }),
      false,
    );
    assert.equal(
      await verify({ message, signature, keyId: "other-3", algorithm }),
      false,
    );
    assert.equal(
      await verify({ message, signature, keyId: "3", algorithm }),
      false,
    );
  });

  it("gives a version's public key as PEM and all enabled versions as AKP JWKs", async () => {
    const v1 = mlDsa();
    const v3 = mlDsa();
    const { key } = keyOf({
      1: v1,
      2: { ...mlDsa(), state: "DISABLED" },
      3: v3,
      4: ellipticCurve(),
    });
    assert.equal(
      await kms.publicKey({ ...key, version: "1" }),
      v1.pair.publicKey.export({ type: "spki", format: "pem" }),
    );
    assert.equal(
      await kms.publicKey({ ...key, version: "key-1" }),
      v1.pair.publicKey.export({ type: "spki", format: "pem" }),
    );
    assert.equal(
      await kms.publicKey({ ...key, version: "other-1" }),
      undefined,
    );
    assert.deepEqual(await kms.publicKeys(key), [
      {
        kty: "AKP",
        alg: "ML-DSA-65",
        use: "sig",
        kid: "key-3",
        pub: v3.pair.publicKey.export({ format: "jwk" }).pub,
      },
      {
        kty: "AKP",
        alg: "ML-DSA-65",
        use: "sig",
        kid: "key-1",
        pub: v1.pair.publicKey.export({ format: "jwk" }).pub,
      },
    ]);
  });

  it("refuses a version that is absent, disabled, of another algorithm or not a valid kid", async () => {
    const versions = {
      1: mlDsa(),
      2: ellipticCurve(),
      3: { ...mlDsa(), state: "DISABLED" },
      4: mlDsa("ml-dsa-44"),
    };
    const { key, calls } = keyOf(versions);
    const signed = (version) =>
      crypto
        .sign(null, Buffer.from(message), version.pair.privateKey)
        .toString("base64");
    const verify = kms.verify(key);
    for (const [keyId, version] of [
      ["key-9", versions[1]],
      ["key-2", versions[2]],
      ["key-3", versions[3]],
      // A real signature by a real version, of an algorithm not asked for.
      ["key-4", versions[4]],
    ])
      assert.equal(
        await verify({ message, signature: signed(version), keyId, algorithm }),
        false,
        keyId,
      );
    const asked = calls.getPublicKey;
    for (const keyId of [
      "1",
      "other-1",
      "key-1/../1",
      "key-01",
      "",
      " key-1",
      "key-1e0",
      undefined,
      1.5,
    ])
      assert.equal(
        await verify({
          message,
          signature: signed(versions[1]),
          keyId,
          algorithm,
        }),
        false,
        `${keyId}`,
      );
    // What is not a valid namespaced kid never reaches KMS.
    assert.equal(calls.getPublicKey, asked);
    // No algorithm asked for is no algorithm accepted.
    assert.equal(
      await verify({ message, signature: signed(versions[1]), keyId: "key-1" }),
      false,
    );
  });

  it("moves to a new version and drops a disabled one within five minutes", async () => {
    const clock = useFakeTimers(Date.now());
    try {
      const versions = { 1: mlDsa() };
      const { key, calls } = keyOf(versions);
      const first = await kms.signer(key);
      const signature = await first.signFn(message);
      const verify = kms.verify(key);
      const verified = () =>
        verify({ message, signature, keyId: "key-1", algorithm });
      assert.equal(await verified(), true);

      versions[2] = mlDsa();
      versions[1].state = "DISABLED";
      assert.equal((await kms.signer(key)).keyId, "key-1");
      assert.equal(await verified(), true);
      assert.deepEqual(calls, { getPublicKey: 1, list: 1 });

      clock.tick(FIVE_MINUTES);
      assert.equal((await kms.signer(key)).keyId, "key-2");
      assert.equal(await verified(), false);
    } finally {
      clock.restore();
    }
  });

  it("does not read a KMS failure as a wrong signature", async () => {
    const version = mlDsa();
    const { key } = keyOf({ 1: version });
    const { signFn } = await kms.signer(key);
    const signature = await signFn(message);
    const working = kms.__client.getPublicKey;
    const failure = new Error("unavailable");
    kms.__client.getPublicKey = async () => {
      throw failure;
    };
    const verify = kms.verify(key);
    await assert.rejects(
      verify({ message, signature, keyId: "key-1", algorithm }),
      failure,
    );
    kms.__client.getPublicKey = working;
    assert.equal(
      await verify({ message, signature, keyId: "key-1", algorithm }),
      true,
    );
  });

  it("has nothing to sign with when no ML-DSA version is enabled", async () => {
    const { key } = keyOf({
      1: ellipticCurve(),
      2: { ...mlDsa(), state: "DISABLED" },
    });
    await assert.rejects(kms.signer(key), /no enabled ML-DSA version/);
  });

  it("signs in another encoding", async () => {
    const { key } = keyOf({ 1: mlDsa() });
    const signature = await kms.sign({
      ...key,
      version: "1",
      message,
      format: "hex",
    });
    assert.equal(
      await kms.verify(key)({
        message,
        signature,
        keyId: "key-1",
        algorithm,
        format: "hex",
      }),
      true,
    );
  });

  it("rejects floods of unknown numeric kids locally with zero getPublicKey calls and no positive cache eviction", async () => {
    const { key, calls } = keyOf({ 1: mlDsa() });
    const { signFn } = await kms.signer(key);
    const signature = await signFn(message);
    const verify = kms.verify(key);

    assert.equal(
      await verify({ message, signature, keyId: "key-1", algorithm }),
      true,
    );
    assert.deepEqual(calls, { getPublicKey: 1, list: 1 });

    for (let bogus = 1000; bogus < 1200; bogus++) {
      assert.equal(
        await verify({
          message,
          signature,
          keyId: `key-${bogus}`,
          algorithm,
        }),
        false,
      );
    }
    assert.equal(
      await verify({ message, signature, keyId: "key-1", algorithm }),
      true,
    );
    assert.deepEqual(calls, { getPublicKey: 1, list: 1 });
  });
});
