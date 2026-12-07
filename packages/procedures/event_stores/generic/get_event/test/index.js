import assert from "node:assert/strict";

import getEvent from "../index.js";

const stored = { hash: "some-hash", headers: { root: "some-root", number: 2 } };

const run = async (req, events = [stored]) => {
  const queries = [];
  let sent;
  await getEvent({
    findEventsFn: async ({ query }) => {
      queries.push(query);
      return events;
    },
  })({ params: {}, query: {}, ...req }, { send: (body) => (sent = body) });
  return { sent, queries };
};

describe("Event store get event", () => {
  it("answers the event with a hash", async () => {
    const { sent, queries } = await run({ params: { hash: "some-hash" } });
    assert.equal(sent, stored);
    assert.deepEqual(queries, [{ hash: "some-hash" }]);
  });

  it("answers the event at a root's number", async () => {
    const { sent, queries } = await run({
      query: { root: "some-root", number: "2" },
    });
    assert.equal(sent, stored);
    assert.deepEqual(queries, [
      { "headers.root": "some-root", "headers.number": 2 },
    ]);
  });

  it("answers 404 when nothing is stored there", async () => {
    await assert.rejects(
      run({ params: { hash: "missing" } }, []),
      (error) => error.statusCode === 404,
    );
  });

  it("refuses a read that names no single event", async () => {
    for (const query of [
      {},
      { root: "some-root" },
      { number: "1" },
      { root: "some-root", number: "-1" },
      { root: "some-root", number: "1.5" },
      { root: "some-root", number: "x" },
    ])
      await assert.rejects(run({ query }), (error) => error.statusCode === 400);
  });
});
