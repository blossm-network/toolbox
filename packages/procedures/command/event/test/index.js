import assert from "node:assert/strict";

import deps from "../deps.js";
import event, { run } from "../index.js";

const rules = [
  { id: "finish", action: "answer", domain: "challenge", service: "core" },
];
const notice = {
  hash: "source-hash",
  root: "challenge-root",
  action: "answer",
  domain: "challenge",
  service: "core",
  network: "some-network",
  timestamp: "some-time",
};
const stored = {
  hash: "source-hash",
  headers: {
    root: "challenge-root",
    action: "answer",
    domain: "challenge",
    service: "core",
    network: "some-network",
  },
  payload: { email: "someone@example.com" },
};
const envelope = (data) => ({
  message: { data: Buffer.from(JSON.stringify(data)).toString("base64") },
});

const push = async ({
  body = envelope(notice),
  rule = "finish",
  eventFn = async () => stored,
  runFn = async () => {},
} = {}) => {
  const calls = { event: [], run: [] };
  let status;
  await event({
    rules,
    eventFn: async (reference) => {
      calls.event.push(reference);
      return eventFn(reference);
    },
    runFn: async (input) => {
      calls.run.push(input);
      return runFn(input);
    },
  })({ params: { rule }, body }, { sendStatus: (code) => (status = code) });
  return { status, calls };
};

const failure = (statusCode, message = "some-message") =>
  Object.assign(new Error(message), { statusCode });

describe("Command event route", () => {
  let environment;
  let logged;
  let error;
  beforeEach(() => {
    environment = { ...process.env };
    process.env.NETWORK = "some-network";
    logged = [];
    error = deps.logger.error;
    deps.logger.error = (...args) => logged.push(args);
  });
  afterEach(() => {
    deps.logger.error = error;
    for (const name of Object.keys(process.env))
      if (!(name in environment)) delete process.env[name];
    Object.assign(process.env, environment);
  });

  it("fetches the exact event a notice names, runs it, then answers 204", async () => {
    const { status, calls } = await push();
    assert.equal(status, 204);
    assert.deepEqual(calls.event, [
      { domain: "challenge", service: "core", hash: "source-hash" },
    ]);
    assert.deepEqual(calls.run, [{ rule: "finish", event: stored }]);
    assert.deepEqual(logged, []);
  });

  for (const [title, input] of [
    ["an envelope that isn't a notice", { body: { message: { data: "%" } } }],
    ["an envelope with no message", { body: {} }],
    ["a rule that isn't declared", { rule: "other" }],
    ["a notice with no hash", { body: envelope({ ...notice, hash: "" }) }],
    [
      "a notice of another action",
      { body: envelope({ ...notice, action: "issue" }) },
    ],
    [
      "a notice of another store",
      { body: envelope({ ...notice, domain: "scene" }) },
    ],
    [
      "a notice of another network",
      { body: envelope({ ...notice, network: "other" }) },
    ],
    [
      "a notice whose event isn't stored",
      {
        eventFn: async () => {
          throw failure(404);
        },
      },
    ],
    [
      "a stored event with another hash",
      { eventFn: async () => ({ ...stored, hash: "other" }) },
    ],
    [
      "a stored event of another root",
      {
        eventFn: async () => ({
          ...stored,
          headers: { ...stored.headers, root: "other" },
        }),
      },
    ],
    [
      "a stored event of another action",
      {
        eventFn: async () => ({
          ...stored,
          headers: { ...stored.headers, action: "issue" },
        }),
      },
    ],
  ])
    it(`refuses ${title} for good, without running anything`, async () => {
      let calls;
      await assert.rejects(
        async () => ({ calls } = await push(input)),
        (error) => error.statusCode === 400,
      );
      assert.equal(calls, undefined);
      assert.equal(logged[0][1].terminal, true);
    });

  for (const statusCode of [400, 409])
    it(`passes on a ${statusCode} from the work as final`, async () => {
      await assert.rejects(
        push({
          runFn: async () => {
            throw failure(statusCode);
          },
        }),
        (error) => error.statusCode === statusCode,
      );
      assert.deepEqual(logged[0][1], {
        rule: "finish",
        eventHash: "source-hash",
        operationId: "source-hash",
        terminal: true,
        statusCode,
        errorType: "Error",
        code: undefined,
      });
    });

  for (const [title, thrown] of [
    ["a stale number", failure(412)],
    ["a failure inside", failure(500)],
    ["a refused call", failure(403)],
    ["too many requests", failure(429)],
    ["a network failure", Object.assign(new Error(), { code: "ECONNRESET" })],
  ])
    it(`asks to be sent again after ${title}`, async () => {
      const { status } = await push({
        runFn: async () => {
          throw thrown;
        },
      });
      assert.equal(status, 503);
      assert.equal(logged[0][1].terminal, false);
    });

  it("asks to be sent again when the event store cannot be reached", async () => {
    const { status, calls } = await push({
      eventFn: async () => {
        throw failure(500);
      },
    });
    assert.equal(status, 503);
    assert.deepEqual(calls.run, []);
  });

  it("logs which event failed, never what it or the failure said", async () => {
    await push({
      runFn: async () => {
        throw failure(500, "someone@example.com could not be reached");
      },
    });
    assert.equal(JSON.stringify(logged).includes("someone@example.com"), false);
  });

  it("supports stateless store:false event consumers without reading or committing steps", async () => {
    const seen = [];
    const readStepFn = async () => {
      throw new Error("should not read steps");
    };
    const commitStepFn = async () => {
      throw new Error("should not commit steps");
    };
    const runner = run({
      rules,
      store: false,
      readStepFn,
      commitStepFn,
      aggregateFn: () => () => {},
      queryAggregatesFn: () => () => {},
      readFactFn: () => () => {},
      streamFactFn: () => () => {},
      countFn: () => () => {},
      commandFn: () => () => {},
      mainFn: async ({ operation }) => {
        seen.push(operation.source.hash);
      },
    });
    const result = await runner({ rule: "finish", event: stored });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(seen, ["source-hash"]);
  });
});
