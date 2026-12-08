import assert from "node:assert/strict";

import gatewayKeys from "../src/gateway_keys.js";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import yaml from "yaml";

import writeBuild from "../src/write_build/index.js";

const where = {
  secretBucketKeyRing: "secrets-bucket",
  secretBucketKeyLocation: "global",
};
const callerKey = {
  ring: "secrets-bucket",
  name: "caller-hmac-key",
  location: "global",
  use: "decrypt",
};

describe("Gateway keys", () => {
  it("gives every command gateway the key of the secret it names callers with", () => {
    assert.deepEqual(gatewayKeys({ procedure: "command-gateway", ...where }), [
      callerKey,
    ]);
    const declared = [{ ring: "jwt", name: "challenge", use: "verify" }];
    assert.deepEqual(
      gatewayKeys({ procedure: "command-gateway", keys: declared, ...where }),
      [...declared, callerKey],
    );
  });

  it("gives no other procedure that key", () => {
    const declared = [{ ring: "jwt", name: "access", use: "sign" }];
    for (const procedure of [
      "command",
      "event-store",
      "fact",
      "fact-gateway",
      "view-gateway",
      "view-store",
      "projection",
      "job",
    ]) {
      assert.equal(gatewayKeys({ procedure, ...where }), undefined);
      assert.equal(
        gatewayKeys({ procedure, keys: declared, ...where }),
        declared,
      );
    }
  });

  // The gateway reads the secret before it listens, so the suites' gateway
  // and a new revision both need leave before they start.
  describe("in a generated build", () => {
    const runtime = "blossm-gateway@blossm-dev.iam.gserviceaccount.com";
    const builder = "blossm-build@blossm-dev.iam.gserviceaccount.com";
    const steps = (options) => {
      const directory = fs.mkdtempSync(path.join(tmpdir(), "blossm-keys-"));
      try {
        writeBuild({
          workingDir: directory,
          procedure: "command-gateway",
          keys: gatewayKeys({ procedure: "command-gateway", ...where }),
          secretBucket: "secrets",
          ...where,
          strict: true,
          actions: [],
          events: [],
          domain: "account",
          service: "core",
          region: "us-central1",
          network: "example.test",
          project: "blossm-dev",
          env: "production",
          operationName: "operation",
          operationHash: "hash",
          ...options,
        });
        return yaml
          .parse(fs.readFileSync(path.join(directory, "build.yaml"), "utf8"))
          .steps.map(({ args }) => args.join(" "));
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    };
    const grantsOf = (lines) =>
      lines
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => /caller-hmac-key|gs:\/\/secrets/.test(line));
    const expectGrants = (lines, members) => {
      const grants = grantsOf(lines);
      assert.equal(grants.length, members.length * 2);
      for (const [i, member] of members.entries()) {
        const [key, bucket] = grants.slice(i * 2).map(({ line }) => line);
        assert.match(key, /kms keys add-iam-policy-binding caller-hmac-key/);
        assert.match(key, /--keyring=secrets-bucket/);
        assert.match(key, /--role=roles\/cloudkms\.cryptoKeyDecrypter/);
        assert.match(
          bucket,
          /storage buckets add-iam-policy-binding gs:\/\/secrets/,
        );
        assert.match(bucket, /--role=roles\/storage\.objectViewer/);
        for (const line of [key, bucket])
          assert(line.includes(`--member=serviceAccount:${member}`), line);
      }
      // Every one of them before anything starts or deploys the gateway.
      const first = (pattern) => lines.findIndex((line) => pattern.test(line));
      const last = Math.max(...grants.map(({ index }) => index));
      for (const pattern of [/compose.* up/, /run deploy/]) {
        assert(first(pattern) >= 0, String(pattern));
        assert(last < first(pattern), String(pattern));
      }
    };

    it("lets the build and the runtime identity read the secret before the suites and the deploy", () => {
      expectGrants(
        steps({
          buildServiceAccount: builder,
          cloudRun: { serviceAccount: runtime },
        }),
        [builder, runtime],
      );
    });

    it("lets the default identities too", () => {
      expectGrants(steps(), [
        "${SERVICE_ACCOUNT_EMAIL}",
        "${PROJECT_NUMBER}-compute@developer.gserviceaccount.com",
      ]);
    });

    it("grants once when one account builds and runs", () => {
      expectGrants(
        steps({
          buildServiceAccount: runtime,
          cloudRun: { serviceAccount: runtime },
        }),
        [runtime],
      );
    });

    it("lets only the build identity when nothing is deployed", () => {
      const lines = steps({ strict: false, buildServiceAccount: builder });
      assert.equal(grantsOf(lines).length, 2);
      assert(grantsOf(lines).every(({ line }) => line.includes(builder)));
    });
  });
});
