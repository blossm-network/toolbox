import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { query as sql } from "@blossm/postgres-database";

import deps from "../../deps.js";
import server from "../../index.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// The schema this suite creates has this marker, and only it drops.
const namespace = `bvv_${randomUUID().slice(0, 8)}`;

describe("PostgreSQL view store server, on PostgreSQL", () => {
  const viewStore = deps.viewStore;
  const connect = deps.db.connect;
  let database;
  after(async () => {
    deps.viewStore = viewStore;
    deps.db.connect = connect;
    await sql({
      database,
      text: `DROP SCHEMA IF EXISTS "${namespace}" CASCADE`,
    });
    await database.end();
  });

  it("serves a view's rows through the functions every view store is given", async () => {
    let given;
    deps.viewStore = (fns) => (given = fns);
    deps.db.connect = (connection) => (database = connect(connection));
    const groupsLookupFn = () => {};
    await server({
      schema: { name: String, email: String, count: Number },
      // As a view declares them: fields of the body, by their own names.
      indexes: [[{ name: "text" }], [{ email: 1 }, { unique: true }]],
      sorts: [{ count: -1 }],
      connection: { connectionString: process.env.TEST_POSTGRES_URL, max: 2 },
      namespace,
      groupsLookupFn,
      one: true,
    });
    // What the server is given for its routes is passed on as it is.
    assert.equal(given.groupsLookupFn, groupsLookupFn);
    assert.equal(given.one, true);
    assert.ok(!("schema" in given) && !("connection" in given));
    // A filter for groups and one for the declared index, and the sort.
    const { rows: kept } = await sql({
      database,
      text: `SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname ~ '^views_index_'`,
      values: [namespace],
    });
    assert.equal(
      kept.filter((row) => /USING gin/.test(row.indexdef)).length,
      2,
    );
    assert.equal(kept.length, 3);

    const put = (id, body) =>
      given.writeFn({
        query: { "headers.id": id },
        data: {
          "headers.id": id,
          ...Object.fromEntries(
            Object.entries(body).map(([key, value]) => [`body.${key}`, value]),
          ),
          $setOnInsert: { "headers.created": "2026-12-06T00:00:00.000Z" },
        },
        mark: { key: randomUUID(), number: 0, generation: 0 },
      });
    await put("a", { name: "Running shoes", email: "a@x.org", count: 1 });
    await put("b", { name: "Walking boots", email: "b@x.org", count: 2 });
    await assert.rejects(
      put("c", { name: "Cap", email: "a@x.org", count: 3 }),
      (error) => error.statusCode == 409,
    );

    const ids = (rows) => rows.map((row) => row.headers.id);
    assert.deepEqual(
      ids(await given.findFn({ query: {}, sort: { "body.count": -1 } })),
      ["b", "a"],
    );
    assert.deepEqual(ids(await given.findFn({ query: {}, text: "run" })), [
      "a",
    ]);
    assert.deepEqual(ids(await given.findFn({ query: {}, text: "alk" })), [
      "b",
    ]);
    assert.equal(await given.countFn({ query: {}, text: "boots" }), 1);
    assert.equal(await given.countFn({ query: {} }), 2);
    // Single-connection REPEATABLE READ findAndCount, including skip >= count.
    const [pagedDocs, pagedTotal] = await given.findAndCountFn({
      query: {},
      sort: { "body.count": -1 },
      limit: 1,
      skip: 0,
    });
    assert.deepEqual(ids(pagedDocs), ["b"]);
    assert.equal(pagedTotal, 2);
    const [emptyPage, totalPastEnd] = await given.findAndCountFn({
      query: {},
      sort: { "body.count": -1 },
      limit: 10,
      skip: 5,
    });
    assert.deepEqual(emptyPage, []);
    assert.equal(totalPastEnd, 2);
    const streamed = [];
    await given.streamFn({
      query: {},
      sort: { "body.count": 1 },
      fn: (row) => streamed.push(row.headers.id),
    });
    assert.deepEqual(streamed, ["a", "b"]);
    assert.deepEqual(
      await given.removeFn(
        { "headers.id": "a" },
        { mark: { key: randomUUID(), number: 0, generation: 0 } },
      ),
      { deletedCount: 1 },
    );
    // A replay's generation, from the sequence the store made.
    assert.equal(await given.generationFn(), 1);
    assert.equal(await given.generationFn(), 2);
    assert.equal(await given.countFn({ query: {} }), 1);
  });
});
