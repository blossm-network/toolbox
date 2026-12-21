import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replace, restore, fake } from "sinon";
import secret from "../index.js";
import deps from "../deps.js";

describe("Secret in-memory buffer handling", () => {
  let directory;
  let originalCwd;
  beforeEach(async () => {
    originalCwd = process.cwd();
    directory = await mkdtemp(join(tmpdir(), "blossm-secret-"));
    process.chdir(directory);
  });
  afterEach(async () => {
    restore();
    process.chdir(originalCwd);
    await rm(directory, { recursive: true, force: true });
  });

  it("uploads concurrent same-key ciphertexts in memory without writing files to cwd", async () => {
    replace(deps, "createKey", fake.resolves());
    replace(deps, "encrypt", async ({ message }) => `cipher:${message}`);
    let arrived = 0;
    let release;
    const ready = new Promise((resolve) => {
      release = resolve;
    });
    const uploaded = new Map();
    replace(deps, "uploadBuffer", async ({ bucket, buffer, destination }) => {
      if (++arrived === 2) release();
      await ready;
      assert.equal(destination, "same-key.txt.encrypted");
      uploaded.set(bucket, buffer.toString("utf8"));
    });
    await Promise.all([
      secret.create("same-key", "A", { bucket: "bucket-A" }),
      secret.create("same-key", "B", { bucket: "bucket-B" }),
    ]);
    assert.equal(uploaded.get("bucket-A"), "cipher:A");
    assert.equal(uploaded.get("bucket-B"), "cipher:B");
    assert.deepEqual(await readdir(directory), []);
  });

  it("preserves download failure without invoking decrypt or creating files", async () => {
    const failure = new Error("download interrupted");
    replace(deps, "downloadBuffer", fake.rejects(failure));
    const decrypt = fake();
    replace(deps, "decrypt", decrypt);
    await assert.rejects(secret.get("fixture"), (error) => error === failure);
    assert.equal(decrypt.callCount, 0);
    assert.deepEqual(await readdir(directory), []);
  });

  it("preserves even a falsy download rejection", async () => {
    replace(deps, "downloadBuffer", async () => {
      throw undefined;
    });
    await secret.get("fixture").then(
      () => assert.fail("expected rejection"),
      (error) => assert.equal(error, undefined),
    );
    assert.deepEqual(await readdir(directory), []);
  });
});
