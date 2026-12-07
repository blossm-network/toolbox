import assert from "node:assert/strict";

import postTransaction from "../index.js";

process.env.DOMAIN = "some-domain";
process.env.SERVICE = "some-service";
process.env.NETWORK = "some-network";

const event = (root, idempotency) => ({
  event: {
    headers: {
      root,
      idempotency,
      action: "some-action",
      topic: "some-topic",
      created: "some-created",
      version: 0,
      domain: "some-domain",
      service: "some-service",
      network: "some-network",
    },
    payload: {},
  },
});

describe("Event store post transaction order", () => {
  it("returns events in submitted order when roots interleave", async () => {
    const { events } = await postTransaction({
      normalizeTransactionFn: (tx) => tx,
      eventData: [event("b", "1"), event("a", "2"), event("b", "3")],
      saveEventsFn: async () => {},
      reserveRootCountsFn: async ({ root, amount }) => ({
        root,
        value: amount,
      }),
    })();
    assert.deepEqual(
      events.map(({ headers }) => [headers.idempotency, headers.number]),
      [
        ["1", 0],
        ["2", 0],
        ["3", 1],
      ],
    );
  });
});
