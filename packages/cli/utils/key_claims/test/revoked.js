import assert from "node:assert/strict";
import rpcDeps from "@blossm/rpc/deps.js";
import revokedKeyCheck from "../revoked.js";

describe("Revoked key check", () => {
  const core = "core.network";
  const satellite = "satellite.network";
  const key = { root: "node-key-root" };

  const ask = async ({ network, coreNetwork = core, answer }) => {
    const requests = [];
    const get = rpcDeps.get;
    const env = { ...process.env };
    Object.assign(process.env, {
      NETWORK: network,
      HOST: "some-host",
      GCP_REGION: "us-east1",
      GCP_COMPUTE_URL_ID: "id",
      NODE_ENV: "production",
    });
    if (coreNetwork) process.env.CORE_NETWORK = coreNetwork;
    else delete process.env.CORE_NETWORK;
    rpcDeps.get = async (url, options) => {
      requests.push({ url, ...options });
      return answer();
    };
    try {
      await revokedKeyCheck({
        key,
        token: {
          internalFn: async () => ({ token: "service-token", type: "Bearer" }),
          externalFn: () => ({ token: "node-token", type: "Bearer" }),
        },
      });
      return { requests };
    } catch (error) {
      return { requests, error };
    } finally {
      rpcDeps.get = get;
      for (const k of Object.keys(process.env))
        if (!(k in env)) delete process.env[k];
      Object.assign(process.env, env);
    }
  };

  it("asks core key.valid on a satellite network using externalFn", async () => {
    const { requests, error } = await ask({
      network: satellite,
      answer: () => ({ statusCode: 200, body: JSON.stringify({ valid: true }) }),
    });
    assert.equal(error, undefined);
    assert.deepEqual(requests, [
      {
        url: "https://f.key.system.core.network/valid",
        query: {},
        headers: { authorization: "Bearer node-token" },
      },
    ]);

    const revoked = await ask({
      network: satellite,
      answer: () => ({
        statusCode: 200,
        body: JSON.stringify({ valid: false }),
      }),
    });
    assert.equal(revoked.error.statusCode, 401);
  });

  it("reads key.state directly on the core network using internalFn", async () => {
    const { requests, error } = await ask({
      network: core,
      answer: () => ({
        statusCode: 200,
        body: JSON.stringify({ root: key.root }),
      }),
    });
    assert.equal(error, undefined);
    assert.equal(requests.length, 1);
    assert.match(requests[0].url, /\/node-key-root$/);
    assert.deepEqual(requests[0].headers, {
      authorization: "Bearer service-token",
    });
  });
});
