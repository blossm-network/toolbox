import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import deps from "../deps.js";
import terminalTask from "../terminal_task.js";

const taskHeaders = {
  "x-cloudtasks-queuename": "command-core-group-apply",
  "x-cloudtasks-taskname": "1234567890",
  "x-cloudtasks-taskretrycount": "199",
  "x-cloudtasks-taskexecutioncount": "57",
  "x-cloudtasks-taskpreviousresponse": "503",
  "x-cloudtasks-taskretryreason": "HTTP response 503",
};

// Everything a request could leak, none of which may be logged.
const secrets = {
  headers: {
    authorization: "Bearer secret-token",
    cookie: "access=secret-cookie",
    "x-secret": "secret-header",
  },
  body: { password: "secret-body" },
  query: { key: "secret-query" },
  cookies: { access: "secret-cookie" },
  claims: { sub: "secret-claims" },
  url: "/apply/root?key=secret-query",
  originalUrl: "/apply/root?key=secret-query",
};

// One request answered with `statusCode`, and what was logged for it.
const answered = ({ headers = taskHeaders, statusCode, finishes = 1 }) => {
  const logged = [];
  const original = deps.logger;
  deps.logger = { error: (...args) => logged.push(args) };
  try {
    const all = { ...secrets.headers, ...headers };
    const req = {
      ...secrets,
      headers: all,
      method: "POST",
      path: "/apply/root",
      get: (name) => all[name.toLowerCase()],
    };
    const res = new EventEmitter();
    let passed = 0;
    terminalTask(req, res, () => passed++);
    // The request always goes on to its route.
    assert.equal(passed, 1);
    res.statusCode = statusCode;
    for (let i = 0; i < finishes; i++) res.emit("finish");
    return logged;
  } finally {
    deps.logger = original;
  }
};

describe("A task's last attempt", () => {
  before(() => {
    process.env.OPERATION_HASH = "hash";
    process.env.SERVICE_NAME = "us-east1-apply-hash";
  });
  afterEach(() => {
    delete process.env.CLIENT_ADDRESS_HOPS;
  });
  after(() => {
    delete process.env.OPERATION_HASH;
    delete process.env.SERVICE_NAME;
  });

  it("is logged once when it fails, with what names the task and nothing else", () => {
    for (const statusCode of [500, 503, 400, 404, 302]) {
      const logged = answered({ statusCode, finishes: 2 });
      assert.deepEqual(logged, [
        [
          "cloud_task_terminal_failure",
          {
            queue: "command-core-group-apply",
            task: "1234567890",
            retryCount: 199,
            executionCount: "57",
            previousResponse: "503",
            retryReason: "HTTP response 503",
            statusCode,
            method: "POST",
            path: "/apply/root",
            operationHash: "hash",
            serviceName: "us-east1-apply-hash",
          },
        ],
      ]);
      assert(!JSON.stringify(logged).includes("secret"));
    }
  });

  it("is not logged when it succeeds", () => {
    for (const statusCode of [200, 202, 204])
      assert.deepEqual(answered({ statusCode }), []);
  });

  it("is the 200th and no earlier one", () => {
    for (const count of ["0", "198", "200"])
      assert.deepEqual(
        answered({
          statusCode: 500,
          headers: { ...taskHeaders, "x-cloudtasks-taskretrycount": count },
        }),
        [],
      );
  });

  it("is not read from a count Cloud Tasks would not have written", () => {
    for (const count of [
      "",
      " 199",
      "199 ",
      "0199",
      "+199",
      "199.0",
      "1.99e2",
      "199abc",
      "199,199",
      ["199"],
    ])
      assert.deepEqual(
        answered({
          statusCode: 500,
          headers: { ...taskHeaders, "x-cloudtasks-taskretrycount": count },
        }),
        [],
        JSON.stringify(count),
      );
  });

  it("is not read from a request that names no queue or no task", () => {
    for (const missing of [
      "x-cloudtasks-queuename",
      "x-cloudtasks-taskname",
      "x-cloudtasks-taskretrycount",
    ])
      assert.deepEqual(
        answered({
          statusCode: 500,
          headers: { ...taskHeaders, [missing]: undefined },
        }),
        [],
        missing,
      );
  });

  it("is never read by a public service, where anyone can write the headers", () => {
    for (const hops of ["1", "2"]) {
      process.env.CLIENT_ADDRESS_HOPS = hops;
      assert.deepEqual(answered({ statusCode: 500 }), []);
    }
  });
});
