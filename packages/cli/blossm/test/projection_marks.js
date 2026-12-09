import assert from "assert";
import { load } from "./load.js";
import composeUpdate from "../../../lib/compose_update/index.js";

const headers = {
  service: "animals",
  domain: "bird",
  root: "root",
  network: "some.network",
};
const fixture = async ({ handler, found = [], aggregateFn }) => {
  const updates = [];
  const deletions = [];
  const projection = await load("blossm/src/projection/deploy/src/index.js", {
    projection: (options) => options,
    config: { name: "cards" },
    process: { env: { NODE_ENV: "local" } },
    handlers: { animals: { bird: handler } },
    viewStore: () => ({
      set: () => ({
        update: async (args) => {
          updates.push(args);
          return { body: {} };
        },
        delete: async (...args) => deletions.push(args),
        idStream: async (fn) => {
          for (const id of found) await fn({ id });
        },
      }),
    }),
    command: () => ({ set: () => ({ issue: async () => {} }) }),
    logger: { error: () => {}, warn: () => {} },
    gcpToken: () => {},
    gcpSecret: { get: () => {} },
    gcpQueue: { enqueue: () => {} },
    composeUpdate,
  });
  return {
    updates,
    deletions,
    run: (lastEventNumber, push = false) =>
      projection.mainFn({
        aggregate: {
          headers: {
            ...headers,
            ...(lastEventNumber != undefined && { lastEventNumber }),
          },
          state: {},
        },
        push,
        aggregateFn,
      }),
  };
};
const mark = (number) => ({ ...headers, number });

describe("Generated projection marks", () => {
  it("marks a write with the played root and the number of its last event", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "a" } }),
    });
    await test.run(4);
    assert.deepEqual(test.updates[0].mark, mark(4));
  });

  it("marks a write at number 0", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "a" } }),
    });
    await test.run(0, true);
    assert.deepEqual(test.updates[0].mark, mark(0));
  });

  it("marks a removal the same way", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", del: true }),
    });
    await test.run(7);
    assert.equal(test.deletions[0][0], "id");
    assert.deepEqual(test.deletions[0][1].mark, mark(7));
  });

  it("marks every operation of one play with the same number", async () => {
    const test = await fixture({
      handler: async () => ({
        ops: [
          { id: "one", update: { label: "a" } },
          { id: "one", update: { other: "b" } },
          { id: "two", del: true, update: {} },
        ],
        id: "three",
        update: { label: "c" },
      }),
    });
    await test.run(2);
    assert.deepEqual(
      test.updates.map(({ id, mark }) => [id, mark]),
      [
        ["one", mark(2)],
        ["one", mark(2)],
        ["three", mark(2)],
      ],
    );
    assert.deepEqual(test.deletions[0][1].mark, mark(2));
  });

  it("marks the rows a query finds, each for the played root", async () => {
    const test = await fixture({
      found: ["first", "second"],
      handler: async () => ({
        query: { "owner.id": "root" },
        update: { "owner.name": "new" },
      }),
    });
    await test.run(5);
    assert.deepEqual(
      test.updates.map(({ id, mark }) => [id, mark]),
      [
        ["first", mark(5)],
        ["second", mark(5)],
      ],
    );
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
    await test.run(3);
    assert.deepEqual(test.updates[0].mark, mark(3));
  });

  it("sends no mark for an aggregate that says no last event", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "a" } }),
    });
    await test.run();
    assert.equal("mark" in test.updates[0], false);
  });
});
