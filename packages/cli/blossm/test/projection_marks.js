import assert from "assert";
import { load } from "./load.js";
import composeUpdate from "../../../lib/compose_update/index.js";

const headers = {
  service: "animals",
  domain: "bird",
  root: "root",
  network: "some.network",
};
const fixture = async ({ handler, aggregateFn, generation = 9 } = {}) => {
  const updates = [];
  const deletions = [];
  const sets = [];
  const calls = { store: 0, generations: 0, plays: [] };
  const projection = await load("blossm/src/projection/deploy/src/index.js", {
    projection: (options) => options,
    projectionRpc: () => ({
      set: (set) => ({
        play: async (play) => calls.plays.push({ set, play }),
      }),
    }),
    config: { name: "cards" },
    process: { env: { NODE_ENV: "local" } },
    handlers: { animals: { bird: handler } },
    viewStore: () => ({
      set: (set) => {
        sets.push(set);
        return {
          update: async (args) => {
            calls.store++;
            updates.push(args);
            return { body: {} };
          },
          delete: async (...args) => {
            calls.store++;
            deletions.push(args);
          },
          idStream: async () => {
            calls.store++;
          },
          replayGeneration: async () => {
            calls.generations++;
            return { body: { generation } };
          },
        };
      },
    }),
    command: () => ({ set: () => ({ issue: async () => {} }) }),
    logger: { error: () => {}, warn: () => {} },
    gcpToken: "some-token-fn",
    gcpSecret: { get: () => {} },
    gcpQueue: { enqueue: "some-enqueue-fn" },
    composeUpdate,
  });
  return {
    projection,
    updates,
    deletions,
    sets,
    calls,
    run: (lastEventNumber, { push = false, generation = 0, ...more } = {}) =>
      projection.mainFn({
        aggregate: { headers: { ...headers, lastEventNumber }, state: {} },
        push,
        generation,
        aggregateFn,
        ...more,
      }),
  };
};
const mark = (number, generation = 0) => ({ ...headers, number, generation });

describe("Generated projection marks", () => {
  it("marks a write with the played root, the number of its last event and the play's generation", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "a" } }),
    });
    // A play that an event's notice started.
    await test.run(4, { push: true });
    assert.deepStrictEqual(test.updates[0].mark, mark(4, 0));
    // A play that a replay queued.
    await test.run(4, { generation: 9 });
    assert.deepStrictEqual(test.updates[1].mark, mark(4, 9));
  });

  it("marks a write at event 0", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "a" } }),
    });
    await test.run(0, { push: true });
    assert.deepStrictEqual(test.updates[0].mark, mark(0, 0));
  });

  it("marks a removal the same way", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", del: true }),
    });
    await test.run(7, { generation: 3 });
    assert.equal(test.deletions[0][0], "id");
    assert.deepStrictEqual(test.deletions[0][1].mark, mark(7, 3));
  });

  it("marks each view's operation of one play with the same mark", async () => {
    const test = await fixture({
      handler: async () => ({
        ops: [
          { id: "one", update: { label: "a" } },
          { id: "two", del: true },
        ],
        id: "three",
        update: { label: "c" },
      }),
    });
    await test.run(2, { generation: 5 });
    assert.deepStrictEqual(
      test.updates.map(({ id, mark }) => [id, mark]),
      [
        ["one", mark(2, 5)],
        ["three", mark(2, 5)],
      ],
    );
    assert.deepStrictEqual(test.deletions[0][1].mark, mark(2, 5));
  });

  it("marks by the played root when another root is replayed into the write", async () => {
    const test = await fixture({
      handler: async ({ state }) =>
        state.other
          ? { update: { other: "x" } }
          : {
              id: "id",
              update: { label: "a" },
              replay: [{ root: "other", service: "animals", domain: "bird" }],
            },
      aggregateFn: async () => ({
        headers: { ...headers, root: "other", lastEventNumber: 90 },
        state: { other: true },
      }),
    });
    await test.run(3, { push: true });
    assert.deepStrictEqual(test.updates[0].mark, mark(3, 0));
  });

  it("gives a handler the root's state, and not the action that was played", async () => {
    const given = [];
    const test = await fixture({
      handler: async (args) => {
        given.push(args);
        return { id: "id", update: { label: "a" } };
      },
    });
    await test.run(1, { push: true, action: "chirp" });
    assert.deepStrictEqual(Object.keys(given[0]).sort(), [
      "id",
      "readFactFn",
      "state",
    ]);
  });

  for (const [what, result] of [
    [
      "two operations",
      {
        ops: [
          { id: "one", update: { label: "a" } },
          { id: "one", update: { other: "b" } },
        ],
      },
    ],
    [
      "an operation and the answer's own",
      { ops: [{ id: "one", del: true }], id: "one", update: { label: "a" } },
    ],
    [
      "a write and a removal, among others",
      {
        ops: [
          { id: "zero", update: { label: "a" } },
          { id: "one", update: { label: "a" } },
          { id: "two", update: { label: "a" } },
          { id: "one", del: true },
        ],
      },
    ],
  ])
    it(`refuses a play that names one view in ${what}, before anything is sent to the view store`, async () => {
      const test = await fixture({ handler: async () => result });
      await assert.rejects(test.run(2, { push: true }), /more for one\./);
      assert.equal(test.calls.store, 0);
      assert.deepStrictEqual([test.updates, test.deletions], [[], []]);
    });

  for (const [what, result] of [
    ["a write", { query: { "owner.id": "root" }, update: { name: "new" } }],
    ["a removal", { query: { "owner.id": "root" }, del: true }],
    [
      "one of several operations",
      {
        ops: [
          { id: "one", update: { label: "a" } },
          { query: { "owner.id": "root" }, update: { name: "new" } },
        ],
      },
    ],
  ])
    it(`refuses ${what} by a query and no id, before anything is sent to the view store`, async () => {
      const test = await fixture({ handler: async () => result });
      await assert.rejects(test.run(2, { push: true }), /by its id/);
      assert.equal(test.calls.store, 0);
    });

  it("does nothing for an answer that names no view and has no query", async () => {
    const test = await fixture({ handler: async () => ({}) });
    await test.run(2, { push: true });
    assert.equal(test.calls.store, 0);
  });

  it("takes a query beside an id as a condition on that view", async () => {
    const test = await fixture({
      handler: async () => ({
        id: "id",
        query: { status: "active" },
        del: true,
      }),
    });
    await test.run(2, { push: true });
    assert.deepStrictEqual(test.deletions[0][1].query, { status: "active" });
  });

  it("asks its view store for a replay's generation, as itself and not through a queue", async () => {
    const test = await fixture({ generation: 12 });
    assert.equal(await test.projection.generationFn(), 12);
    assert.equal(test.calls.generations, 1);
    assert.deepStrictEqual(test.sets, [
      { token: { internalFn: "some-token-fn" } },
    ]);
  });

  it("queues a replayed root's play with the replay's generation", async () => {
    const test = await fixture();
    await test.projection.playFn({
      root: "root",
      domain: "bird",
      service: "animals",
      generation: 12,
    });
    assert.deepStrictEqual(test.calls.plays, [
      {
        set: {
          token: { internalFn: "some-token-fn" },
          enqueue: { fn: "some-enqueue-fn" },
        },
        play: {
          root: "root",
          domain: "bird",
          service: "animals",
          generation: 12,
        },
      },
    ]);
  });
});
