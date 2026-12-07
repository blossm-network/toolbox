import { COMMITTED, DUPLICATE } from "@blossm/event-outcome-consts";
import assert from "node:assert/strict";
import post from "../index.js";

const event = (key, root = "some-root") => ({
  headers: {
    root,
    idempotency: key,
    action: "answer",
    topic: "some-topic",
    created: "2026-10-23T12:00:00.000Z",
    version: 0,
    domain: "some-domain",
    service: "some-service",
    network: "some-network",
  },
  payload: { key },
});

const fixture = () => {
  const saved = [];
  const handler = post({
    normalizeTransactionFn: (tx) => tx,
    idempotencyConflictCheckFn: async (key) =>
      saved.some((e) => e.headers.idempotency === key),
    findEventsFn: async ({ query }) =>
      saved.filter(
        (e) => e.headers.idempotency === query["headers.idempotency"],
      ),
    reserveRootCountsFn: async ({ root, amount }) => ({
      root,
      value: saved.filter((e) => e.headers.root === root).length + amount,
    }),
    saveEventsFn: async ({ events }) => {
      saved.push(...events);
    },
    createTransactionFn: (fn) => fn(),
    publishPendingFn: async () => {},
  });
  return async (eventData, body = { returnEvents: true }) => {
    let result;
    await handler(
      { body: { eventData, ...body } },
      {
        send: (sent) => (result = sent),
        sendStatus: (code) => (result = code),
      },
    );
    return result;
  };
};

describe("Stored events in the post response", () => {
  let environment;
  beforeEach(() => {
    environment = { ...process.env };
    Object.assign(process.env, {
      DOMAIN: "some-domain",
      SERVICE: "some-service",
      NETWORK: "some-network",
      NODE_ENV: "local",
    });
  });
  afterEach(() => {
    for (const key of Object.keys(process.env))
      if (!(key in environment)) delete process.env[key];
    Object.assign(process.env, environment);
  });

  it("answers each event as stored, in submitted order, across roots", async () => {
    const run = fixture();
    const { outcomes, events } = await run([
      { event: event("one", "b") },
      { event: event("two", "a") },
      { event: event("three", "b") },
    ]);
    assert.deepEqual(outcomes, [COMMITTED, COMMITTED, COMMITTED]);
    assert.deepEqual(
      events.map(({ headers, payload }) => [payload.key, headers.number]),
      [
        ["one", 0],
        ["two", 0],
        ["three", 1],
      ],
    );
    assert.ok(events.every(({ hash }) => typeof hash == "string"));
  });

  it("answers the event already stored for a duplicate, earlier or in this batch", async () => {
    const run = fixture();
    const {
      events: [first],
    } = await run([{ event: event("old") }]);
    const { outcomes, events } = await run([
      { event: event("fresh") },
      { event: event("old") },
      { event: event("fresh") },
    ]);
    assert.deepEqual(outcomes, [COMMITTED, DUPLICATE, DUPLICATE]);
    assert.equal(events[1].hash, first.hash);
    assert.equal(events[2].hash, events[0].hash);
  });

  it("refuses to answer stored events when the adapter cannot find them", async () => {
    const handler = post({});
    await assert.rejects(
      handler({ body: { eventData: [], returnEvents: true } }, {}),
      (error) => error.statusCode === 400,
    );
  });

  it("leaves the response alone unless events are asked for", async () => {
    const run = fixture();
    assert.deepEqual(
      await run([{ event: event("a") }], { returnOutcomes: true }),
      { outcomes: [COMMITTED] },
    );
    assert.equal(await run([{ event: event("b") }], {}), 204);
  });
});
