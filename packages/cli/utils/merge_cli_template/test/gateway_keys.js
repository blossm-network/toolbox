import assert from "node:assert/strict";

import gatewayKeys from "../src/gateway_keys.js";
import callerBindings, {
  bucketBindings,
} from "../src/write_build/caller_bindings.js";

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

  it("renders as leave to decrypt that key and to read the secrets bucket", () => {
    const member = "blossm-gateway@blossm-dev.iam.gserviceaccount.com";
    const keys = gatewayKeys({ procedure: "command-gateway", ...where });
    const granted = callerBindings({
      procedure: "command-gateway",
      keys,
      buckets: { secretBucket: "secrets", ...where },
      cloudRun: { serviceAccount: member },
      serviceName: "own-service",
      region: "us-east1",
      project: "blossm-dev",
    }).map(({ args }) => args.join(" "));
    assert.equal(granted.length, 2);
    assert.match(granted[0], /kms keys add-iam-policy-binding caller-hmac-key/);
    assert.match(granted[0], /--keyring=secrets-bucket/);
    assert.match(granted[0], /roles\/cloudkms\.cryptoKeyDecrypter/);
    assert.match(granted[1], /gs:\/\/secrets/);
    assert.equal(
      bucketBindings({
        keys,
        secretBucket: "secrets",
        ...where,
        member,
        project: "blossm-dev",
      }).length,
      1,
    );
  });
});
