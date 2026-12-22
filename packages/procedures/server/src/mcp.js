const PROTOCOL_VERSION = "2025-03-26";

const jsonRpcError = (id, code, message, data) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: {
    code,
    message,
    ...(data !== undefined && { data }),
  },
});

const jsonRpcResult = (id, result) => ({
  jsonrpc: "2.0",
  id,
  result,
});

// Runs a target route's exact Express middleware chain + handler in-process so
// authentication, authorization, session revocation, and RFC 8693 delegation
// checks execute identically to direct HTTP calls.
const invokeRoute = async ({
  route,
  sourceReq,
  body,
  query,
  params,
  method,
  path,
}) => {
  const headers = {};
  for (const [k, v] of Object.entries(sourceReq.headers || {})) {
    const lower = k.toLowerCase();
    if (lower === "content-length" || lower === "content-type") continue;
    headers[lower] = v;
  }
  if (body !== undefined) headers["content-type"] = "application/json";

  const syntheticReq = {
    method: method || route.method || "GET",
    url: path || route.path || "/",
    originalUrl: path || route.path || "/",
    path: path || route.path || "/",
    headers,
    rawHeaders: Object.entries(headers).flatMap(([k, v]) =>
      Array.isArray(v) ? v.flatMap((item) => [k, item]) : [k, String(v)],
    ),
    cookies: sourceReq.cookies ? { ...sourceReq.cookies } : {},
    query: query || {},
    params: params || {},
    body: body !== undefined ? body : {},
    secure: sourceReq.secure,
    get(name) {
      return this.headers[String(name).toLowerCase()];
    },
    header(name) {
      return this.get(name);
    },
  };

  let statusCode = 200;
  let finished = false;
  let responseBody;
  const responseHeaders = new Map();
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const finish = (value) => {
    if (finished) return;
    finished = true;
    responseBody = value;
    resolveDone();
  };

  const syntheticRes = {
    statusCode: 200,
    headersSent: false,
    locals: {},
    status(code) {
      statusCode = code;
      this.statusCode = code;
      return this;
    },
    set(key, value) {
      if (typeof key === "object" && key !== null) {
        for (const [k, v] of Object.entries(key)) this.setHeader(k, v);
      } else {
        this.setHeader(key, value);
      }
      return this;
    },
    setHeader(name, value) {
      responseHeaders.set(String(name).toLowerCase(), value);
      return this;
    },
    getHeader(name) {
      return responseHeaders.get(String(name).toLowerCase());
    },
    append(name, value) {
      const lower = String(name).toLowerCase();
      const prev = responseHeaders.get(lower);
      responseHeaders.set(
        lower,
        prev === undefined ? value : [...(Array.isArray(prev) ? prev : [prev]), value],
      );
      return this;
    },
    cookie() {
      return this;
    },
    clearCookie() {
      return this;
    },
    send(payload) {
      this.headersSent = true;
      finish(payload);
      return this;
    },
    json(payload) {
      return this.send(payload);
    },
    sendStatus(code) {
      this.status(code);
      return this.send(undefined);
    },
    end(payload) {
      this.headersSent = true;
      finish(payload);
      return this;
    },
  };

  const stack = [...(route.preMiddleware || []), route.handler];
  let idx = 0;
  const runNext = async (err) => {
    if (err) throw err;
    if (finished || idx >= stack.length) return;
    const layer = stack[idx++];
    await new Promise((resolve, reject) => {
      let nextCalled = false;
      const next = (nextErr) => {
        if (nextCalled) return;
        nextCalled = true;
        if (nextErr) reject(nextErr);
        else resolve("next");
      };
      try {
        const ret = layer(syntheticReq, syntheticRes, next);
        if (ret && typeof ret.then === "function") {
          ret.then(
            () => {
              if (!nextCalled) resolve("returned");
            },
            (caught) => reject(caught),
          );
        } else if (layer.length < 3 && !nextCalled) {
          resolve("returned");
        }
      } catch (caught) {
        reject(caught);
      }
    }).then((outcome) => {
      if (outcome === "next" && !finished) return runNext();
    });
  };

  try {
    await runNext();
    if (!finished) await Promise.race([done, Promise.resolve()]);
    return { statusCode, body: responseBody };
  } catch (err) {
    return {
      statusCode: err?.statusCode || 500,
      body: {
        message: err?.message || "Internal server error.",
        ...(err?.publicInfo && { info: err.publicInfo }),
      },
    };
  }
};

