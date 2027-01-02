import assert from "node:assert/strict";
import * as fc from "fast-check";
import { preconditionFailed } from "@blossm/errors";
import { COMMITTED, DUPLICATE } from "@blossm/event-outcome-consts";

import post from "../index.js";

// A model of what an event store gives `post`: transactions that stage their
// writes, a row lock on each reserved root held until the transaction ends,
// and one event per idempotency key. `step` is where another writer may run.
const model = (step = async () => {}) => {
  const counts = new Map();
  const events = [];
  const held = new Map();
  const transactions = [];
  const stored = (key) =>
    events.some(({ headers }) => headers.idempotency == key);
  const unique = (staged) => {
    if (staged.some(({ headers }) => stored(headers.idempotency)))
      throw preconditionFailed.message("Duplicates.");
  };

  const writer = (name) => {
    const handler = post({
      normalizeTransactionFn: (tx) => tx,
      publishPendingFn: async () => {},
      idempotencyConflictCheckFn: async (key) => {
        await step();
        return stored(key);
      },
      reserveRootCountsFn: async ({ root, amount, transaction }) => {
        await step();
        // Blocked, not scheduled: only the holder's end lets this go on.
        while (held.has(root)) await held.get(root).released;
        let release;
        const released = new Promise((resolve) => (release = resolve));
        held.set(root, { released });
        transaction.locks.push(() => {
          held.delete(root);
          release();
        });
        transaction.reserved.push(root);
        const value = (counts.get(root) ?? 0) + amount;
        transaction.counts.set(root, value);
        return { root, value };
      },
      saveEventsFn: async ({ events: saved, transaction }) => {
        await step();
        unique(saved);
        transaction.events.push(...saved);
      },
      createTransactionFn: async (fn) => {
        const transaction = {
          name,
          counts: new Map(),
          events: [],
          locks: [],
          reserved: [],
        };
        transactions.push(transaction);
        try {
          const result = await fn(transaction);
          await step();
          // A key another writer committed meanwhile fails this commit.
          unique(transaction.events);
          for (const [root, value] of transaction.counts)
            counts.set(root, value);
          events.push(
            ...transaction.events.map((event) => ({ ...event, writer: name })),
          );
          return result;
        } finally {
          for (const release of transaction.locks) release();
        }
      },
    });
    // What the post answered, or the error it threw.
    return async (eventData) => {
      let outcomes;
      try {
        await handler(
          { body: { eventData, returnOutcomes: true } },
          { send: (body) => ({ outcomes } = body) },
        );
        return { outcomes };
      } catch (error) {
        return { error };
      }
    };
  };

  return { counts, events, transactions, writer };
};

const event = (root, idempotency, number) => ({
  event: { headers: { root, idempotency, action: "a" }, payload: {} },
  ...(number != undefined && { number }),
});
const keys = (eventData) => eventData.map((e) => e.event.headers.idempotency);

// Every root's events are numbered from zero with no gap and no repeat, and
// its count is how many there are: nothing reserved was left half written.
const whole = ({ counts, events }) => {
  const numbers = {};
  for (const { headers } of events)
    (numbers[headers.root] ||= []).push(headers.number);
  for (const [root, value] of counts) {
    assert.deepEqual(
      (numbers[root] || []).sort((a, b) => a - b),
      Array.from({ length: value }, (_, i) => i),
      `root ${root}`,
    );
    delete numbers[root];
  }
  assert.deepEqual(numbers, {});
  assert.equal(
    new Set(keys(events.map((e) => ({ event: e })))).size,
    events.length,
  );
};

// Every writer started at once and run to the end in the scheduler's order.
const race = async (s, store, batches) => {
  const results = [];
  batches.forEach((batch, i) =>
    store
      .writer(i)(batch)
      .then((result) => (results[i] = result)),
  );
  await s.waitIdle();
  await new Promise(setImmediate);
  assert.equal(
    Object.keys(results).length,
    batches.length,
    `writers deadlocked:\n${s.report().map(String).join("\n")}`,
  );
  return results;
};

const roots = fc.constantFrom("a", "b", "c", "d");

