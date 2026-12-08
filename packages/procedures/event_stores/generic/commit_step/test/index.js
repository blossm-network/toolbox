import assert from "node:assert/strict";
import { COMMITTED, DUPLICATE } from "@blossm/event-outcome-consts";
import stepKey from "@blossm/step-key";

import commitStep, { read } from "../index.js";

const step = {
  consumer: "some-consumer",
  rule: "some-rule",
  operation: "some-operation",
  step: "some-step",
};

const event = (payload = { a: 1 }, overrides = {}) => ({
  event: {
    headers: {
      root: "some-root",
      idempotency: "from-the-caller",
      action: "some-action",
      topic: "some-topic",
      created: new Date().toISOString(),
      version: 0,
      domain: "some-domain",
      service: "some-service",
      network: "some-network",
      ...overrides.headers,
    },
    payload,
    ...overrides.event,
  },
  ...(overrides.number != undefined && { number: overrides.number }),
});

// The real handlers over an in-memory store with unique keys.
const fixture = (extra = {}) => {
  const saved = [];
  let published = 0;
  const hooks = {};
  const adapter = {
    normalizeTransactionFn: (tx) => tx,
    findEventsFn: async ({ query }) =>
      saved.filter(
        (e) => e.headers.idempotency === query["headers.idempotency"],
      ),
    // Counts follow what is saved, so a failed write reserves nothing.
    reserveRootCountsFn: async ({ root, amount }) => ({
      root,
      value: saved.filter((e) => e.headers.root === root).length + amount,
    }),
    // All or nothing, with the store's unique key.
    saveEventsFn: async ({ events }) => {
      if (hooks.beforeSave) await hooks.beforeSave();
      for (const { headers } of events)
        if (saved.some((e) => e.headers.idempotency === headers.idempotency))
          throw Object.assign(new Error("Duplicates."), { statusCode: 412 });
      saved.push(...events);
    },
    createTransactionFn: (fn) => fn(),
    ...extra,
    publishPendingFn: async () => {
      published++;
    },
  };
  const call = async (handler, req) => {
    let sent;
    await handler(req, { send: (body) => (sent = body) });
    return sent;
  };
  return {
    saved,
    hooks,
    published: () => published,
    commit: (eventData, overrides = {}) =>
      call(commitStep(adapter), {
        body: { ...step, eventData, tx: { path: [] }, ...overrides },
      }),
    read: (overrides = {}) =>
      call(read(adapter), { query: { ...step, ...overrides } }),
  };
};

