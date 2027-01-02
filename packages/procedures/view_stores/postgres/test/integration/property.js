import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as fc from "fast-check";
import { query as sql } from "@blossm/postgres-database";

import {
  connect,
  store as createStore,
  write,
  remove,
  pruneTombstones,
} from "../../index.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvp_${randomUUID().slice(0, 8)}`;

const context = (root) => ({
  root,
  domain: "some-domain",
  service: "some-service",
  network: "some.network",
});
const HOUR = 60 * 60 * 1000;

// A mark is greater by its number first, and then by its generation.
const greater = (stored, sent) =>
  !stored ||
  sent.number > stored.number ||
  (sent.number == stored.number && sent.generation > stored.generation);

const mark = {
  root: fc.constantFrom("a", "b", "c"),
  number: fc.nat(3),
  generation: fc.nat(2),
};
const row = fc.constantFrom(0, 1);
const value = fc.nat(2);

describe("PostgreSQL view store mark properties, on PostgreSQL", () => {
  let database, views;

  before(async () => {
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 8,
    });
    views = await createStore({
      database,
      namespace: run,
      schema: { value: Number },
    });
  });
  after(async () => {
    await sql({ database, text: `DROP SCHEMA IF EXISTS "${run}" CASCADE` });
    await database.end();
  });

  // What the store keeps of these rows: each one's value where it is there,
  // and the marks taken for it, `[number, generation]` by root.
  const kept = async (ids) => {
    const rows = await sql({
      database,
      text: `SELECT id, doc FROM ${views.table} WHERE id = ANY($1)`,
      values: [ids],
    });
    const marks = await sql({
      database,
      text: `SELECT view_id, root_key, number::integer, generation::integer
        FROM ${views.marks} WHERE view_id = ANY($1)`,
      values: [ids],
    });
    return {
      rows: Object.fromEntries(rows.rows.map((r) => [r.id, r.doc.body.value])),
      marks: Object.fromEntries(
        marks.rows.map((m) => [
          `${m.view_id}:${m.root_key}`,
          [m.number, m.generation],
        ]),
      ),
    };
  };
  const put = (id, { root, number, generation, value }, condition) =>
    write({
      store: views,
      query: { "headers.id": id, ...condition },
      data: {
        "headers.id": id,
        "headers.context": context("ours"),
        "body.value": value,
      },
      mark: { key: root, number, generation },
    });
  const del = (id, { root, number, generation }, condition) =>
    remove({
      store: views,
      query: { "headers.id": id, ...condition },
      mark: { key: root, number, generation },
    });

  it("keeps the greatest (number, generation) of every root's marks, whatever order and however many at once they come in", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.record({ removes: fc.boolean(), row, value, ...mark }), {
          minLength: 1,
          maxLength: 24,
        }),
        async (mutations) => {
          const ids = [randomUUID(), randomUUID()];
          await Promise.all(
            mutations.map((m) => (m.removes ? del : put)(ids[m.row], m)),
          );
          const greatest = {};
          for (const m of mutations) {
            const key = `${ids[m.row]}:${m.root}`;
            if (greater(greatest[key], m)) greatest[key] = m;
          }
          assert.deepEqual(
            (await kept(ids)).marks,
            Object.fromEntries(
              Object.entries(greatest).map(([key, m]) => [
                key,
                [m.number, m.generation],
              ]),
            ),
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it("takes a mutation only by a greater mark, keeps no mark for one that changed nothing, and prunes only old marks of rows that are gone", async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            {
              weight: 4,
              arbitrary: fc.record({
                does: fc.constant("write"),
                row,
                value,
                ...mark,
              }),
            },
            // A write or a removal of the row only where it has this value.
            {
              weight: 2,
              arbitrary: fc.record({
                does: fc.constant("writeWhere"),
                row,
                value,
                where: value,
                ...mark,
              }),
            },
            {
              weight: 2,
              arbitrary: fc.record({
                does: fc.constant("removeWhere"),
                row,
                where: value,
                ...mark,
              }),
            },
            {
              weight: 3,
              arbitrary: fc.record({
                does: fc.constant("remove"),
                row,
                ...mark,
              }),
            },
            // A removal by the context the row has, or by another.
            {
              weight: 2,
              arbitrary: fc.record({
                does: fc.constant("removeIn"),
                row,
                ours: fc.boolean(),
                ...mark,
              }),
            },
            // The row's marks made two hours old.
            {
              weight: 1,
              arbitrary: fc.record({ does: fc.constant("age"), row }),
            },
            // Orphaned marks older than an hour pruned.
            { weight: 1, arbitrary: fc.record({ does: fc.constant("prune") }) },
          ),
          { minLength: 1, maxLength: 20 },
        ),
        async (commands) => {
          const ids = [randomUUID(), randomUUID()];
          const rows = {};
          const marks = {};
          const old = new Set();
          for (const command of commands) {
            const { does, root, number, generation } = command;
            const id = ids[command.row];
            const key = `${id}:${root}`;
            const stale =
              root &&
              marks[key] &&
              !greater(
                { number: marks[key][0], generation: marks[key][1] },
                command,
              );
            const there = id in rows;
            // The mark is taken, and no older than an hour again.
            const take = () => {
              marks[key] = [number, generation];
              old.delete(key);
            };
            const step = JSON.stringify(command);

            if (does == "write" || does == "writeWhere") {
              const met = does == "write" || rows[id] === command.where;
              const written = await put(
                id,
                command,
                does == "writeWhere" && { "body.value": command.where },
              );
              if (stale || !met) assert.equal(written, null, step);
              else {
                assert.equal(written.body.value, command.value, step);
                take();
                rows[id] = command.value;
              }
            } else if (does == "age") {
              await sql({
                database,
                text: `UPDATE ${views.marks} SET updated_at = NOW() - INTERVAL '2 hours' WHERE view_id = $1`,
                values: [id],
              });
              for (const name of Object.keys(marks))
                if (name.startsWith(id)) old.add(name);
            } else if (does == "prune") {
              await pruneTombstones({ store: views, retentionMs: HOUR });
              for (const name of old)
                if (!(name.split(":")[0] in rows)) {
                  delete marks[name];
                  old.delete(name);
                }
            } else {
              const met =
                does == "remove" ||
                (does == "removeWhere"
                  ? rows[id] === command.where
                  : command.ours);
              const { deletedCount } = await del(
                id,
                command,
                does == "removeWhere"
                  ? { "body.value": command.where }
                  : does == "removeIn" && {
                      "headers.context": context(
                        command.ours ? "ours" : "theirs",
                      ),
                    },
              );
              const removed = !stale && there && met;
              assert.equal(deletedCount, removed ? 1 : 0, step);
              if (removed) delete rows[id];
              // A removal of no row keeps its mark as a tombstone unless it
              // was conditional, or the row is there in another context.
              if (removed || (!stale && !there && does != "removeWhere"))
                take();
            }
            assert.deepEqual(await kept(ids), { rows, marks }, step);
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});
