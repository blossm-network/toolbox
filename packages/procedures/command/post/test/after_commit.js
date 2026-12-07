import assert from "node:assert/strict";
import commandPost from "../index.js";
import { run } from "../../event/index.js";
import eventPost from "../../../event_stores/generic/post/index.js";
import commitStep, {
  read as readStep,
} from "../../../event_stores/generic/commit_step/index.js";
import getEvent from "../../../event_stores/generic/get_event/index.js";

// The repository's command, event runner and event-store handlers composed
// over one in-memory store standing in for every domain's. Persistence is
// modeled; PostgreSQL is not.
const rules = [
  { id: "finish", action: "answer", domain: "challenge", service: "core" },
];

const fixture = (mainFn) => {
  const saved = [];
  const adapter = {
    normalizeTransactionFn: (tx) => tx,
    idempotencyConflictCheckFn: async (key) =>
      saved.some((event) => event.headers.idempotency === key),
    findEventsFn: async ({ query }) =>
      saved.filter((event) =>
        Object.entries(query).every(([path, value]) =>
          path == "hash"
            ? event.hash === value
            : event.headers[path.slice("headers.".length)] === value,
        ),
      ),
    reserveRootCountsFn: async ({ root, amount }) => ({
      root,
      value:
        saved.filter((event) => event.headers.root === root).length + amount,
    }),
    saveEventsFn: async ({ events }) => {
      for (const { headers } of events)
        if (saved.some((e) => e.headers.idempotency === headers.idempotency))
          throw Object.assign(new Error("Duplicates."), { statusCode: 412 });
      saved.push(...events);
    },
    createTransactionFn: (fn) => fn(),
    publishPendingFn: async () => {},
  };
  const call = async (handler, req) => {
    let body;
    await handler(req, {
      send: (sent) => (body = sent),
      sendStatus: () => {},
    });
    return body;
  };
  const mains = { request: 0, event: 0 };
  const addCalls = [];
  const options = {
    rules,
    mainFn: async (input) => {
      mains[input.operation ? "event" : "request"]++;
      return mainFn(input);
    },
    aggregateFn: () => () => {},
    queryAggregatesFn: () => () => {},
    readFactFn: () => () => {},
    streamFactFn: () => () => {},
    countFn: () => () => {},
    commandFn: () => () => {},
    addFn: async ({ eventData, tx, async, returnOutcomes, returnEvents }) => {
      addCalls.push({ async, returnEvents });
      if (async) return { delivery: "queued" };
      return {
        delivery: "completed",
        body: await call(eventPost(adapter), {
          body: { eventData, tx, returnOutcomes, returnEvents },
        }),
      };
    },
    readStepFn: async (step) =>
      (await call(readStep(adapter), { query: step })).events,
    commitStepFn: (step) => call(commitStep(adapter), { body: step }),
    eventFn: ({ hash, root, number }) =>
      call(getEvent(adapter), {
        params: { hash },
        query: { root, number },
      }),
  };
  const runEventFn = run(options);
  const issue = async (headers = { idempotency: "request-key" }) => {
    const sent = {};
    await commandPost({ ...options, runEventFn })(
      { body: { payload: {}, headers } },
      {
        set: () => ({
          status: (statusCode) => ({
            send: (body) => Object.assign(sent, { statusCode, body }),
          }),
          sendStatus: (statusCode) => Object.assign(sent, { statusCode }),
        }),
      },
    );
    return sent;
  };
  return { saved, mains, addCalls, issue, runEventFn };
};

// A command that accepts an answer, then finishes it in two steps.
const answer =
  ({ fail } = {}) =>
  async ({ operation, logEventsFn, idempotency }) => {
    if (operation) {
      await logEventsFn([{ action: "upgrade", root: "session-root" }], {
        step: "session-upgrade",
      });
      if (fail?.()) throw new Error("stopped between steps");
      return {
        events: [
          {
            action: "complete",
            root: operation.source.headers.root,
            payload: { session: "session-root" },
          },
        ],
      };
    }
    return {
      events: [{ action: "answer", root: "challenge-root", payload: {} }],
      afterCommit: { rule: "finish", event: 0 },
      response: { idempotency },
      thenFn: ({ outcomes, completion }) => ({
        response: {
          completed: completion.headers.action,
          session: completion.payload.session,
          source: outcomes[0].stored.headers.action,
        },
        tokens: ["a-fresh-token"],
      }),
    };
  };