export const mountSpecAndMcp = ({ app, spec, routes, asyncHandler }) => {
  if (!spec) return;

  if (spec.openapi) {
    app.get(
      "/_spec/openapi.json",
      asyncHandler(async (_req, res) => {
        res.setHeader("Cache-Control", "public, max-age=300");
        res.status(200).send(spec.openapi);
      }),
    );
  }

  const tools = spec.mcp?.tools || [];
  const resources = spec.mcp?.resources || [];

  app.post(
    "/_mcp",
    asyncHandler(async (req, res) => {
      const rpc = req.body;
      if (
        !rpc ||
        typeof rpc !== "object" ||
        rpc.jsonrpc !== "2.0" ||
        typeof rpc.method !== "string"
      ) {
        res
          .status(400)
          .send(jsonRpcError(rpc?.id, -32600, "Invalid JSON-RPC 2.0 request."));
        return;
      }

      const { id, method, params = {} } = rpc;

      if (method === "notifications/initialized") {
        res.sendStatus(202);
        return;
      }

      if (method === "initialize") {
        res.status(200).send(
          jsonRpcResult(id, {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: {
              ...(tools.length && { tools: {} }),
              ...(resources.length && { resources: {} }),
            },
            serverInfo: {
              name: spec.name || process.env.SERVICE_NAME || "blossm-gateway",
              version: spec.version || "1.0.0",
            },
          }),
        );
        return;
      }

      if (method === "ping") {
        res.status(200).send(jsonRpcResult(id, {}));
        return;
      }

      if (method === "tools/list") {
        res.status(200).send(jsonRpcResult(id, { tools }));
        return;
      }

      if (method === "resources/list") {
        res.status(200).send(jsonRpcResult(id, { resources }));
        return;
      }

      if (method === "tools/call") {
        const toolName = params?.name;
        const tool = tools.find((t) => t.name === toolName);
        const route = tool && routes.get(`tool:${toolName}`);
        if (!tool || !route) {
          res
            .status(200)
            .send(jsonRpcError(id, -32602, `Unknown tool: ${toolName}`));
          return;
        }
        const args =
          params.arguments && typeof params.arguments === "object"
            ? params.arguments
            : {};
        const payload =
          args.payload !== undefined ? args.payload : args;
        const commandBody = {
          payload,
          headers: {
            issued: new Date().toISOString(),
            ...(args.idempotency && { idempotency: args.idempotency }),
          },
          ...(args.root && { root: args.root }),
        };
        const result = await invokeRoute({
          route,
          sourceReq: req,
          method: "POST",
          path: route.path,
          body: commandBody,
        });
        const text =
          typeof result.body === "string"
            ? result.body
            : JSON.stringify(result.body ?? { statusCode: result.statusCode });
        res.status(200).send(
          jsonRpcResult(id, {
            content: [{ type: "text", text }],
            isError: result.statusCode >= 400,
          }),
        );
        return;
      }

      if (method === "resources/read") {
        const uri = params?.uri;
        const resource = resources.find((r) => r.uri === uri);
        const route = resource && routes.get(`resource:${uri}`);
        if (!resource || !route) {
          res
            .status(200)
            .send(jsonRpcError(id, -32602, `Unknown resource: ${uri}`));
          return;
        }
        const query =
          params.query && typeof params.query === "object" ? params.query : {};
        const routeParams =
          params.params && typeof params.params === "object"
            ? params.params
            : {};
        const result = await invokeRoute({
          route,
          sourceReq: req,
          method: "GET",
          path: route.path,
          query,
          params: routeParams,
        });
        if (result.statusCode >= 400) {
          res.status(200).send(
            jsonRpcError(
              id,
              -32000,
              result.body?.message || `Resource failed with ${result.statusCode}`,
              { statusCode: result.statusCode },
            ),
          );
          return;
        }
        const text =
          typeof result.body === "string"
            ? result.body
            : JSON.stringify(result.body ?? null);
        res.status(200).send(
          jsonRpcResult(id, {
            contents: [{ uri, mimeType: "application/json", text }],
          }),
        );
        return;
      }

      res
        .status(200)
        .send(jsonRpcError(id, -32601, `Method not found: ${method}`));
    }),
  );
};
