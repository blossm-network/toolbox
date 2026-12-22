import assert from "node:assert/strict";
import { mountSpecAndMcp } from "../src/mcp.js";

describe("Gateway /_spec/openapi.json and /_mcp handler", () => {
  const createApp = () => {
    const handlers = new Map();
    const app = {
      get: (path, ...fns) => handlers.set(`GET ${path}`, fns.at(-1)),
      post: (path, ...fns) => handlers.set(`POST ${path}`, fns.at(-1)),
    };
    const call = async (key, { body, headers = {} } = {}) => {
      let status = 200;
      let sent;
      const resHeaders = new Map();
      const res = {
        status(code) {
          status = code;
          return this;
        },
        setHeader(name, value) {
          resHeaders.set(name.toLowerCase(), value);
        },
        send(value) {
          sent = value;
          return this;
        },
        sendStatus(code) {
          status = code;
          return this;
        },
      };
      await handlers.get(key)({ body, headers }, res);
      return { status, body: sent, headers: resHeaders };
    };
    return { app, call };
  };

  it("serves OpenAPI spec and enforces route preMiddleware on MCP tools/call and resources/read", async () => {
    const { app, call } = createApp();
    const spec = {
      name: "test-gateway",
      openapi: { openapi: "3.1.0", info: { title: "Test", version: "1.0.0" }, paths: {} },
      mcp: {
        tools: [
          {
            name: "core_session_start",
            route: "start",
            description: "Start a session",
            inputSchema: { type: "object" },
          },
        ],
        resources: [
          {
            uri: "blossm://fact/core/principal/roles",
            route: "roles",
            name: "roles",
            mimeType: "application/json",
          },
        ],
      },
    };

    const routes = new Map();
    const authGuard = (req, _res, next) => {
      if (req.headers.authorization !== "Bearer good-token") {
        const err = new Error("Unauthorized");
        err.statusCode = 401;
        return next(err);
      }
      req.claims = { principal: { root: "p-1" } };
      next();
    };
    routes.set("tool:core_session_start", {
      method: "POST",
      path: "/start",
      preMiddleware: [authGuard],
      handler: async (req, res) => {
        res.status(200).send({
          ok: true,
          principal: req.claims.principal.root,
          payload: req.body.payload,
        });
      },
    });
    routes.set("resource:blossm://fact/core/principal/roles", {
      method: "GET",
      path: "/roles",
      preMiddleware: [authGuard],
      handler: async (req, res) => {
        res.status(200).send({ roles: ["admin"], caller: req.claims.principal.root });
      },
    });

    mountSpecAndMcp({
      app,
      spec,
      routes,
      asyncHandler: (fn) => fn,
    });

    const openapiRes = await call("GET /_spec/openapi.json");
    assert.equal(openapiRes.status, 200);
    assert.equal(openapiRes.body.openapi, "3.1.0");

    const initRes = await call("POST /_mcp", {
      body: { jsonrpc: "2.0", id: 1, method: "initialize" },
    });
    assert.equal(initRes.body.result.protocolVersion, "2025-03-26");
    assert.ok(initRes.body.result.capabilities.tools);
    assert.ok(initRes.body.result.capabilities.resources);

    // Unauthenticated tools/call MUST be rejected by route preMiddleware
    const unauthTool = await call("POST /_mcp", {
      body: {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "core_session_start", arguments: { payload: { a: 1 } } },
      },
    });
    assert.equal(unauthTool.body.result.isError, true);
    assert.match(unauthTool.body.result.content[0].text, /Unauthorized/);

    // Authenticated tools/call passes through preMiddleware and executes handler
    const authTool = await call("POST /_mcp", {
      headers: { authorization: "Bearer good-token" },
      body: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "core_session_start", arguments: { payload: { a: 1 } } },
      },
    });
    assert.equal(authTool.body.result.isError, false);
    assert.deepEqual(JSON.parse(authTool.body.result.content[0].text), {
      ok: true,
      principal: "p-1",
      payload: { a: 1 },
    });

    // Authenticated resources/read passes through preMiddleware
    const authRes = await call("POST /_mcp", {
      headers: { authorization: "Bearer good-token" },
      body: {
        jsonrpc: "2.0",
        id: 4,
        method: "resources/read",
        params: { uri: "blossm://fact/core/principal/roles" },
      },
    });
    assert.deepEqual(JSON.parse(authRes.body.result.contents[0].text), {
      roles: ["admin"],
      caller: "p-1",
    });
  });
});