describe("Command work after a committed event", () => {
  let environment;
  beforeEach(() => {
    environment = { ...process.env };
    Object.assign(process.env, {
      DOMAIN: "challenge",
      SERVICE: "core",
      NETWORK: "test.network",
      NODE_ENV: "local",
      NAME: "answer",
    });
  });
  afterEach(() => {
    for (const key of Object.keys(process.env))
      if (!(key in environment)) delete process.env[key];
    Object.assign(process.env, environment);
  });

  it("finishes in the same request and answers from the stored completion", async () => {
    const f = fixture(answer());
    const sent = await f.issue();
    assert.equal(sent.statusCode, 202);
    assert.equal(sent.body.completed, "complete");
    assert.equal(sent.body.session, "session-root");
    assert.equal(sent.body.source, "answer");
    assert.equal(sent.body.idempotency, "request-key");
    assert.deepEqual(sent.body._tokens, ["a-fresh-token"]);
    assert.deepEqual(
      f.saved.map(({ headers }) => headers.action),
      ["answer", "upgrade", "complete"],
    );
    // An unnumbered source event is still written directly, and read back.
    assert.deepEqual(f.addCalls, [{ async: false, returnEvents: true }]);
    // The token was signed for the response, and kept nowhere.
    assert.equal(JSON.stringify(f.saved).includes("a-fresh-token"), false);
  });

  it("gives a repeated request the same completion and a fresh response", async () => {
    const f = fixture(answer());
    await f.issue();
    const again = await f.issue();
    assert.equal(again.body.completed, "complete");
    assert.deepEqual(again.body._tokens, ["a-fresh-token"]);
    assert.equal(f.saved.length, 3);
    // The command's event branch ran once; the repeat found it finished.
    assert.equal(f.mains.event, 1);
  });

  it("finds the work done when the saved notice got there first", async () => {
    const f = fixture(answer());
    // The request's source event commits, and its notice is delivered and
    // finished before the request runs the work itself.
    const run = f.runEventFn;
    let pushed;
    const original = f.saved.push.bind(f.saved);
    f.saved.push = (...events) => {
      const length = original(...events);
      const source = events.find(({ headers }) => headers.action == "answer");
      if (source) pushed = run({ rule: "finish", event: source });
      return length;
    };
    const sent = await f.issue();
    const completion = await pushed;
    assert.equal(sent.body.completed, "complete");
    assert.equal(sent.body.session, completion.payload.session);
    assert.deepEqual(f.saved.map(({ headers }) => headers.action).sort(), [
      "answer",
      "complete",
      "upgrade",
    ]);
  });

  it("resumes from a stored event after a run that stopped between steps", async () => {
    let failing = true;
    const f = fixture(answer({ fail: () => failing }));
    await assert.rejects(f.issue(), /stopped between steps/);
    assert.deepEqual(
      f.saved.map(({ headers }) => headers.action),
      ["answer", "upgrade"],
    );
    failing = false;
    const sent = await f.issue();
    assert.equal(sent.body.completed, "complete");
    assert.deepEqual(
      f.saved.map(({ headers }) => headers.action),
      ["answer", "upgrade", "complete"],
    );
  });

  it("continues from an event named by root and number or by hash", async () => {
    const f = fixture(answer());
    await f.issue();
    const [source] = f.saved;
    for (const event of [
      { root: "challenge-root", number: 0 },
      { hash: source.hash },
    ]) {
      const resumed = fixture(async () => ({
        afterCommit: { rule: "finish", event },
        thenFn: ({ completion }) => ({
          response: { completed: completion.headers.action },
        }),
      }));
      // Same store, so the event and its completion are already there.
      resumed.saved.push(...f.saved);
      const sent = await resumed.issue();
      assert.equal(sent.body.completed, "complete");
      assert.equal(resumed.mains.event, 0);
      assert.equal(resumed.saved.length, 3);
    }
  });

  it("fails when the event to continue from is not stored", async () => {
    for (const afterCommit of [
      { rule: "finish", event: 3 },
      { rule: "finish" },
    ]) {
      const f = fixture(async () => ({
        events: [{ action: "answer", root: "challenge-root" }],
        afterCommit,
      }));
      await assert.rejects(f.issue(), (error) => error.statusCode === 500);
    }
    const missing = fixture(async () => ({
      afterCommit: { rule: "finish", event: { hash: "missing" } },
    }));
    await assert.rejects(missing.issue(), (error) => error.statusCode === 404);
  });

  it("fails a command that asks for work it never declared", async () => {
    const f = fixture(answer());
    const sent = {};
    await assert.rejects(
      commandPost({
        mainFn: answer(),
        aggregateFn: () => {},
        queryAggregatesFn: () => {},
        readFactFn: () => {},
        streamFactFn: () => {},
        countFn: () => {},
        commandFn: () => {},
        addFn: async () => ({ delivery: "completed", body: {} }),
      })({ body: { payload: {}, headers: {} } }, sent),
      (error) => error.statusCode === 500,
    );
    assert.equal(f.saved.length, 0);
  });
});
