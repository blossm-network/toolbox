import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { cliDir } from "./load.js";
import stubServer, { secretValue } from "../src/test/doubles/stub_server.js";

// The doubles as a procedure of a hermetic network test loads them: in a
// process of its own, started with the preload, naming the cloud packages by
// their real names. Two processes stand for two procedures of one run.
const preload = path.join(cliDir, "blossm/src/test/doubles/preload.mjs");
const execFile = promisify(execFileCallback);

describe("Hermetic network test doubles", function () {
  this.timeout(30000);
  let stub;
  let peer;

  // What a process of the run prints when it runs `script`, as JSON. Never
  // waited for synchronously: the stub it asks is served by this process.
  const procedure = async (script, env = {}) =>
    JSON.parse(
      (
        await execFile(
          process.execPath,
          ["--import", preload, "--input-type=module", "-e", script],
          {
            cwd: cliDir,
            env: { PATH: "", BLOSSM_TEST_STUB: stub.url, ...env },
            timeout: 20000,
          },
        )
      ).stdout,
    );

  before(async () => {
    stub = await stubServer({
      roles: [path.join(cliDir, "blossm/package.json")],
      secrets: { named: "stated" },
    });
    peer = http.createServer((request, response) =>
      response.end(`${request.method} ${request.url}`),
    );
    await new Promise((resolve) => peer.listen(0, "127.0.0.1", resolve));
  });
  after(async () => {
    await stub.close();
    await new Promise((resolve) => peer.close(resolve));
  });

  it("shares one keyring between the processes of a run", async () => {
    const key = { ring: "jwt", key: "access" };
    const made = await procedure(`
      import kms from "@blossm/gcp-kms";
      const key = ${JSON.stringify(key)};
      const { keyId, signFn } = await kms.signer(key);
      console.log(JSON.stringify({
        keyId,
        signature: await signFn("a token"),
        sealed: await kms.encrypt({ ...key, message: "a secret" }),
        pem: await kms.publicKey({ ...key, version: keyId }),
      }));
    `);
    assert.equal(made.keyId, "access-1");
    const read = await procedure(`
      import kms from "@blossm/gcp-kms";
      const key = ${JSON.stringify(key)};
      const made = ${JSON.stringify(made)};
      const verify = (ring, message, keyId = made.keyId) =>
        kms.verify({ ...key, ring })({
          message, signature: made.signature, keyId, algorithm: "ML-DSA-65",
        });
      const [jwk] = await kms.publicKeys(key);
      console.log(JSON.stringify({
        verified: await verify("jwt", "a token"),
        otherMessage: await verify("jwt", "another token"),
        otherRing: await verify("other", "a token"),
        otherVersion: await verify("jwt", "a token", "access-2"),
        opened: await kms.decrypt({ ...key, message: made.sealed }),
        samePem: (await kms.publicKey({ ...key, version: 1 })) == made.pem,
        noVersion: (await kms.publicKey({ ...key, version: 2 })) ?? null,
        jwk: { kty: jwk.kty, alg: jwk.alg, kid: jwk.kid, use: jwk.use },
      }));
    `);
    assert.deepEqual(read, {
      verified: true,
      otherMessage: false,
      otherRing: false,
      otherVersion: false,
      opened: "a secret",
      samePem: true,
      noVersion: null,
      jwk: { kty: "AKP", alg: "ML-DSA-65", kid: "access-1", use: "sig" },
    });
  });

  it("answers for secrets, roles, topics and tokens without a cloud client", async () => {
    const answers = await procedure(`
      import secret from "@blossm/gcp-secret";
      import storage from "@blossm/gcp-storage";
      import pubsub, { __pubsub } from "@blossm/gcp-pubsub";
      import token, { resetCache } from "@blossm/gcp-token";
      resetCache();
      await pubsub.create("some-topic");
      await pubsub.publish({ some: "data" }, "some-topic");
      await secret.create("made", "later");
      const [roles] = await storage.downloadContents({ bucket: "roles" });
      console.log(JSON.stringify({
        unnamed: await secret.get("unnamed"),
        named: await secret.get("named"),
        made: await secret.get("made"),
        roles: JSON.parse(roles).name,
        exists: await pubsub.exists("some-topic"),
        client: __pubsub,
        token: await token({ name: "some-name", hash: "some-hash" }),
        metadata: (await fetch("http://metadata.google.internal/computeMetadata/v1/")).status,
      }));
    `);
    assert.deepEqual(answers, {
      unnamed: secretValue("unnamed"),
      named: "stated",
      made: "later",
      roles: "@blossm/cli",
      exists: false,
      client: {},
      token: null,
      metadata: 404,
    });
  });

  it("sends a call to the host the run mapped, and refuses any other as it is made", async () => {
    const calls = await procedure(
      `
      const call = async (url, options) => {
        try { return await (await fetch(url, options)).text(); }
        catch (error) { return error.message; }
      };
      console.log(JSON.stringify({
        mapped: await call("http://some-hash.local.network/some/path?a=1", { method: "POST" }),
        asUrl: await call(new URL("https://some-hash.local.network/")),
        unmapped: await call("http://some-account-service.some.account-network/"),
      }));
    `,
      {
        BLOSSM_TEST_ROUTES: JSON.stringify({
          "some-hash.local.network": `127.0.0.1:${peer.address().port}`,
        }),
      },
    );
    assert.equal(calls.mapped, "POST /some/path?a=1");
    assert.equal(calls.asUrl, "GET /");
    assert.match(
      calls.unmapped,
      /^Unmapped host some-account-service\.some\.account-network:/,
    );
  });
});