describe("Event store commit step", () => {
  let environment;
  beforeEach(() => {
    environment = { ...process.env };
    Object.assign(process.env, {
      DOMAIN: "some-domain",
      SERVICE: "some-service",
      NETWORK: "some-network",
      NODE_ENV: "test",
    });
  });
  afterEach(() => {
    for (const key of Object.keys(process.env))
      if (!(key in environment)) delete process.env[key];
    Object.assign(process.env, environment);
  });

  it("writes a step once, under keys it derives, and answers the stored events", async () => {
    const f = fixture();
    const first = await f.commit([event({ a: 1 }), event({ a: 2 })]);
    assert.equal(first.outcome, COMMITTED);
    assert.deepEqual(
      first.events.map(({ headers }) => headers.idempotency),
      [0, 1].map((ordinal) => stepKey({ ...step, ordinal })),
    );
    assert.deepEqual(
      first.events.map(({ headers }) => headers.number),
      [0, 1],
    );
    assert.equal(f.published(), 1);

    // Made at another time, carried by another transaction: still the same step.
    const again = await f.commit([event({ a: 1 }), event({ a: 2 })], {
      tx: { id: "another", path: [] },
    });
    assert.equal(again.outcome, DUPLICATE);
    assert.deepEqual(
      again.events.map(({ hash }) => hash),
      first.events.map(({ hash }) => hash),
    );
    assert.equal(f.saved.length, 2);
    assert.equal(f.published(), 1);
    assert.deepEqual(await f.read(), { events: first.events });
  });

  it("answers an empty list for a step that has not run", async () => {
    const f = fixture();
    assert.deepEqual(await f.read(), { events: [] });
    await f.commit([event()]);
    assert.deepEqual(await f.read({ step: "another-step" }), { events: [] });
  });

  it("refuses the same step asked to write something else, and writes nothing", async () => {
    const f = fixture();
    await f.commit([event({ a: 1 }, { number: 0 })]);
    for (const changed of [
      [event({ a: 2 })],
      [event({ a: 1 }, { headers: { root: "another-root" } })],
      [event({ a: 1 }, { headers: { action: "another-action" } })],
      [event({ a: 1 }, { headers: { version: 1 } })],
      [event({ a: 1 }, { event: { context: { a: "some-context" } } })],
      [event({ a: 1 }, { event: { groupsAdded: [{ root: "some-group" }] } })],
      [event({ a: 1 }, { number: 1 })],
      [event({ a: 1 }), event({ a: 1 })],
    ])
      await assert.rejects(
        f.commit(changed),
        (error) =>
          error.statusCode === 409 && error.toJSON().info.step === "some-step",
      );
    assert.equal(f.saved.length, 1);
  });

  it("refuses fewer events than the step wrote before", async () => {
    const f = fixture();
    await f.commit([event({ a: 1 }), event({ a: 2 })]);
    await assert.rejects(
      f.commit([event({ a: 1 })]),
      (error) => error.statusCode === 409,
    );
    assert.equal(f.saved.length, 2);
  });

  it("compares payloads as the store casts them", async () => {
    const f = fixture({
      normalizePayloadFn: async (payload) => ({ ...payload, cast: true }),
    });
    const first = await f.commit([event({ a: 1 })]);
    assert.deepEqual(first.events[0].payload, { a: 1, cast: true });
    assert.equal((await f.commit([event({ a: 1 })])).outcome, DUPLICATE);
  });

  it("treats a null payload as null and an absent one as empty, as storage does", async () => {
    const f = fixture();
    const nothing = () => [event(null)];
    const first = await f.commit(nothing());
    assert.equal(first.events[0].payload, null);
    assert.equal((await f.commit(nothing())).outcome, DUPLICATE);
    await assert.rejects(
      f.commit([event({})]),
      (error) => error.statusCode === 409,
    );

    const absent = () => {
      const [
        {
          event: { headers },
        },
      ] = [event()];
      return [{ event: { headers } }];
    };
    const other = { step: "another-step" };
    const stored = await f.commit(absent(), other);
    assert.deepEqual(stored.events[0].payload, {});
    assert.equal((await f.commit([event({})], other)).outcome, DUPLICATE);
  });

  it("answers the winner's events when it loses a race to write the step", async () => {
    const f = fixture();
    let winner;
    f.hooks.beforeSave = async () => {
      // Another writer finishes the same step between the lookup and the save.
      f.hooks.beforeSave = undefined;
      winner = await f.commit([event({ a: 1 })]);
    };
    const loser = await f.commit([event({ a: 1 })]);
    assert.equal(winner.outcome, COMMITTED);
    assert.equal(loser.outcome, DUPLICATE);
    assert.equal(loser.events[0].hash, winner.events[0].hash);
    assert.equal(f.saved.length, 1);
  });

  it("refuses a race it lost to a writer of something else", async () => {
    const f = fixture();
    f.hooks.beforeSave = async () => {
      f.hooks.beforeSave = undefined;
      await f.commit([event({ a: 2 })]);
    };
    await assert.rejects(
      f.commit([event({ a: 1 })]),
      (error) => error.statusCode === 409,
    );
    assert.equal(f.saved.length, 1);
  });

  // Another writer's step commits while this one is reading it: the first
  // read of the given key finds nothing, later reads find what is stored.
  const torn = (f, hidden) => {
    const find = async ({ query }) =>
      f.saved.filter(
        (e) => e.headers.idempotency === query["headers.idempotency"],
      );
    let hide = true;
    return async ({ query }) => {
      if (hide && query["headers.idempotency"] === hidden) {
        hide = false;
        return [];
      }
      return find({ query });
    };
  };

  for (const ordinal of [0, 1])
    it(`answers a step it read while event ${ordinal} of it was not yet visible`, async () => {
      const f = fixture();
      const winner = await f.commit([event({ a: 1 }), event({ a: 2 })]);
      const g = fixture({
        findEventsFn: torn(f, stepKey({ ...step, ordinal })),
        saveEventsFn: async () => assert.fail("Nothing is written."),
      });
      assert.deepEqual(await g.commit([event({ a: 1 }), event({ a: 2 })]), {
        outcome: DUPLICATE,
        events: winner.events,
      });
    });

  it("answers a longer step as another step when its last event was not yet visible", async () => {
    const f = fixture();
    await f.commit([event({ a: 1 }), event({ a: 2 })]);
    const g = fixture({
      findEventsFn: torn(f, stepKey({ ...step, ordinal: 1 })),
    });
    await assert.rejects(
      g.commit([event({ a: 1 })]),
      (error) => error.statusCode === 409,
    );
  });

  it("still refuses a step that really differs after reading it again", async () => {
    const f = fixture();
    await f.commit([event({ a: 1 }), event({ a: 2 })]);
    const g = fixture({
      findEventsFn: torn(f, stepKey({ ...step, ordinal: 1 })),
    });
    await assert.rejects(
      g.commit([event({ a: 1 }), event({ a: 3 })]),
      (error) =>
        error.statusCode === 409 && error.toJSON().info.step === "some-step",
    );
    assert.equal(f.saved.length, 2);
  });

  it("passes on a stale number that no other writer of the step explains", async () => {
    const f = fixture();
    await assert.rejects(
      f.commit([event({ a: 1 }, { number: 3 })]),
      (error) => error.statusCode === 412,
    );
    assert.equal(f.saved.length, 0);
  });

  it("refuses a step with no events or without its names", async () => {
    const f = fixture();
    await assert.rejects(f.commit([]), (error) => error.statusCode === 400);
    await assert.rejects(
      f.commit([event()], { step: "" }),
      (error) => error.statusCode === 400,
    );
    await assert.rejects(
      f.read({ operation: undefined }),
      (error) => error.statusCode === 400,
    );
    assert.equal(f.saved.length, 0);
  });

  it("does not publish in local mode", async () => {
    process.env.NODE_ENV = "local";
    const f = fixture();
    await f.commit([event()]);
    assert.equal(f.published(), 0);
  });
});
