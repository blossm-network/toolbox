import assert from "node:assert/strict";
import stepKey from "@blossm/step-key";

import { run, COMPLETE } from "../index.js";
import rerun from "../rerun.js";

const rules = [
  { id: "finish", action: "answer", domain: "challenge", service: "core" },
];
const source = {
  hash: "source-hash",
  headers: {
    root: "challenge-root",
    action: "answer",
    domain: "challenge",
    service: "core",
    network: "some-network",
  },
  payload: { upgrade: "some-upgrade" },
  context: { session: { root: "some-session" } },
  tx: { id: "source-tx", claims: { sub: "someone" }, path: [{ hash: "a" }] },
};
const consumer = "complete.challenge.core";
const key = { consumer, rule: "finish", operation: "source-hash" };

// A step store that keeps the first write of each step, as the real one does.
const fixture = (mainFn, overrides = {}) => {
  const steps = new Map();
  const calls = { commit: [], command: [], main: 0 };
  const id = ({ domain, service, consumer, rule, operation, step }) =>
    JSON.stringify([domain, service, consumer, rule, operation, step]);
  const options = {
    rules,
    mainFn: async (input) => {
      calls.main++;
      return mainFn(input);
    },
    readStepFn: async (step) => steps.get(id(step)) || [],
    commitStepFn: async (step) => {
      calls.commit.push(step);
      const outcome = steps.has(id(step)) ? "duplicate" : "committed";
      if (!steps.has(id(step)))
        steps.set(
          id(step),
          step.eventData.map(({ event }, ordinal) => ({
            hash: `${step.step}-${ordinal}`,
            headers: event.headers,
            payload: event.payload,
          })),
        );
      return { outcome, events: steps.get(id(step)) };
    },
    aggregateFn: (set) => ({ aggregate: set }),
    queryAggregatesFn: () => {},
    readFactFn: () => {},
    streamFactFn: () => {},
    countFn: () => {},
    commandFn: (set) => async (command) => {
      calls.command.push({ set, command });
      return { body: "some-body" };
    },
    ...overrides,
  };
  // How many events each store holds.
  const counts = () => {
    const result = {};
    for (const events of steps.values())
      for (const { headers } of events) {
        const store = `${headers.domain}.${headers.service}`;
        result[store] = (result[store] || 0) + 1;
      }
    return result;
  };
  return { steps, calls, run: run(options), id, options, counts };
};

const done = { action: "complete", root: "challenge-root", payload: {} };

