import assert from "node:assert/strict";
import { restore, replace, fake } from "sinon";

import deps from "../deps.js";
import eventStore from "../index.js";

const domain = "some-domain";
const service = "some-service";
const region = "some-region";
const context = { a: "some-context" };
const claims = "some-claims";
const internalFn = "some-internal-token-fn";
const step = {
  consumer: "some-consumer",
  rule: "some-rule",
  operation: "some-operation",
  step: "some-step",
};

// Records each link of rpc(...).<method>(data).in(place).with(options).
const record = () => {
  const calls = {};
  const result = { body: "some-body" };
  const chain = (method) => (data) => {
    calls.method = method;
    calls.data = data;
    return {
      in: (place) => {
        calls.in = place;
        return {
          with: (options) => {
            calls.with = options;
            return result;
          },
        };
      },
    };
  };
  replace(
    deps,
    "rpc",
    fake((target) => {
      calls.rpc = target;
      return { get: chain("get"), post: chain("post") };
    }),
  );
  return { calls, result };
};

const set = () =>
  eventStore({ domain, service, region }).set({
    context,
    claims,
    token: { internalFn },
    enqueue: { fn: () => assert.fail("A step is never queued.") },
  });

describe("Event store exact events and steps", () => {
  afterEach(restore);

  it("reads an event by hash", () => {
    const { calls, result } = record();
    assert.equal(set().event("some-hash"), result);
    assert.deepEqual(calls, {
      rpc: {
        region,
        operationNameComponents: [domain, service, "event-store"],
      },
      method: "get",
      data: { id: "some-hash" },
      in: { context },
      with: { path: "/events", internalTokenFn: internalFn, claims },
    });
  });

  it("reads an event by root and number", () => {
    const { calls } = record();
    eventStore({ domain, service, region }).event({
      root: "some-root",
      number: 0,
    });
    assert.deepEqual(calls.data, { root: "some-root", number: 0 });
    assert.deepEqual(calls.with, { path: "/events" });
  });

  it("reads what a step wrote", () => {
    const { calls, result } = record();
    assert.equal(set().step(step), result);
    assert.equal(calls.method, "get");
    assert.deepEqual(calls.data, step);
    assert.deepEqual(calls.with, {
      path: "/steps",
      internalTokenFn: internalFn,
      claims,
    });
  });

  it("writes a step directly, even when the client can queue", () => {
    const { calls, result } = record();
    assert.equal(
      set().commitStep({
        ...step,
        eventData: "some-event-data",
        tx: {
          id: "some-tx-id",
          path: "some-tx-path",
          callerHmac: "some-caller-hmac",
        },
      }),
      result,
    );
    assert.equal(calls.method, "post");
    assert.deepEqual(calls.data, {
      ...step,
      eventData: "some-event-data",
      tx: {
        claims,
        path: "some-tx-path",
        callerHmac: "some-caller-hmac",
        id: "some-tx-id",
      },
    });
    assert.deepEqual(calls.with, {
      path: "/steps",
      internalTokenFn: internalFn,
      claims,
    });
  });

  it("sends a transaction that names only the caller, when adding and for a step", () => {
    const tx = { callerHmac: "some-caller-hmac" };
    const { calls } = record();
    eventStore({ domain, service, region }).add({
      eventData: "some-event-data",
      tx,
    });
    assert.deepEqual(calls.data.tx, tx);
    eventStore({ domain, service, region })
      .set()
      .commitStep({ ...step, tx });
    assert.deepEqual(calls.data.tx, tx);
  });

  it("asks for stored events when adding", () => {
    const { calls } = record();
    eventStore({ domain, service, region }).add({
      eventData: "some-event-data",
      returnEvents: true,
    });
    assert.deepEqual(calls.data, {
      eventData: "some-event-data",
      returnEvents: true,
    });
    assert.deepEqual(calls.with, { includeDelivery: true });
  });
});
