import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Duplex } from "node:stream";

import serverDeps from "../../../procedures/server/deps.js";
import gateway from "../../../procedures/gateways/fact/server/index.js";
import verifier from "../../../lib/verify_access_token/index.js";
import verifierDeps from "../../../lib/verify_access_token/deps.js";
import rpcDeps from "../../../rpc/generic/deps.js";
import originKeyCheck from "../../utils/key_claims/origin.js";

// Both halves of the origin key check, with nothing stood in but the two
// requests that leave a process and the fact itself: a gateway outside the
// core asks the core's gateway whether the key a session came from is still
// good. The core's route takes a caller or none, and its fact answers
// `valid: false` for no caller. So a core that cannot check a token must not
// read it as no caller: the answer would end a good session.
describe("An origin key check while the core cannot verify tokens", () => {
  const part = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = [
    part({ alg: "ML-DSA-65", kid: "access-1" }),
    part({
      aud: ["core.network", "satellite.network"],
      // Set when the file loads, long before the tests run in a full suite:
      // an hour holds on a busy machine where a minute did not.
      exp: Math.floor(Date.now() / 1000) + 3600,
      context: {
        network: "core.network",
        origin: { root: "origin-key-root" },
      },
    }),
    part("signature"),
  ].join(".");

  // What the satellite's check makes of the core's answer, given how the
  // core's request for the public key goes.
  const checked = async (keyRequest) => {
    const saved = {
      env: { ...process.env },
      express: serverDeps.express,
      keyGet: verifierDeps.get,
      createPublicKey: verifierDeps.createPublicKey,
      verify: verifierDeps.verify,
      rpcGet: rpcDeps.get,
    };
    let app;
    serverDeps.express = () => {
      app = saved.express();
      app.listen = () => {};
      return app;
    };
    verifierDeps.get = keyRequest;
    verifierDeps.createPublicKey = () => ({ asymmetricKeyType: "ml-dsa-65" });
    verifierDeps.verify = () => true;
    try {
      // The core's gateway, with the smallest stand-in for its fact.
      process.env.NETWORK = "core.network";
      await gateway({
        facts: [{ name: "valid", protection: "context", local: true }],
        services: {
          valid: () => (req, res) =>
            res.status(200).send({ valid: Boolean(req.context?.origin) }),
        },
        verifyFn: () =>
          verifier({ url: "https://key.url", cacheMilliseconds: 0 }),
        audience: "core.network",
        algorithm: "ML-DSA-65",
      });

      // The satellite's request, handed to the core's gateway.
      rpcDeps.get = (url, { headers }) =>
        new Promise((resolve) => {
          const chunks = [];
          const socket = new Duplex({
            read() {},
            write(chunk, _, done) {
              chunks.push(chunk);
              done();
            },
          });
          const req = new IncomingMessage(socket);
          req.method = "GET";
          req.url = new URL(url).pathname;
          req.headers = headers;
          const res = new ServerResponse(req);
          res.assignSocket(socket);
          res.on("finish", () =>
            resolve({
              statusCode: res.statusCode,
              body: Buffer.concat(chunks).toString().split("\r\n\r\n")[1],
            }),
          );
          app.handle(req, res);
        });
      Object.assign(process.env, {
        NETWORK: "satellite.network",
        CORE_NETWORK: "core.network",
        NODE_ENV: "production",
      });
      await originKeyCheck({
        origin: { root: "origin-key-root" },
        token: { externalFn: () => ({ token, type: "Bearer" }) },
      });
    } catch (error) {
      return error;
    } finally {
      serverDeps.express = saved.express;
      verifierDeps.get = saved.keyGet;
      verifierDeps.createPublicKey = saved.createPublicKey;
      verifierDeps.verify = saved.verify;
      rpcDeps.get = saved.rpcGet;
      for (const key of Object.keys(process.env))
        if (!(key in saved.env)) delete process.env[key];
      Object.assign(process.env, saved.env);
    }
  };

  it("passes while the core can verify the token", async () => {
    assert.equal(
      await checked(async () => ({
        statusCode: 200,
        body: JSON.stringify({
          keys: [
            {
              kty: "AKP",
              alg: "ML-DSA-65",
              use: "sig",
              kid: "access-1",
              pub: "cHVi",
            },
          ],
        }),
      })),
      undefined,
    );
  });

  it("is a 401 when the core says the token is no good", async () => {
    // The key version that signed it is gone: a refusal of the credentials.
    const error = await checked(async () => ({ statusCode: 404 }));
    assert.equal(error.statusCode, 401);
  });

  for (const [failure, keyRequest] of [
    ["answers 503", async () => ({ statusCode: 503 })],
    [
      "cannot be reached",
      async () => {
        throw Object.assign(new Error("connect ECONNREFUSED"), {
          code: "ECONNREFUSED",
        });
      },
    ],
  ])
    it(`is a 500, and not a 401, when the core's public key request ${failure}`, async () => {
      const error = await checked(keyRequest);
      assert.equal(error.statusCode, 500);
    });
});
