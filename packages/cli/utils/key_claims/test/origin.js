import assert from "node:assert/strict";

import rpcDeps from "@blossm/rpc/deps.js";

import originKeyCheck from "../origin.js";

// The check with everything real but the transport: each request it sends
// is recorded, and `answer` says what comes back.
const core = "core.network";
const satellite = "satellite.network";
const origin = { root: "origin-key-root" };
const userToken = "user-token";

const asked = async ({ network, coreNetwork = core, answer }) => {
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
    await originKeyCheck({
      origin,
      token: {
        internalFn: async () => ({ token: "service-token", type: "Bearer" }),
        externalFn: () => ({ token: userToken, type: "Bearer" }),
      },
    });
    return { requests };
  } catch (error) {
    return { requests, error };
  } finally {
    rpcDeps.get = get;
    for (const key of Object.keys(process.env))
      if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
};

const ok = (body) => () => ({
  statusCode: 200,
  body: typeof body == "string" ? body : JSON.stringify(body),
});
const refusal = (statusCode) => () => ({
  statusCode,
  body: JSON.stringify({ message: "refused" }),
});
const outage = () => {
  throw Object.assign(new Error("connect ECONNREFUSED"), {
    code: "ECONNREFUSED",
  });
};

describe("The key a session comes from", () => {
  describe("on a network that is not the core", () => {
    const check = (answer) => asked({ network: satellite, answer });

    it("asks the core with the caller's own token, and names the key nowhere", async () => {
      const { requests, error } = await check(ok({ valid: true }));
      assert.equal(error, undefined);
      assert.deepEqual(requests, [
        {
          url: "https://f.key.system.core.network/valid",
          query: {},
          headers: { authorization: `Bearer ${userToken}` },
        },
      ]);
      assert(!JSON.stringify(requests).includes(origin.root));
    });

    it("refuses a session whose key is revoked or is not there", async () => {
      // The core gives one answer for both.
      const { error, requests } = await check(ok({ valid: false }));
      assert.equal(error.statusCode, 401);
      assert.equal(requests.length, 1);
    });

    it("refuses when the core refuses the token itself", async () => {
      for (const statusCode of [401, 403, 404]) {
        const { error } = await check(refusal(statusCode));
        assert.equal(error.statusCode, statusCode);
      }
    });

    it("refuses an answer that is not the one agreed, without calling the session bad", async () => {
      for (const body of [
        {},
        { valid: "true" },
        { valid: 1 },
        { valid: null },
        { ok: true },
        // The agreed answer and more is not the agreed answer.
        { valid: true, extra: 1 },
        { valid: false, extra: 1 },
        [],
        [true],
        "true",
        "not json",
        "",
      ]) {
        const { error } = await check(ok(body));
        assert.equal(error?.statusCode, 500, JSON.stringify(body));
      }
      // Nor an answer with no body at all.
      const { error } = await check(() => ({ statusCode: 204 }));
      assert.equal(error.statusCode, 500);
    });

    it("takes the agreed body only with a 200", async () => {
      // Neither answer means anything under another successful status: a
      // true does not let the request through, and a false does not end the
      // session.
      for (const statusCode of [201, 202, 203, 206])
        for (const valid of [true, false]) {
          const { error } = await check(() => ({
            statusCode,
            body: JSON.stringify({ valid }),
          }));
          assert.equal(error?.statusCode, 500, `${statusCode} ${valid}`);
        }
    });

    it("refuses when the core cannot be asked", async () => {
      const unreachable = await check(outage);
      assert.equal(unreachable.error.code, "ECONNREFUSED");
      for (const statusCode of [500, 502, 503]) {
        const { error } = await check(refusal(statusCode));
        assert.equal(error.statusCode, statusCode);
      }
    });
  });

  // With no core network named, a network is its own core.
  for (const coreNetwork of [core, undefined])
    describe(`on the core network${coreNetwork ? "" : ", named by nothing"}`, () => {
      const check = (answer) => asked({ network: core, coreNetwork, answer });

      it("reads the key's state inside its own deployment, as for a token that holds a key", async () => {
        const { requests, error } = await check(ok({ root: origin.root }));
        assert.equal(error, undefined);
        assert.equal(requests.length, 1);
        const [{ url, query, headers }] = requests;
        // The service's own address, never another network's gateway.
        assert.match(
          url,
          /^https:\/\/us-east1-[^/]+\.us-east1\.run\.app\/origin-key-root$/,
        );
        assert.deepEqual(query, {});
        // And as the service, not as the caller.
        assert.deepEqual(headers, { authorization: "Bearer service-token" });
      });

      it("refuses a session whose key is revoked", async () => {
        const { error } = await check(refusal(401));
        assert.equal(error.statusCode, 401);
      });

      it("refuses a session whose key is not there", async () => {
        const { error } = await check(refusal(404));
        assert.equal(error.statusCode, 404);
      });

      it("refuses when the key's state cannot be read", async () => {
        const unreachable = await check(outage);
        assert.equal(unreachable.error.code, "ECONNREFUSED");
        const { error } = await check(refusal(503));
        assert.equal(error.statusCode, 503);
      });
    });
});
