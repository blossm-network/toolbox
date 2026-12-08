import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import yaml from "yaml";

import gatewayKeys from "../src/gateway_keys.js";
import writeBuild from "../src/write_build/index.js";

const runtime = "blossm-gateway@blossm-dev.iam.gserviceaccount.com";
const builder = "blossm-build@blossm-dev.iam.gserviceaccount.com";
const where = {
  secretBucketKeyRing: "secrets-bucket",
  secretBucketKeyLocation: "global",
};
const named = {
  env: "development",
  runtimeServiceAccounts: { development: runtime },
  buildServiceAccount: builder,
  ...where,
};
const callerKey = {
  ring: "secrets-bucket",
  name: "caller-hmac-key",
  location: "global",
  use: "decrypt",
};

// The steps of a generated deploying build, one line each.
const steps = (options) => {
  const directory = fs.mkdtempSync(path.join(tmpdir(), "blossm-keys-"));
  try {
    writeBuild({
      workingDir: directory,
      secretBucket: "secrets",
      ...where,
      strict: true,
      actions: [],
      events: [],
      name: "read",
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
const first = (lines, pattern) => lines.findIndex((line) => pattern.test(line));
const indexes = (lines, pattern) =>
  lines.flatMap((line, index) => (pattern.test(line) ? [index] : []));

describe("Gateway keys", () => {
  it("gives a command gateway the key of the secret it names callers with", () => {
    assert.deepEqual(gatewayKeys({ procedure: "command-gateway", ...named }), [
      callerKey,
    ]);
  });

  it("gives no other procedure that key, whatever identities it has", () => {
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
      assert.deepEqual(gatewayKeys({ procedure, ...named }), []);
      assert.deepEqual(gatewayKeys({ procedure, env: "development" }), []);
    }
  });

  it("refuses a command gateway without a build identity and a runtime identity of its own", () => {
    for (const missing of [
      { buildServiceAccount: undefined },
      { runtimeServiceAccounts: undefined },
      // Named for another environment only: this one would run as a default.
      { runtimeServiceAccounts: { production: runtime } },
      { buildServiceAccount: undefined, runtimeServiceAccounts: undefined },
    ])
      assert.throws(
        () =>
          gatewayKeys({ procedure: "command-gateway", ...named, ...missing }),
        {
          message:
            "A command gateway needs a build identity (buildServiceAccounts.development in config.yaml) and a runtime identity of its own (runtimeServiceAccounts.development in its blossm.yaml).",
        },
      );
  });

  // The gateway reads the secret before it listens, so the suites' gateway
  // and a new revision both need leave before they start.
  describe("in a generated build", () => {
    const gateway = (options) =>
      steps({
        procedure: "command-gateway",
        startupKeys: gatewayKeys({ procedure: "command-gateway", ...named }),
        buildServiceAccount: builder,
        cloudRun: { serviceAccount: runtime },
        ...options,
      });
    const secret = /caller-hmac-key|gs:\/\/secrets/;

    it("lets the build and the runtime identity read the secret before the suites and the deploy", () => {
      const lines = gateway();
      const grants = indexes(lines, secret);
      assert.equal(grants.length, 4);
      for (const [i, member] of [builder, runtime].entries()) {
        const [key, bucket] = grants
          .slice(i * 2, i * 2 + 2)
          .map((n) => lines[n]);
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
      for (const pattern of [/compose.* up/, /run deploy/]) {
        assert(first(lines, pattern) >= 0, String(pattern));
        assert(Math.max(...grants) < first(lines, pattern), String(pattern));
      }
    });

    it("names no default account anywhere", () => {
      for (const strict of [true, false])
        for (const line of gateway({ strict }))
          assert.doesNotMatch(
            line,
            /PROJECT_NUMBER|SERVICE_ACCOUNT_EMAIL|compute@developer|@cloudbuild|serviceAccount:(undefined|null|\s|$)/,
          );
    });

    it("lets only the build identity when nothing is deployed", () => {
      const lines = gateway({ strict: false });
      const grants = indexes(lines, secret);
      assert.equal(grants.length, 2);
      assert(grants.every((n) => lines[n].includes(builder)));
    });

    // As before this key existed: a declared key goes to the build identity
    // first, and to the runtime identity once the service is deployed.
    it("leaves a command's grants where they were", () => {
      const keys = [{ ring: "secrets-bucket", name: "hmac", use: "decrypt" }];
      const options = {
        procedure: "command",
        keys,
        buildServiceAccount: builder,
        cloudRun: { serviceAccount: runtime },
      };
      const lines = steps(options);
      assert.deepEqual(
        lines,
        steps({
          ...options,
          startupKeys: gatewayKeys({ procedure: "command", ...named }),
        }),
      );
      assert.equal(indexes(lines, /caller-hmac-key/).length, 0);
      const deploy = first(lines, /run deploy/);
      const of = (member) =>
        indexes(
          lines,
          /keys add-iam-policy-binding hmac|gs:\/\/secrets/,
        ).filter((n) => lines[n].includes(member));
      assert.deepEqual(of(builder), [0, 1]);
      assert.equal(of(runtime).length, 2);
      assert(of(runtime).every((n) => n > deploy));
      // And none at all for a runtime that is not named.
      const unnamed = steps({ ...options, cloudRun: {} });
      assert.equal(
        indexes(unnamed, /keys add-iam-policy-binding hmac|gs:\/\/secrets/)
          .length,
        2,
      );
    });

    it("leaves a store's grants where they were", () => {
      const options = {
        procedure: "event-store",
        buildServiceAccount: builder,
        cloudRun: { serviceAccount: runtime },
      };
      const lines = steps(options);
      assert.deepEqual(
        lines,
        steps({
          ...options,
          startupKeys: gatewayKeys({ procedure: "event-store", ...named }),
        }),
      );
      assert.equal(indexes(lines, secret).length, 0);
      // Its own keys are let to the runtime after the suites, ahead of the deploy.
      const own = indexes(lines, /kms keys add-iam-policy-binding/);
      assert(own.length > 0);
      assert(own.every((n) => lines[n].includes(runtime)));
      assert(Math.min(...own) > first(lines, /compose.* up/));
      assert(Math.max(...own) < first(lines, /run deploy/));
    });
  });
});