describe("Command run for an event", () => {
  let environment;
  beforeEach(() => {
    environment = { ...process.env };
    Object.assign(process.env, {
      NAME: "complete",
      DOMAIN: "challenge",
      SERVICE: "core",
      NETWORK: "some-network",
    });
  });
  afterEach(() => {
    for (const name of Object.keys(process.env))
      if (!(name in environment)) delete process.env[name];
    Object.assign(process.env, environment);
  });

  it("runs the command with the whole event and answers the stored completion", async () => {
    let input;
    const f = fixture(async (given) => {
      input = given;
      return { events: [done] };
    });
    const completion = await f.run({ rule: "finish", event: source });

    assert.deepEqual(input.operation, {
      id: "source-hash",
      rule: "finish",
      source,
    });
    assert.deepEqual(input.context, source.context);
    assert.deepEqual(input.claims, source.tx.claims);
    assert.deepEqual(input.aggregateFn, {
      aggregate: { context: source.context, claims: source.tx.claims },
    });
    // Nothing that would differ from one run to the next.
    assert.equal(input.generateRootFn, undefined);
    assert.equal(input.payload, undefined);

    assert.equal(completion.hash, "complete-0");
    const [commit] = f.calls.commit;
    assert.deepEqual(
      { ...commit, eventData: undefined, tx: undefined },
      {
        domain: "challenge",
        service: "core",
        ...key,
        step: COMPLETE,
        eventData: undefined,
        tx: undefined,
        context: source.context,
        claims: source.tx.claims,
      },
    );
    assert.equal(commit.tx.id, "source-tx");
    assert.deepEqual(commit.tx.path[0], { hash: "a" });
    assert.equal(commit.tx.path[1].name, "complete");
  });

  it("answers a stored completion without running the command", async () => {
    const f = fixture(async () => ({ events: [done] }));
    const first = await f.run({ rule: "finish", event: source });
    const second = await f.run({ rule: "finish", event: source });
    assert.equal(f.calls.main, 1);
    assert.equal(second, first);
    assert.equal(f.calls.commit.length, 1);
  });

  it("writes named steps directly and hands back what the store holds", async () => {
    let written;
    const f = fixture(async ({ logEventsFn }) => {
      written = await logEventsFn(
        [
          {
            action: "register",
            domain: "account",
            root: "account-root",
            payload: { a: 1 },
            correctNumber: 0,
          },
        ],
        { step: "carried:0" },
      );
      return { events: [done] };
    });
    await f.run({ rule: "finish", event: source });
    assert.equal(written[0].hash, "carried:0-0");
    const [step] = f.calls.commit;
    assert.equal(step.step, "carried:0");
    assert.equal(step.domain, "account");
    assert.equal(step.service, "core");
    assert.equal(step.eventData[0].number, 0);
    assert.equal(step.eventData[0].event.headers.root, "account-root");
    assert.equal("async" in step, false);
  });

  it("sends another command as a named step with that step's key", async () => {
    const f = fixture(async ({ commandFn }) => {
      await commandFn({ name: "upgrade", domain: "session", step: "upgrade" });
      return { events: [done] };
    });
    await f.run({ rule: "finish", event: source });
    const [{ set, command }] = f.calls.command;
    assert.equal(set.idempotency, stepKey({ ...key, step: "upgrade" }));
    assert.equal(set.txId, "source-tx");
    assert.deepEqual(set.context, source.context);
    assert.equal(command.name, "upgrade");
  });

  for (const [title, mainFn] of [
    ["a step with no name", ({ logEventsFn }) => logEventsFn([done])],
    [
      "a step name used twice",
      async ({ logEventsFn }) => {
        await logEventsFn([done], { step: "one" });
        await logEventsFn([done], { step: "one" });
      },
    ],
    [
      "the completion step's name",
      ({ logEventsFn }) => logEventsFn([done], { step: COMPLETE }),
    ],
    [
      "a command with no step name",
      ({ commandFn }) => commandFn({ name: "upgrade", domain: "session" }),
    ],
    [
      "a queued command",
      ({ commandFn }) =>
        commandFn({ name: "upgrade", step: "upgrade", async: true }),
    ],
    [
      "a step with no events",
      ({ logEventsFn }) => logEventsFn([], { step: "one" }),
    ],
    [
      "a step across two stores",
      ({ logEventsFn }) =>
        logEventsFn([done, { ...done, domain: "account" }], { step: "one" }),
    ],
    [
      "a step event with no root",
      ({ logEventsFn }) =>
        logEventsFn([{ action: "register" }], { step: "one" }),
    ],
    [
      "a step event that its own rule runs for",
      ({ logEventsFn }) =>
        logEventsFn([{ ...done, action: "answer" }], { step: "one" }),
    ],
    [
      "a final event that its own rule runs for",
      () => ({ events: [{ ...done, action: "answer" }] }),
    ],
    ["no final event", () => ({})],
    ["two final events", () => ({ events: [done, done] })],
    [
      "a final event in another store",
      () => ({ events: [{ ...done, domain: "account" }] }),
    ],
  ])
    it(`refuses ${title}, and nothing completes`, async () => {
      const f = fixture(mainFn);
      await assert.rejects(
        f.run({ rule: "finish", event: source }),
        (error) => error.statusCode === 500,
      );
      assert.equal(f.calls.command.length, 0);
      assert.equal(f.calls.commit.length, title.includes("twice") ? 1 : 0);
      assert.equal(
        f.steps.has(
          f.id({
            domain: "challenge",
            service: "core",
            ...key,
            step: COMPLETE,
          }),
        ),
        false,
      );
    });

  for (const [title, answer] of [
    ["queued", { delivery: "queued" }],
    ["unanswered", undefined],
    ["without its events", { outcomes: ["unknown"] }],
    ["with fewer events than sent", { events: [] }],
    ["with an event that has no hash", { events: [{ headers: {} }] }],
  ])
    it(`does not count a step that came back ${title}`, async () => {
      const f = fixture(async () => ({ events: [done] }), {
        commitStepFn: async () => answer,
      });
      await assert.rejects(
        f.run({ rule: "finish", event: source }),
        (error) => error.statusCode === 500,
      );
    });

  it("does not finish when the completion cannot be read back", async () => {
    const f = fixture(async () => ({ events: [done] }), {
      readStepFn: async () => [],
    });
    await assert.rejects(
      f.run({ rule: "finish", event: source }),
      (error) => error.statusCode === 500,
    );
  });

  it("keeps nothing the command returns but its events", async () => {
    const secrets = {
      response: { code: "123456", email: "someone@example.com" },
      tokens: [{ network: "some-network", type: "access", value: "a.b.c" }],
      revoke: [{ type: "challenge" }],
      headers: { "set-cookie": "secret" },
      thenFn: () => assert.fail("Not run for an event."),
    };
    const f = fixture(async () => ({ events: [done], ...secrets }));
    const completion = await f.run({ rule: "finish", event: source });
    const kept = JSON.stringify([f.calls.commit, [...f.steps], completion]);
    for (const secret of ["123456", "someone@example.com", "a.b.c", "secret"])
      assert.equal(kept.includes(secret), false);
    assert.deepEqual(Object.keys(completion), ["hash", "headers", "payload"]);
  });

  it("refuses a rule that isn't declared or an event the rule isn't for", async () => {
    const f = fixture(async () => ({ events: [done] }));
    for (const input of [
      { rule: "other", event: source },
      { rule: "finish", event: { ...source, hash: undefined } },
      {
        rule: "finish",
        event: { ...source, headers: { ...source.headers, action: "issue" } },
      },
      {
        rule: "finish",
        event: { ...source, headers: { ...source.headers, domain: "scene" } },
      },
    ])
      await assert.rejects(f.run(input), (error) => error.statusCode === 400);
    assert.equal(f.calls.main, 0);
  });

  // What the runner cannot enforce and a command's test must: a rerun of the
  // handler names and sends every step as the first run did.
  describe("rerun with its completion hidden", () => {
    const plan =
      (vary = () => ({})) =>
      async ({ operation, logEventsFn }) => {
        const { name = "upgrade", domain = "session" } = vary();
        await logEventsFn(
          [
            {
              action: "upgrade",
              root: operation.source.payload.upgrade,
              domain,
            },
          ],
          { step: name },
        );
        return { events: [done] };
      };
    const check = (f) =>
      rerun({
        options: f.options,
        rule: "finish",
        event: source,
        countsFn: f.counts,
      });

    it("passes a plan that is the same on every run", async () => {
      const f = fixture(plan());
      const completion = await check(f);
      assert.equal(completion.hash, "complete-0");
      assert.equal(f.calls.main, 2);
      assert.deepEqual(f.counts(), { "session.core": 1, "challenge.core": 1 });
    });

    for (const [title, second, counts] of [
      [
        "name",
        { name: "upgrade-again" },
        { "session.core": 2, "challenge.core": 1 },
      ],
      [
        "destination",
        { domain: "account" },
        { "session.core": 1, "account.core": 1, "challenge.core": 1 },
      ],
    ])
      it(`fails a plan whose rerun changes only a step's ${title}`, async () => {
        let runs = 0;
        const f = fixture(plan(() => (runs++ ? second : {})));
        await assert.rejects(
          check(f),
          (error) =>
            error.code === "ERR_ASSERTION" &&
            /name or destination changed/.test(error.message),
        );
        assert.equal(f.calls.main, 2);
        // The second effect that the gate is there to catch.
        assert.deepEqual(f.counts(), counts);
      });
  });

  it("lets two runs of one event race to one completion", async () => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const f = fixture(async ({ logEventsFn }) => {
      await logEventsFn([{ ...done, action: "completing" }], { step: "one" });
      await gate;
      return { events: [done] };
    });
    const both = [
      f.run({ rule: "finish", event: source }),
      f.run({ rule: "finish", event: source }),
    ];
    release();
    const [a, b] = await Promise.all(both);
    assert.equal(a, b);
    assert.equal(f.steps.size, 2);
  });
});
