import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { query as sql } from "@blossm/postgres-database";

import {
  connect,
  store as createStore,
  find,
  write as marked,
} from "../../index.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvu_${randomUUID().slice(0, 8)}`;
const schema = {
  email: String,
  handle: String,
  team: String,
  seat: Number,
  status: String,
  code: String,
  tags: [String],
};

// Every mutation has a mark. These tests are of the rest of a mutation, so
// each is sent as the first reading of a root of its own, which a row always
// takes: test/integration/marks.js is of the marks.
const mark = () => ({ key: randomUUID(), number: 0, generation: 0 });
const write = (args) => marked({ ...args, mark: mark() });

describe("PostgreSQL view store unique indexes, on PostgreSQL", () => {
  let database;
  let spaces = 0;
  const make = (indexes, namespace = `${run}_${++spaces}`) =>
    createStore({ database, namespace, schema, indexes });
  const put = (store, id, data) =>
    write({
      store,
      query: { "headers.id": id },
      data: {
        "headers.id": id,
        ...data,
        $setOnInsert: { "headers.created": "2026-12-06T00:00:00.000Z" },
      },
    });
  const taken = (promise) =>
    assert.rejects(promise, (error) => error.statusCode == 409);
  const kept = async (store) =>
    (await find({ store, query: {}, sort: { "headers.id": 1 } })).map(
      (doc) => doc.headers.id,
    );

  before(() => {
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 4,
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

  it("lets one row have a value, on a new row and on a changed one", async () => {
    const views = await make([[{ "body.email": 1 }, { unique: true }]]);
    await put(views, "a", { "body.email": "a@x.org" });
    await put(views, "b", { "body.email": "b@x.org" });
    await taken(put(views, "c", { "body.email": "a@x.org" }));
    await taken(put(views, "b", { "body.email": "a@x.org" }));
    // Nothing of a refused write is kept, and a row may keep its own value.
    assert.deepEqual(await kept(views), ["a", "b"]);
    await put(views, "a", { "body.email": "a@x.org", "body.team": "t" });
    // Text is told apart by case.
    await put(views, "c", { "body.email": "A@x.org" });
  });

  it("takes nothing at the path for a null there, unless the index is sparse", async () => {
    const views = await make([[{ "body.email": 1 }, { unique: true }]]);
    await put(views, "a", { "body.team": "t" });
    await taken(put(views, "b", { "body.team": "t" }));
    await taken(put(views, "b", { "body.email": null }));

    const sparse = await make([
      [{ "body.email": 1 }, { unique: true, sparse: true }],
    ]);
    await put(sparse, "a", { "body.team": "t" });
    await put(sparse, "b", { "body.team": "t" });
    // A null that is there is a value.
    await put(sparse, "c", { "body.email": null });
    await taken(put(sparse, "d", { "body.email": null }));
    await put(sparse, "e", { "body.email": "e@x.org" });
    await taken(put(sparse, "f", { "body.email": "e@x.org" }));
  });

  it("takes several fields together", async () => {
    const views = await make([
      [{ "body.team": 1, "body.seat": -1 }, { unique: true }],
    ]);
    await put(views, "a", { "body.team": "t", "body.seat": 1 });
    await put(views, "b", { "body.team": "t", "body.seat": 2 });
    await put(views, "c", { "body.team": "u", "body.seat": 1 });
    await taken(put(views, "d", { "body.team": "t", "body.seat": 1 }));
    // A number is the number, however it is written.
    await assert.rejects(
      sql({
        database,
        text: `INSERT INTO ${views.table} (id, doc) VALUES ('z', '{"headers":{"id":"z"},"body":{"team":"t","seat":1.00}}')`,
      }),
      (error) => error.code == "23505",
    );
    await put(views, "d", { "body.team": "t" });
    await taken(put(views, "e", { "body.team": "t" }));
  });

  it("holds only for the rows a partialFilterExpression finds", async () => {
    const views = await make([
      [
        { "body.handle": 1 },
        {
          unique: true,
          partialFilterExpression: {
            "body.status": "open",
            "body.seat": { $gte: 1 },
            "body.code": { $in: ["it's", "$1", "headers.id", "$body$"] },
          },
        },
      ],
    ]);
    const open = { "body.status": "open", "body.seat": 2, "body.code": "it's" };
    await put(views, "a", { "body.handle": "h", ...open });
    // Outside the condition, any number of rows.
    await put(views, "b", { "body.handle": "h", ...open, "body.seat": 0 });
    await put(views, "c", { "body.handle": "h", "body.status": "closed" });
    await put(views, "d", { "body.handle": "h", ...open, "body.code": "x" });
    await taken(put(views, "e", { "body.handle": "h", ...open }));
    await taken(
      put(views, "e", { "body.handle": "h", ...open, "body.code": "$1" }),
    );
    // A row brought inside the condition meets it.
    await taken(put(views, "c", { "body.status": "open", ...open }));
    await put(views, "e", { "body.handle": "i", ...open });
  });

  it("drops what an initializer ahead of it made and it does not declare", async () => {
    const namespace = `${run}_race`;
    const views = await make([], namespace);
    const ahead = await database.connect();
    let behind;
    try {
      await ahead.query("BEGIN");
      await ahead.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [`blossm-view-store:${namespace}`],
      );
      await ahead.query(
        `CREATE UNIQUE INDEX views_unique_ahead ON ${views.table} ((doc #> '{body,email}'))`,
      );
      // Waits for the lock, having begun before the index is committed.
      behind = make([], namespace);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await ahead.query("COMMIT");
    } finally {
      ahead.release();
    }
    await behind;
    const { rows } = await sql({
      database,
      text: "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname ~ '^views_unique_'",
      values: [namespace],
    });
    assert.deepEqual(rows, []);
  });

  it("keeps its indexes and conditions to what is declared", async () => {
    const namespace = `${run}_made`;
    const made = async () => ({
      indexes: (
        await sql({
          database,
          text: "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname ~ '^views_unique_' ORDER BY 1",
          values: [namespace],
        })
      ).rows.map(({ indexname }) => indexname),
      functions: (
        await sql({
          database,
          text: "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 AND p.proname ~ '^views_partial_' ORDER BY 1",
          values: [namespace],
        })
      ).rows.map(({ proname }) => proname),
    });
    const partial = [
      { "body.handle": 1 },
      { unique: true, partialFilterExpression: { "body.status": "open" } },
    ];
    const declared = [[{ "body.email": 1 }, { unique: true }], partial];
    const views = await make(declared, namespace);
    const first = await made();
    assert.deepEqual([first.indexes.length, first.functions.length], [2, 1]);
    await make(declared, namespace);
    assert.deepEqual(await made(), first);
    // Declared anew: the old ones go, and what they held rows to with them.
    await put(views, "a", { "body.email": "a@x.org" });
    await taken(put(views, "b", { "body.email": "a@x.org" }));
    const again = await make([partial], namespace);
    const second = await made();
    assert.deepEqual(second.functions, first.functions);
    assert.equal(second.indexes.length, 1);
    assert.ok(first.indexes.includes(second.indexes[0]));
    await put(again, "b", { "body.email": "a@x.org" });
    await make([], namespace);
    assert.deepEqual(await made(), { indexes: [], functions: [] });
    // Over rows that already break it, an index is not made.
    await assert.rejects(
      make([[{ "body.email": 1 }, { unique: true }]], namespace),
      (error) => error.code == "23505",
    );
    assert.deepEqual(await made(), { indexes: [], functions: [] });
  });
});
