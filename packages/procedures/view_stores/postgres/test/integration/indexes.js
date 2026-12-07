import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { query as sql } from "@blossm/postgres-database";

import { connect, store as createStore, find, count } from "../../index.js";
import translate from "../../src/query.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvx_${randomUUID().slice(0, 8)}`;
const schema = {
  name: String,
  count: Number,
  tags: [String],
  anything: Object,
};
const filters = [
  { "headers.groups": 1 },
  { "body.name": 1 },
  { "body.tags": 1, "body.count": -1 },
  { "body.anything": 1 },
  { "body.anything.deep.v": 1 },
];
const sorts = [
  { "headers.context": 1, "body.count": -1 },
  { "body.name": 1, "body.count": 1 },
];
const context = (i) => ({ root: `c${i % 20}`, service: "s", network: "n" });
const group = (i) => ({ root: `g${i % 200}`, service: "s", network: "n" });
// Rows as the store writes them, and some it would not: a list where the
// schema has one value, a list on the way to a field, null, and nothing.
const document = (i) => ({
  headers: {
    id: `id-${String(i).padStart(5, "0")}`,
    context: context(i),
    groups: [group(i), group(i + 1)],
  },
  body: {
    ...(i % 11 && {
      name: i % 13 ? `n${i % 300}` : i % 2 ? null : [`n${i % 300}`, "x"],
    }),
    count: i % 50,
    tags: [`t${i % 100}`, "common"],
    anything:
      i % 4 == 0
        ? { a: 1, b: i % 3 }
        : i % 4 == 1
          ? { deep: [{ v: i % 150 }, { v: "other" }] }
          : i % 4 == 2
            ? [{ deep: { v: i % 150 } }]
            : `s${i % 150}`,
  },
});
const documents = Array.from({ length: 3000 }, (_, i) => document(i));

const queries = [
  { "body.name": "n7" },
  { "body.name": { $eq: "n7" } },
  { "body.name": { $in: ["n7", "n26"] } },
  { "body.name": null },
  { "body.name": { $in: ["n7", null] } },
  { "body.name": { $in: [] } },
  { "body.name": { $ne: "n7" } },
  { "body.name": { $nin: ["n7", "n8"] } },
  { "body.name": { $not: { $eq: "n7" } } },
  { $nor: [{ "body.name": "n7" }, { "body.count": 3 }] },
  { $or: [{ "body.name": "n7" }, { "body.count": 3 }] },
  { $and: [{ "body.tags": "t7" }, { "body.count": 7 }] },
  { "body.name": { $gt: "n7" } },
  { "body.name": { $exists: false } },
  { "body.tags": "t5" },
  { "body.tags": ["t5", "common"] },
  { "body.tags": ["common", "t5"] },
  { "body.tags": { $all: ["t5", "common"] } },
  { "body.tags": { $elemMatch: { $eq: "t5" } } },
  { "body.tags": "t5", "body.count": 5 },
  { "body.count": 1 },
  { "body.anything": { a: 1, b: 2 } },
  // Held within other rows' objects, and equal to none.
  { "body.anything": { a: 1 } },
  { "body.anything": "s3" },
  { "body.anything.deep.v": 5 },
  { "body.anything.deep.v": { $in: [5, "other"] } },
  { "headers.groups": { $elemMatch: { $in: [group(7)] } } },
  { "headers.groups": { $elemMatch: { $in: [group(7), group(190)] } } },
  { "headers.groups": { $elemMatch: { $in: [{ root: "g7" }] } } },
];