describe("Event store post properties", () => {
  it("reserves root counts in strictly sorted order, so no interleaving of multi-root batches deadlocks", async () => {
    await fc.assert(
      fc.property(
        fc.scheduler(),
        fc.array(
          fc.array(fc.record({ root: roots, number: fc.option(fc.nat(3)) }), {
            minLength: 1,
            maxLength: 6,
          }),
          { minLength: 2, maxLength: 4 },
        ),
        async (s, shapes) => {
          const store = model(s.scheduleFunction(async () => {}));
          const batches = shapes.map((shape, b) =>
            shape.map(({ root, number }, i) =>
              event(root, `${b}-${i}`, number ?? undefined),
            ),
          );
          const results = await race(s, store, batches);

          for (const { reserved } of store.transactions)
            assert.deepEqual(reserved, [...new Set(reserved)].sort());
          whole(store);
          results.forEach(({ outcomes, error }, b) => {
            const mine = store.events.filter((e) => e.writer == b);
            if (error) {
              // A refused batch wrote none of its events.
              assert.equal(error.statusCode, 412);
              assert.equal(mine.length, 0);
              return;
            }
            // An accepted batch wrote all of them, each where it asked.
            assert.deepEqual(
              outcomes,
              batches[b].map(() => COMMITTED),
            );
            assert.deepEqual(
              keys(mine.map((e) => ({ event: e }))).sort(),
              keys(batches[b]).sort(),
            );
            for (const { event: sent, number } of batches[b])
              if (number != undefined)
                assert.equal(
                  mine.find(
                    (e) => e.headers.idempotency == sent.headers.idempotency,
                  ).headers.number,
                  number,
                );
          });
        },
      ),
      { numRuns: 300 },
    );
  });

  it("rejects any batch holding a wrong number with 412 and writes none of it", async () => {
    await fc.assert(
      fc.property(
        fc.array(roots, { maxLength: 6 }),
        fc.array(
          fc.record({
            root: roots,
            // Off the number the event would be given, or no number asked.
            delta: fc.option(fc.integer({ min: -2, max: 2 })),
          }),
          { minLength: 1, maxLength: 6 },
        ),
        async (before, shape) => {
          const store = model();
          const write = store.writer("w");
          if (before.length)
            await write(before.map((root, i) => event(root, `before-${i}`)));
          const next = Object.fromEntries(store.counts);
          const batch = shape.map(({ root, delta }, i) => {
            const given = (next[root] ??= 0);
            next[root]++;
            return event(
              root,
              `k-${i}`,
              delta == null ? undefined : given + delta,
            );
          });
          const counts = new Map(store.counts);
          const events = [...store.events];

          const { outcomes, error } = await write(batch);

          if (shape.some(({ delta }) => delta)) {
            assert.equal(error?.statusCode, 412);
            assert.deepEqual(store.counts, counts);
            assert.deepEqual(store.events, events);
          } else {
            assert.deepEqual(
              outcomes,
              batch.map(() => COMMITTED),
            );
            assert.deepEqual(store.counts, new Map(Object.entries(next)));
            assert.equal(store.events.length, events.length + batch.length);
          }
          whole(store);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("answers DUPLICATE to a writer that lost a race only when every one of its events is stored", async () => {
    let recovered = 0;
    let stood = 0;
    await fc.assert(
      fc.property(
        fc.scheduler(),
        fc.array(roots, { minLength: 1, maxLength: 4 }).chain((base) =>
          fc.tuple(
            fc.constant(base),
            // Each writer sends some of one batch, and may add events of its own.
            fc.array(
              fc.record({
                shared: fc.shuffledSubarray(
                  base.map((_, i) => i),
                  { minLength: 1 },
                ),
                own: fc.array(roots, { maxLength: 2 }),
              }),
              { minLength: 2, maxLength: 3 },
            ),
          ),
        ),
        async (s, [base, writers]) => {
          const store = model(s.scheduleFunction(async () => {}));
          // The shared events name the numbers they are first given, so of
          // two writers of one of them only the first to commit is accepted.
          const seen = {};
          const shared = base.map((root, i) =>
            event(root, `shared-${i}`, (seen[root] = (seen[root] ?? -1) + 1)),
          );
          const batches = writers.map(({ shared: picked, own }, w) => [
            ...picked.map((i) => shared[i]),
            ...own.map((root, i) => event(root, `own-${w}-${i}`)),
          ]);
          const results = await race(s, store, batches);

          whole(store);
          const writerOf = Object.fromEntries(
            store.events.map((e) => [e.headers.idempotency, e.writer]),
          );
          results.forEach(({ outcomes, error }, w) => {
            const attempted = store.transactions.some((t) => t.name == w);
            if (error) {
              assert.equal(error.statusCode, 412);
              assert.equal(Object.values(writerOf).includes(w), false);
              if (keys(batches[w]).some((key) => key in writerOf)) stood++;
              return;
            }
            // Answered: nothing of the batch was dropped, and each outcome
            // says who stored the event.
            keys(batches[w]).forEach((key, i) => {
              assert.ok(key in writerOf, `${key} answered but not stored`);
              assert.equal(
                outcomes[i],
                writerOf[key] == w ? COMMITTED : DUPLICATE,
              );
            });
            if (attempted && outcomes.every((o) => o == DUPLICATE)) recovered++;
          });
        },
      ),
      { numRuns: 500 },
    );
    // Both ends of the race were met: a loser answered as a duplicate, and a
    // loser refused while only part of its batch was stored.
    assert.ok(recovered > 0, "no lost race was answered as a duplicate");
    assert.ok(stood > 0, "no lost race with a partly stored batch was met");
  });
});
