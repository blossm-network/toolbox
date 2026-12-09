import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import terminalTask, { noRoute } from "../terminal_task.js";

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

// One request answered with `statusCode`, and each line written for it.
const answered = ({
  headers = taskHeaders,
  statusCode,
  finishes = 1,
  route = appRoute,
}) => {
  const written = [];
  const write = process.stdout.write;
  try {
    const all = { ...secrets.headers, ...headers };
    const req = {
      ...secrets,
      headers: all,
      method: "PUT",
      path: "/secret-id",
      params: { id: "secret-id" },
      app: { _router: { stack: [{}, { route: appRoute }] } },
      get: (name) => all[name.toLowerCase()],
    };
    const res = new EventEmitter();
    let passed = 0;
    terminalTask(req, res, () => passed++);
    // The request always goes on to its route.
    assert.equal(passed, 1);
    // Routing names the route only after this middleware has run.
    req.route = route;
    res.statusCode = statusCode;
    process.stdout.write = (line) => written.push(line);
    for (let i = 0; i < finishes; i++) res.emit("finish");
    return written;
  } finally {
    process.stdout.write = write;
  }
};

// A route registered on the app itself, as every service's routes are.
const appRoute = { path: "/:id" };

const line = ({ statusCode, route = "/:id" }) =>
  `{"severity":"ERROR","message":"cloud_task_terminal_failure","queue":"command-core-group-apply","task":"1234567890","retryCount":199,"executionCount":"57","previousResponse":"503","retryReason":"HTTP response 503","statusCode":${statusCode},"method":"PUT","route":"${route}","operationHash":"hash","serviceName":"us-east1-apply-hash"}\n`;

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

  it("is written once when it fails, as one line of JSON that names the task and its route and nothing else", () => {
    for (const statusCode of [500, 503, 400, 404, 302]) {
      const written = answered({ statusCode, finishes: 2 });
      assert.deepEqual(written, [line({ statusCode })]);
      assert(!written[0].includes("secret"));
    }
  });

  it("names no route when none on the app took the request", () => {
    for (const route of [
      // Refused before routing, or taken by no route.
      null,
      // Inside a mounted router: not one of the app's own routes.
      { path: "/:id" },
      // A pattern that is not one string.
      { path: ["/:id", "/other"] },
    ])
      assert.deepEqual(answered({ statusCode: 500, route }), [
        line({ statusCode: 500, route: "(no route)" }),
      ]);
    assert.equal(noRoute, "(no route)");
  });

  it("leaves out a count the task did not carry", () => {
    const [written] = answered({
      statusCode: 500,
      headers: {
        ...taskHeaders,
        "x-cloudtasks-taskexecutioncount": undefined,
        "x-cloudtasks-taskpreviousresponse": undefined,
        "x-cloudtasks-taskretryreason": undefined,
      },
    });
    assert.deepEqual(Object.keys(JSON.parse(written)), [
      "severity",
      "message",
      "queue",
      "task",
      "retryCount",
      "statusCode",
      "method",
      "route",
      "operationHash",
      "serviceName",
    ]);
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