describe("PostgreSQL view store indexes, on PostgreSQL", () => {
  let database;
  let indexed;
  let bare;

  const named = async (namespace) =>
    (
      await sql({
        database,
        text: `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname ~ '^views_index_'`,
        values: [namespace],
      })
    ).rows.map((row) => row.indexname);
  const plan = async (store, { query = {}, sort, limit }) => {
    const { where, order, values } = translate(store);
    const text = `SELECT doc FROM ${store.table} WHERE ${where(query)} ORDER BY ${order(sort)}${limit ? ` LIMIT ${limit}` : ""}`;
    const { rows } = await sql({
      database,
      text: `EXPLAIN (FORMAT JSON) ${text}`,
      values,
    });
    return JSON.stringify(rows[0]["QUERY PLAN"]);
  };

  before(async function () {
    this.timeout(120000);
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 4,
    });
    indexed = await createStore({
      database,
      namespace: `${run}_a`,
      schema,
      filters,
      sorts,
    });
    bare = await createStore({ database, namespace: `${run}_b`, schema });
    for (const store of [indexed, bare]) {
      await sql({
        database,
        text: `INSERT INTO ${store.table} (id, doc)
               SELECT doc #>> '{headers,id}', doc FROM jsonb_array_elements($1::jsonb) AS rows(doc)`,
        values: [JSON.stringify(documents)],
      });
      // One row whose number is written another way.
      await sql({
        database,
        text: `INSERT INTO ${store.table} (id, doc) VALUES ('id-one', '{"headers":{"id":"id-one"},"body":{"count":1.0}}')`,
      });
      await sql({ database, text: `ANALYZE ${store.table}` });
    }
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

  it("makes one index for each filter and each sort", async () => {
    assert.equal(
      (await named(`${run}_a`)).length,
      filters.length + sorts.length,
    );
    assert.deepEqual(await named(`${run}_b`), []);
  });

  it("finds the same rows with its indexes as without", async () => {
    for (const query of queries) {
      const [with_, without] = await Promise.all(
        [indexed, bare].map((store) => find({ store, query, limit: 5000 })),
      );
      assert.deepEqual(
        with_.map((doc) => doc.headers.id),
        without.map((doc) => doc.headers.id),
        JSON.stringify(query),
      );
      assert.equal(
        await count({ store: indexed, query }),
        without.length,
        JSON.stringify(query),
      );
    }
    // The cases are of rows that are there to be lost.
    for (const [query, least] of [
      [{ "body.name": "n7" }, 5],
      [{ "body.name": null }, 100],
      [{ "body.tags": ["t5", "common"] }, 30],
      [{ "body.count": 1 }, 61],
      [{ "body.anything": { a: 1, b: 2 } }, 100],
      [{ "body.anything.deep.v": 5 }, 5],
      [{ "headers.groups": { $elemMatch: { $in: [group(7)] } } }, 30],
    ])
      assert.ok(
        (await count({ store: indexed, query })) >= least,
        JSON.stringify(query),
      );
    assert.equal(
      await count({ store: indexed, query: { "body.anything": { a: 1 } } }),
      0,
    );
  });

  it("answers what a row holds from the filter's index", async () => {
    for (const query of [
      { "body.name": "n7" },
      { "body.name": { $in: ["n7", "n26"] } },
      { "body.tags": "t5", "body.count": 5 },
      { "body.anything.deep.v": 5 },
      { "body.anything": { a: 1, b: 2 } },
      { "headers.groups": { $elemMatch: { $in: [group(7)] } } },
      { "headers.groups": { $elemMatch: { $in: [group(7), group(190)] } } },
      { $or: [{ "body.name": "n7" }, { "body.tags": "t9" }] },
    ]) {
      const shown = await plan(indexed, { query });
      assert.match(shown, /Bitmap Index Scan/, JSON.stringify(query));
      assert.match(shown, /views_index_/, JSON.stringify(query));
      assert.doesNotMatch(
        await plan(bare, { query }),
        /views_index_/,
        JSON.stringify(query),
      );
    }
  });

  it("leaves to the condition what an index can't say", async () => {
    for (const query of [
      { "body.name": null },
      { "body.name": { $in: ["n7", null] } },
      { "body.name": { $ne: "n7" } },
      { "body.name": { $nin: ["n7"] } },
      { "body.name": { $not: { $eq: "n7" } } },
      { $nor: [{ "body.name": "n7" }] },
      { "body.name": { $gt: "n7" } },
      // Inside a member, where the row's own fields are not.
      { "body.tags": { $elemMatch: { "body.name": "n7" } } },
    ])
      assert.doesNotMatch(
        translate(indexed).where(query),
        /@>/,
        JSON.stringify(query),
      );
    assert.match(translate(indexed).where({ "body.name": "n7" }), /@>/);
    // And nothing where no index is kept.
    assert.doesNotMatch(translate(bare).where({ "body.name": "n7" }), /@>/);
  });

  it("reads a declared sort in the order of its index, either way round", async () => {
    for (const [given, backward] of [
      [
        {
          query: { "headers.context": context(3) },
          sort: { "body.count": -1 },
        },
        false,
      ],
      [
        { query: { "headers.context": context(3) }, sort: { "body.count": 1 } },
        true,
      ],
      [{ sort: { "body.name": 1, "body.count": 1 } }, false],
      [{ sort: { "body.name": -1, "body.count": -1 } }, true],
    ]) {
      const shown = await plan(indexed, { ...given, limit: 10 });
      const said = JSON.stringify(given);
      assert.match(shown, /"Node Type":"Incremental Sort"/, said);
      assert.match(
        shown,
        /"Node Type":"Index Scan"[^{}]*"Index Name":"views_index_/,
        said,
      );
      assert.match(
        shown,
        new RegExp(`"Scan Direction":"${backward ? "Backward" : "Forward"}"`),
        said,
      );
      assert.doesNotMatch(
        await plan(bare, { ...given, limit: 10 }),
        /views_index_/,
      );
      // The same rows in the same order.
      const [with_, without] = await Promise.all(
        [indexed, bare].map((store) => find({ store, ...given, limit: 40 })),
      );
      assert.deepEqual(with_, without, said);
      assert.equal(with_.length, 40);
    }
  });

  it("refuses an index on a position, and a sort by a list", async () => {
    for (const given of [
      { filters: [{ "body.tags.0": 1 }] },
      { filters: [{}] },
      { filters: [{ "body.name": "text" }] },
      { sorts: [{ "body.tags": 1 }] },
      { sorts: [{ "body.name": 2 }] },
    ])
      await assert.rejects(
        createStore({ database, namespace: `${run}_c`, schema, ...given }),
        TypeError,
        JSON.stringify(given),
      );
  });

  it("drops the indexes a view no longer declares", async () => {
    await createStore({
      database,
      namespace: `${run}_a`,
      schema,
      filters: filters.slice(0, 1),
    });
    assert.equal((await named(`${run}_a`)).length, 1);
  });
});
