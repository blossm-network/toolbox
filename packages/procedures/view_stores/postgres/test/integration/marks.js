import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { query as sql } from "@blossm/postgres-database";

import {
  connect,
  store as createStore,
  find,
  count,
  stream,
  write,
  remove,
  generation,
} from "../../index.js";
import marks from "../../../test/marks.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvm_${randomUUID().slice(0, 8)}`;

describe("PostgreSQL view store marked mutations, on PostgreSQL", () => {
  let database, views;

  before(async () => {
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 8,
    });
    views = await createStore({
      database,
      namespace: `${run}_a`,
      schema: { title: String, value: Number },
      indexes: [
        [{ "body.title": "text" }],
        [{ "body.title": 1 }, { unique: true, sparse: true }],
      ],
    });
  });
  after(async () => {
    const { rows } = await sql({
      database,
      text: "SELECT nspname FROM pg_namespace WHERE nspname LIKE $1",
      values: [`${run}%`],
    });
    for (const { nspname } of rows)
      await sql({ database, text: `DROP SCHEMA "${nspname}" CASCADE` });
    await database.end();
  });

  // As the server hands them to the shared routes.
  marks({
    rounds: 200,
    store: () => ({
      writeFn: ({ query, data, arrayFilters, mark }) =>
        write({ store: views, query, data, arrayFilters, mark }),
      removeFn: (query, { mark }) => remove({ store: views, query, mark }),
      generationFn: () => generation({ store: views }),
      // A row gone and what was kept of it still there.
      lose: (id) =>
        sql({
          database,
          text: `DELETE FROM ${views.table} WHERE id = $1`,
          values: [id],
        }),
      findFn: ({ query, text }) => find({ store: views, query, text }),
      countFn: ({ query, text }) => count({ store: views, query, text }),
      streamFn: ({ query, fn }) => stream({ store: views, query, fn }),
    }),
  });

  it("keeps what a row took in a table of its own, and keeps it when the row goes", async () => {
    const id = randomUUID();
    const mark = { key: "some-key", number: 3, generation: 2 };
    await write({
      store: views,
      query: { "headers.id": id },
      data: { "headers.id": id, "body.title": "kept" },
      mark,
    });
    const kept = async () =>
      Object.fromEntries(
        (
          await sql({
            database,
            text: `SELECT root_key, number, generation FROM ${views.marks} WHERE view_id = $1`,
            values: [id],
          })
        ).rows.map((r) => [r.root_key, [Number(r.number), Number(r.generation)]]),
      );
    assert.deepEqual(await kept(), { "some-key": [3, 2] });
    // The row itself says nothing of it.
    const [row] = await find({ store: views, query: { "headers.id": id } });
    assert.equal(JSON.stringify(row).includes("some-key"), false);
    await remove({
      store: views,
      query: { "headers.id": id },
      mark: { key: "other-key", number: 0, generation: 0 },
    });
    assert.deepEqual(
      await find({ store: views, query: { "headers.id": id } }),
      [],
    );
    assert.deepEqual(await kept(), { "some-key": [3, 2], "other-key": [0, 0] });
  });

  it("makes its table of marks and its count of replays again without losing what they kept", async () => {
    const before = await generation({ store: views });
    const id = randomUUID();
    await write({
      store: views,
      query: { "headers.id": id },
      data: { "headers.id": id, "body.title": "kept" },
      mark: { key: "k", number: 8, generation: 0 },
    });
    const again = await createStore({
      database,
      namespace: `${run}_a`,
      schema: { title: String, value: Number },
      indexes: [
        [{ "body.title": "text" }],
        [{ "body.title": 1 }, { unique: true, sparse: true }],
      ],
    });
    assert.equal(
      await write({
        store: again,
        query: { "headers.id": id },
        data: { "headers.id": id, "body.title": "older" },
        mark: { key: "k", number: 7, generation: 99 },
      }),
      null,
    );
    assert.ok((await generation({ store: again })) > before);
  });

  it("counts replays for each namespace by itself", async () => {
    const other = await createStore({
      database,
      namespace: `${run}_b`,
      schema: { title: String },
    });
    await generation({ store: views });
    assert.equal(await generation({ store: other }), 1);
    assert.equal(await generation({ store: other }), 2);
  });

  it("upgrades a legacy JSONB view_marks table in place without losing watermarks", async () => {
    const legacyNs = `${run}_legacy`;
    await sql({ database, text: `CREATE SCHEMA "${legacyNs}"` });
    await sql({
      database,
      text: `CREATE TABLE "${legacyNs}"."view_marks" (
        id text PRIMARY KEY,
        marks jsonb NOT NULL
      )`,
    });
    await sql({
      database,
      text: `INSERT INTO "${legacyNs}"."view_marks" (id, marks) VALUES ($1, $2::jsonb)`,
      values: ["row-1", JSON.stringify({ "root-a": [5, 0], "root-b": [2, 1] })],
    });
    const upgraded = await createStore({
      database,
      namespace: legacyNs,
      schema: { title: String },
    });
    // Watermarks migrated into normalized rows.
    const { rows } = await sql({
      database,
      text: `SELECT view_id, root_key, number::integer, generation::integer
        FROM ${upgraded.marks} ORDER BY view_id, root_key`,
    });
    assert.deepEqual(rows, [
      { view_id: "row-1", root_key: "root-a", number: 5, generation: 0 },
      { view_id: "row-1", root_key: "root-b", number: 2, generation: 1 },
    ]);
    // Older write is rejected by the migrated watermark; newer write succeeds.
    assert.equal(
      await write({
        store: upgraded,
        query: { "headers.id": "row-1" },
        data: { "headers.id": "row-1", "body.title": "stale" },
        mark: { key: "root-a", number: 4, generation: 0 },
      }),
      null,
    );
    const fresh = await write({
      store: upgraded,
      query: { "headers.id": "row-1" },
      data: { "headers.id": "row-1", "body.title": "fresh" },
      mark: { key: "root-a", number: 6, generation: 0 },
    });
    assert.equal(fresh.body.title, "fresh");
  });
});
