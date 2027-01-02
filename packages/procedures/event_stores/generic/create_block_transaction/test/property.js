import assert from "node:assert/strict";
import * as fc from "fast-check";
import hash from "@blossm/hash";

import { buildBlock } from "../index.js";

const duplicate = () =>
  Object.assign(new Error("duplicate key"), { code: "23505" });

// A model of what an event store gives `buildBlock`. A transaction works on
// a copy that replaces the store when it commits; unique keys are checked
// against what is committed, as an index does. `phase2` and `phase3` are
// where the test lets other writers in: while the builder encrypts and signs
// between its transactions, and inside its commit after the chain tip check.
const model = () => {
  let db = { blocks: [], snapshots: [], events: [], counts: new Map() };
  const hooks = {};
  // How many writes any build has tried, kept or not.
  let attempts = 0;
  const sealed = (root, { snapshots } = db) =>
    snapshots.findLast((s) => s.headers.root == root);

  const build = buildBlock({
    createTransactionFn: async (fn) => {
      const transaction = structuredClone(db);
      const result = await fn(transaction);
      db = transaction;
      return result;
    },
    latestBlockFn: async ({ transaction }) => transaction.blocks.at(-1) ?? null,
    rootStreamFn: async ({ fn, transaction }) => {
      for (const [root, { pending }] of transaction.counts)
        if (pending) await fn({ root });
    },
    findOneSnapshotFn: async ({ query, transaction }) =>
      sealed(query["headers.root"], transaction),
    eventStreamFn: async ({ query, fn, transaction }) => {
      for (const event of transaction.events)
        if (
          event.headers.root == query["headers.root"] &&
          !(event.headers.number <= query["headers.number"]?.$gt)
        )
          await fn(event);
    },
    saveSnapshotFn: async ({ snapshot, transaction }) => {
      attempts++;
      if (db.snapshots.some((s) => s.headers.nonce == snapshot.headers.nonce))
        throw duplicate();
      transaction.snapshots.push(snapshot);
      return snapshot;
    },
    saveBlockFn: async ({ block, transaction }) => {
      attempts++;
      await hooks.phase3?.();
      if (db.blocks.some((b) => b.headers.number == block.headers.number))
        throw duplicate();
      transaction.blocks.push(block);
      return block;
    },
    // As the PostgreSQL event store clears them (storage/index.js):
    // `c.value <= s.sealed_count`.
    clearPendingBlocksFn: async ({ sealed, transaction }) => {
      for (const { root, sealedCount } of sealed) {
        const count = transaction.counts.get(root);
        if (count.value <= sealedCount) count.pending = false;
      }
    },
    signFn: async (signed) => {
      await hooks.phase2?.();
      return `signed:${signed}`;
    },
    blockPublisherPublicKeyFn: async () => "key",
    handlers: { add: (state) => ({ amount: (state.amount || 0) + 1 }) },
    isPublic: true,
    blockLimit: 100,
  });

  return {
    get db() {
      return db;
    },
    get attempts() {
      return attempts;
    },
    // One build, with whatever `phase2` and `phase3` do let in during it
    // and not during the builds they start.
    build: async (during = {}) => {
      Object.assign(hooks, during);
      const once = (name) => {
        const fn = hooks[name];
        hooks[name] = fn && (() => ((hooks[name] = undefined), fn()));
      };
      once("phase2");
      once("phase3");
      return build();
    },
    append: (root, amount) => {
      const count = db.counts.get(root) ?? { value: 0 };
      for (let i = 0; i < amount; i++)
        db.events.push({
          hash: `${root}-${count.value + i}`,
          headers: { root, number: count.value + i, action: "add" },
          payload: {},
          context: {},
          tx: { id: `tx-${root}` },
        });
      db.counts.set(root, { value: count.value + amount, pending: true });
    },
    // What holds of the store after any build, committed or aborted.
    check: () => {
      db.blocks.forEach((block, i) => {
        assert.equal(block.headers.number, i);
        assert.equal(block.hash, hash(block.headers).create());
        assert.equal(
          block.headers.pHash,
          i ? db.blocks[i - 1].hash : hash("~").create(),
        );
        assert.equal(
          block.headers.sCount,
          db.snapshots.filter((s) => s.headers.block == i).length,
        );
      });
      for (const [root, { value, pending }] of db.counts) {
        // A root's snapshots follow one another, and between them seal each
        // of its events once.
        const own = db.snapshots.filter((s) => s.headers.root == root);
        own.forEach((snapshot, i) => {
          assert.equal(snapshot.headers.number, i);
          assert.equal(
            snapshot.headers.pHash,
            i ? own[i - 1].hash : hash("~").create(),
          );
          assert.equal(
            snapshot.headers.eCount,
            snapshot.headers.lastEventNumber -
              (i ? own[i - 1].headers.lastEventNumber : -1),
          );
          assert.deepEqual(snapshot.state, {
            amount: snapshot.headers.lastEventNumber + 1,
          });
        });
        // Pending exactly while it has an event no snapshot sealed.
        const sealedCount = (own.at(-1)?.headers.lastEventNumber ?? -1) + 1;
        assert.ok(sealedCount <= value);
        assert.equal(pending, value > sealedCount, `pending of ${root}`);
      }
    },
  };
};

const appends = fc.array(
  fc.record({
    root: fc.constantFrom("a", "b", "c", "d"),
    amount: fc.integer({ min: 1, max: 3 }),
  }),
  { maxLength: 5 },
);

describe("Block build properties", () => {
  it("keeps a root pending when events land on it between the snapshot read and the commit, and never corrupts the chain when another block commits first", async () => {
    let raced = 0;
    let kept = 0;
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            before: appends,
            during: appends,
            rival: fc.constantFrom(undefined, undefined, "phase2", "phase3"),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        async (rounds) => {
          const store = model();
          await store.build();
          for (const { before, during, rival } of rounds) {
            for (const { root, amount } of before) store.append(root, amount);
            const unsealed = store.db.events.length - sum(store.db.snapshots);
            let interfered, attempts;
            const result = await store
              .build({
                phase2: async () => {
                  for (const { root, amount } of during)
                    store.append(root, amount);
                  if (rival == "phase2") await store.build();
                  interfered = structuredClone(store.db);
                  ({ attempts } = store);
                },
                ...(rival == "phase3" && {
                  phase3: async () => {
                    await store.build();
                    interfered = structuredClone(store.db);
                  },
                }),
              })
              .catch((error) => ({ error }));

            if (rival) {
              // Aborted as a conflict, with nothing of its own written.
              assert.equal(result.error?.statusCode, 409);
              assert.deepEqual(structuredClone(store.db), interfered);
              // A tip that moved before the commit began stops it at the
              // check, before any write is tried.
              if (rival == "phase2") assert.equal(store.attempts, attempts);
              raced++;
            } else {
              assert.equal(result.error, undefined);
              // It sealed what it read, and no event that landed after.
              assert.equal(result.block.headers.eCount, unsealed);
              assert.equal(store.db.blocks.at(-1), result.block);
              for (const { root } of during) {
                assert.equal(store.db.counts.get(root).pending, true);
                kept++;
              }
            }
            store.check();
          }
          // Left alone, the next build seals everything that was kept pending.
          await store.build();
          store.check();
          assert.equal(sum(store.db.snapshots), store.db.events.length);
          for (const { pending } of store.db.counts.values())
            assert.equal(pending, false);
        },
      ),
      { numRuns: 200 },
    );
    assert.ok(raced > 0 && kept > 0);
  });
});

const sum = (snapshots) =>
  snapshots.reduce((total, s) => total + s.headers.eCount, 0);
