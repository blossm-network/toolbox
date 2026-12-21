import assert from "node:assert/strict";
import { replace, restore, fake } from "sinon";
import secret from "../index.js";
import deps from "../deps.js";

describe("Secret concurrency and recovery", () => {
  afterEach(restore);
  it("keeps concurrent same-key uploads isolated in memory", async () => {
    let arrived = 0;
    let release;
    const bothArrived = new Promise((resolve) => {
      release = resolve;
    });
    const uploaded = new Map();
    replace(deps, "createKey", fake.resolves());
    replace(deps, "encrypt", async ({ message }) => `ciphertext:${message}`);
    replace(deps, "uploadBuffer", async ({ buffer, bucket, destination }) => {
      if (++arrived === 2) release();
      await bothArrived;
      uploaded.set(`${bucket}/${destination}`, buffer.toString("utf8"));
    });
    await Promise.all([
      secret.create("same-key", "A", { bucket: "bucket-A" }),
      secret.create("same-key", "B", { bucket: "bucket-B" }),
    ]);
    assert.equal(
      uploaded.get("bucket-A/same-key.txt.encrypted"),
      "ciphertext:A",
    );
    assert.equal(
      uploaded.get("bucket-B/same-key.txt.encrypted"),
      "ciphertext:B",
    );
  });
  it("surfaces upload failures directly", async () => {
    const failure = new Error("upload failed");
    replace(deps, "createKey", fake.resolves());
    replace(deps, "encrypt", fake.resolves("cipher"));
    replace(deps, "uploadBuffer", fake.rejects(failure));
    await assert.rejects(
      secret.create("key", "dummy"),
      (error) => error === failure,
    );
  });
  it("surfaces download failures without calling decrypt", async () => {
    const failure = new Error("download failed");
    const decrypt = fake();
    replace(deps, "downloadBuffer", fake.rejects(failure));
    replace(deps, "decrypt", decrypt);
    await assert.rejects(secret.get("key"), (error) => error === failure);
    assert.equal(decrypt.callCount, 0);
  });
  it("surfaces KMS permission failures instead of treating them as existing keys", async () => {
    const failure = Object.assign(new Error("permission denied"), { code: 7 });
    replace(deps, "createKey", fake.rejects(failure));
    const encrypt = fake.resolves("cipher");
    replace(deps, "encrypt", encrypt);
    replace(deps, "uploadBuffer", fake.resolves());
    await assert.rejects(
      secret.create("key", "dummy"),
      (error) => error === failure,
    );
    assert.equal(encrypt.callCount, 0);
  });
});
