import assert from "node:assert/strict";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import createServer from "../index.js";
import deps from "../deps.js";

describe("HTTP dependency compatibility", function () {
  it("serves JSON, gzip, cookies and optional routes, and survives malformed JSON", async () => {
    let app;
    const routes = createServer({
      prehook: (value) => {
        app = value;
      },
    });
    routes.post(
      (req, res) => res.json({ body: req.body, cookie: req.cookies.session }),
      { path: "/echo" },
    );
    routes.get((req, res) => res.json({ id: req.params.id || null }), {
      path: "/items/:id?",
    });
    app.use(deps.errorMiddleware);
    const listener = app.listen(0, "127.0.0.1");
    try {
      await once(listener, "listening");
      const origin = `http://127.0.0.1:${listener.address().port}`;
      const payload = { amount: 1, label: "value" };
      for (const compressed of [false, true]) {
        const response = await fetch(origin + "/echo", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: "session=example",
            ...(compressed ? { "content-encoding": "gzip" } : {}),
          },
          body: compressed
            ? gzipSync(JSON.stringify(payload))
            : JSON.stringify(payload),
        });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
          body: payload,
          cookie: "example",
        });
      }
      for (const [path, id] of [
        ["/items", null],
        ["/items/abc", "abc"],
      ]) {
        const response = await fetch(origin + path);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { id });
      }
      const malformed = await fetch(origin + "/echo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      });
      assert.equal(malformed.status, 400);
      const checkIn = await fetch(origin + "/_check-in");
      assert.equal(checkIn.status, 200);
      assert.equal(checkIn.headers.get("x-powered-by"), null);
      assert.equal(checkIn.headers.get("x-content-type-options"), "nosniff");
      assert.equal(checkIn.headers.get("x-frame-options"), "DENY");
      assert.equal(checkIn.headers.get("referrer-policy"), "no-referrer");
      const prevEnv = process.env.NODE_ENV;
      try {
        process.env.NODE_ENV = "local";
        const localRes = await fetch(origin + "/_check-in");
        assert.equal(localRes.headers.get("strict-transport-security"), null);
        const httpsRes = await fetch(origin + "/_check-in", {
          headers: { "x-forwarded-proto": "https" },
        });
        assert.equal(
          httpsRes.headers.get("strict-transport-security"),
          "max-age=31536000; includeSubDomains",
        );
        process.env.NODE_ENV = "production";
        const prodRes = await fetch(origin + "/_check-in");
        assert.equal(
          prodRes.headers.get("strict-transport-security"),
          "max-age=31536000; includeSubDomains",
        );
      } finally {
        if (prevEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevEnv;
      }
    } finally {
      listener.closeAllConnections();
      await new Promise((resolve, reject) =>
        listener.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  // The request middleware and the error middleware as a service composes
  // them: whichever way a task's last attempt fails, one line is written.
  it("writes one line for a task's last attempt when it fails, however it fails, and never the address it was sent to", async () => {
    const written = [];
    const write = process.stdout.write;
    process.stdout.write = function (chunk, ...rest) {
      if (`${chunk}`.startsWith('{"severity"')) return written.push(`${chunk}`);
      return write.call(this, chunk, ...rest);
    };
    let app;
    const handler = (req, res) => {
      if (req.body.fail == "throw") throw new Error("secret-message");
      res.sendStatus(req.body.fail ? 503 : 204);
    };
    createServer({
      prehook: (value) => {
        app = value;
      },
    })
      .post(handler, { path: "/run" })
      // A queued view store update: its address holds the view's id.
      .put(handler);
    // No service mounts a router. One that did, here at a prefix that is
    // itself data, must not have that prefix or its id written either.
    const router = deps.express.Router();
    router.put("/:id", deps.asyncHandler(handler));
    app.use("/tenants/:tenant", router);
    app.use(deps.errorMiddleware);
    const listener = app.listen(0, "127.0.0.1");
    try {
      await once(listener, "listening");
      const origin = `http://127.0.0.1:${listener.address().port}`;
      const send = (method, path, retryCount, body, raw) =>
        fetch(`${origin}${path}?key=secret-query`, {
          method,
          headers: {
            "content-type": "application/json",
            authorization: "Bearer secret-token",
            "x-cloudtasks-queuename": "job-sweep",
            "x-cloudtasks-taskname": "task-1",
            "x-cloudtasks-taskretrycount": retryCount,
            "x-cloudtasks-taskexecutioncount": "3",
          },
          body: raw ?? JSON.stringify({ ...body, password: "secret-body" }),
        }).then((response) => response.status);
      const nested = "/tenants/secret-tenant/secret-id";

      const cases = [
        // Thrown into the error middleware, and answered by the route.
        ["POST", "/run", { fail: "throw" }, undefined, 500, "/run"],
        ["POST", "/run", { fail: "answer" }, undefined, 503, "/run"],
        // The same on a route whose address holds an id.
        ["PUT", "/secret-id", { fail: "throw" }, undefined, 500, "/:id"],
        ["PUT", "/secret-id", { fail: "answer" }, undefined, 503, "/:id"],
        // Refused as malformed before any route, and taken by no route.
        ["PUT", "/secret-id", {}, "{", 400, "(no route)"],
        ["POST", "/nowhere/secret-id", {}, undefined, 404, "(no route)"],
        // Inside a mounted router, whichever way it fails.
        ["PUT", nested, { fail: "throw" }, undefined, 500, "(no route)"],
        ["PUT", nested, { fail: "answer" }, undefined, 503, "(no route)"],
      ];
      for (const [method, path, body, raw, status] of cases)
        assert.equal(await send(method, path, "199", body, raw), status, path);
      // An earlier attempt that fails, and the last one succeeding.
      assert.equal(
        await send("PUT", "/secret-id", "198", { fail: "throw" }),
        500,
      );
      assert.equal(await send("PUT", "/secret-id", "199", {}), 204);

      assert.deepEqual(
        written,
        cases.map(
          ([method, , , , statusCode, route]) =>
            `{"severity":"ERROR","message":"cloud_task_terminal_failure","queue":"job-sweep","task":"task-1","retryCount":199,"executionCount":"3","statusCode":${statusCode},"method":"${method}","route":"${route}"}\n`,
        ),
      );
      assert(!written.join("").includes("secret"));
    } finally {
      process.stdout.write = write;
      listener.closeAllConnections();
      await new Promise((resolve, reject) =>
        listener.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it("runs optional checkIn callback on /_check-in and detaches shutdown listeners on close", async () => {
    let checkIns = 0;
    let listener;
    const beforeTerm = process.listenerCount("SIGTERM");
    const beforeInt = process.listenerCount("SIGINT");
    const routes = createServer({
      checkIn: async () => {
        checkIns++;
      },
      prehook: (app) => {
        const origListen = app.listen.bind(app);
        app.listen = () => {
          listener = origListen(0, "127.0.0.1");
          return listener;
        };
      },
    });
    routes.get((_req, res) => res.send("hi"), { path: "/ping" }).listen();
    try {
      await once(listener, "listening");
      assert.equal(process.listenerCount("SIGTERM"), beforeTerm + 1);
      assert.equal(process.listenerCount("SIGINT"), beforeInt + 1);
      const origin = `http://127.0.0.1:${listener.address().port}`;
      assert.equal((await fetch(origin + "/_check-in")).status, 200);
      assert.equal(checkIns, 1);
    } finally {
      listener.closeAllConnections();
      await new Promise((resolve, reject) =>
        listener.close((error) => (error ? reject(error) : resolve())),
      );
    }
    assert.equal(process.listenerCount("SIGTERM"), beforeTerm);
    assert.equal(process.listenerCount("SIGINT"), beforeInt);
  });
});
