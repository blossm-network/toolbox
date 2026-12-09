import assert from "node:assert/strict";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import createServer from "../index.js";
import deps from "../deps.js";
import middlewareDeps from "@blossm/express-middleware/deps.js";

describe("HTTP dependency compatibility", function () {
  this.timeout(10000);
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
      assert.equal((await fetch(origin + "/_check-in")).status, 200);
    } finally {
      listener.closeAllConnections();
      await new Promise((resolve, reject) =>
        listener.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  // The request middleware and the error middleware as a service composes
  // them: whichever way a task's last attempt fails, it is logged once.
  it("logs a task's last attempt once when it fails, however it fails", async () => {
    const logged = [];
    const logger = middlewareDeps.logger;
    middlewareDeps.logger = { error: (...args) => logged.push(args) };
    let app;
    createServer({
      prehook: (value) => {
        app = value;
      },
    }).post(
      (req, res) => {
        if (req.body.fail == "throw") throw new Error("secret-message");
        res.sendStatus(req.body.fail ? 503 : 204);
      },
      { path: "/run" },
    );
    app.use(deps.errorMiddleware);
    const listener = app.listen(0, "127.0.0.1");
    try {
      await once(listener, "listening");
      const origin = `http://127.0.0.1:${listener.address().port}`;
      const send = (retryCount, body, raw) =>
        fetch(origin + "/run?key=secret-query", {
          method: "POST",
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

      // Thrown into the error middleware, answered directly, refused before
      // its route as malformed, and not routed at all.
      assert.equal(await send("199", { fail: "throw" }), 500);
      assert.equal(await send("199", { fail: "answer" }), 503);
      assert.equal(await send("199", {}, "{"), 400);
      // An earlier attempt that fails, and the last one succeeding.
      assert.equal(await send("198", { fail: "throw" }), 500);
      assert.equal(await send("199", {}), 204);

      assert.deepEqual(
        logged.map(([message, { statusCode, queue, task, path }]) => [
          message,
          statusCode,
          queue,
          task,
          path,
        ]),
        [500, 503, 400].map((statusCode) => [
          "cloud_task_terminal_failure",
          statusCode,
          "job-sweep",
          "task-1",
          "/run",
        ]),
      );
      assert(!JSON.stringify(logged).includes("secret"));
    } finally {
      middlewareDeps.logger = logger;
      listener.closeAllConnections();
      await new Promise((resolve, reject) =>
        listener.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
