import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { query as sql, createTransaction } from "@blossm/postgres-database";

import {
  connect,
  store as createStore,
  find,
  write as marked,
  remove as removing,
} from "../../index.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvw_${randomUUID().slice(0, 8)}`;
const schema = {
  name: { type: String, required: true },
  status: { type: String, enum: ["open", "closed"] },
  count: { type: Number, default: 7 },
  when: Date,
  tags: [String],
  scores: [Number],
  items: [{ id: String, n: Number, labels: [String] }],
  nested: { a: String, b: Number },
};
const context = { root: "r", domain: "d", service: "s", network: "n" };
const refused = (promise, pattern = /./) =>
  assert.rejects(
    promise,
    (error) => error.statusCode == 400 && pattern.test(error.message),
  );

// Every mutation has a mark. These tests are of the rest of a mutation, so
// each is sent as the first reading of a root of its own, which a row always
// takes: test/integration/marks.js is of the marks.
const mark = () => ({ key: randomUUID(), number: 0, generation: 0 });
const write = (args) => marked({ ...args, mark: mark() });
const remove = (args) => removing({ ...args, mark: mark() });

describe("PostgreSQL view store writes, on PostgreSQL", () => {
  let database, views;
  // What the shared mutations hand a store: fields as paths, the id twice,
  // and the date a new row is created.
  let now = "2026-12-06T00:00:00.000Z";
  const put = (id, data, { query, arrayFilters } = {}) =>
    write({
      store: views,
      query: { "headers.id": id, ...query },
      data: {
        "headers.id": id,
        ...data,
        $setOnInsert: { "headers.created": now, ...data.$setOnInsert },
      },
      ...(arrayFilters && { arrayFilters }),
    });
  const read = async (id) =>
    (await find({ store: views, query: { "headers.id": id } }))[0];
  const id = () => randomUUID();

  before(async () => {
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 8,
    });
    views = await createStore({ database, namespace: `${run}_a`, schema });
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

  it("makes a row with the schema's defaults, and returns it as kept", async () => {
    const row = id();
    const made = await put(row, {
      "headers.context": context,
      "headers.modified": "2026-01-02T03:04:05.006Z",
      "body.name": "ada",
      "body.when": "2026-01-01",
      "body.unknown": "dropped",
      "trace.some-service.some-domain": ["tx1"],
    });
    assert.deepEqual(made.body, {
      name: "ada",
      when: "2026-01-01T00:00:00.000Z",
      // Defaults a new row takes.
      count: 7,
      tags: [],
      scores: [],
      items: [],
    });
    assert.equal(made.headers.id, row);
    assert.deepEqual(made.headers.context, context);
    assert.equal(made.headers.modified, "2026-01-02T03:04:05.006Z");
    assert.equal(made.headers.created, "2026-12-06T00:00:00.000Z");
    // Kept from the write that made the row.
    now = "2027-01-01T00:00:00.000Z";
    const changed = await put(row, { "body.name": "ada" });
    assert.equal(changed.headers.created, "2026-12-06T00:00:00.000Z");
    assert.deepEqual(changed, made);
    assert.deepEqual(made.trace, {
      "some-service": { "some-domain": ["tx1"] },
    });
    assert.deepEqual(await read(row), made);
  });

  it("changes a row without touching what the update leaves alone, defaults included", async () => {
    const row = id();
    await put(row, { "body.name": "ada", "body.count": 1 });
    await sql({
      database,
      text: `UPDATE ${views.table} SET doc = doc #- '{body,tags}' WHERE id = $1`,
      values: [row],
    });
    const next = await put(row, { "body.status": "open" });
    assert.deepEqual(next.body, {
      name: "ada",
      count: 1,
      scores: [],
      items: [],
      status: "open",
    });
  });

  it("applies every update operator", async () => {
    const row = id();
    await put(row, {
      "body.name": "ada",
      "body.count": 10,
      "body.tags": ["b", "a"],
      "body.scores": [3, 1, 2],
      "body.nested": { a: "x", b: 5 },
      "body.when": "2026-06-01T00:00:00.000Z",
    });
    const { body } = await put(row, {
      $inc: { "body.count": "5" },
      $mul: { "body.nested.b": 2 },
      $min: { "body.when": "2026-01-01T00:00:00.000Z" },
      $push: { "body.scores": { $each: [9, 0], $sort: -1, $slice: 4 } },
      $addToSet: { "body.tags": { $each: ["a", "c"] } },
      $unset: { "body.nested.a": "" },
      $set: { "body.status": "closed" },
    });
    assert.deepEqual(body, {
      name: "ada",
      count: 15,
      tags: ["b", "a", "c"],
      scores: [9, 3, 2, 1],
      nested: { b: 10 },
      when: "2026-01-01T00:00:00.000Z",
      items: [],
      status: "closed",
    });
    const after = await put(row, {
      $pull: { "body.scores": { $gte: 3 } },
      $pop: { "body.tags": -1 },
      $max: { "body.count": 100 },
      $rename: { "body.status": "body.name" },
      $currentDate: { "body.when": true },
    });
    assert.deepEqual(after.body.scores, [2, 1]);
    assert.deepEqual(after.body.tags, ["a", "c"]);
    assert.equal(after.body.count, 100);
    assert.equal(after.body.name, "closed");
    assert.equal("status" in after.body, false);
    assert.ok(Date.now() - Date.parse(after.body.when) < 60000);
    assert.deepEqual(await read(row), after);

    const last = await put(row, {
      $pullAll: { "body.tags": ["a"] },
      $push: { "body.scores": { $each: [7, 8], $position: 1 } },
      $bit: { "body.count": { and: 4 } },
      // Values of different kinds are ordered as MongoDB orders them.
      $min: { "body.nested.b": 3 },
    });
    assert.deepEqual(last.body.tags, ["c"]);
    assert.deepEqual(last.body.scores, [2, 7, 8, 1]);
    assert.equal(last.body.count, 100 & 4);
    assert.equal(last.body.nested.b, 3);
    // A place that cannot hold the change refuses it.
    await refused(put(row, { $push: { "body.count": 1 } }), /list/);
    await refused(put(row, { $set: { "body.count.n": 1 } }), /applied/);
    assert.deepEqual((await read(row)).body, last.body);
    // A list that is not there yet is sorted and cut as one that is.
    const fresh = id();
    const pushed = await put(fresh, {
      "body.name": "ada",
      $push: { "body.scores": { $each: [3, 1, 2], $sort: 1, $slice: 2 } },
    });
    assert.deepEqual(pushed.body.scores, [1, 2]);
  });

  it("reaches inside lists: by position, by the query's match, by filter, and all at once", async () => {
    const row = id();
    const items = [
      { id: "a", n: 1, labels: [] },
      { id: "b", n: 2, labels: [] },
      { id: "c", n: 3, labels: [] },
    ];
    await put(row, { "body.name": "ada", "body.items": items });
    const n = async () => (await read(row)).body.items.map((item) => item.n);

    await put(row, { "body.items.0.n": 10 });
    assert.deepEqual(await n(), [10, 2, 3]);

    // The positional operator, as the composed updates use it.
    await put(
      row,
      { "body.items.$.n": "20" },
      { query: { "body.items.id": "b" } },
    );
    assert.deepEqual(await n(), [10, 20, 3]);
    await put(
      row,
      {
        $inc: { "body.items.$.n": 1 },
        $push: { "body.items.$.labels": "seen" },
      },
      { query: { "body.items": { $elemMatch: { id: "c", n: { $gte: 3 } } } } },
    );
    assert.deepEqual(await n(), [10, 20, 4]);
    assert.deepEqual((await read(row)).body.items[2].labels, ["seen"]);

    await put(
      row,
      { $set: { "body.items.$[big].n": "0" } },
      { arrayFilters: [{ "big.n": { $gte: "10" } }] },
    );
    assert.deepEqual(await n(), [0, 0, 4]);

    await put(row, { $inc: { "body.items.$[].n": 1 } });
    assert.deepEqual(await n(), [1, 1, 5]);

    // A list of plain values.
    await put(row, { "body.scores": [1, 5, 9] });
    await put(
      row,
      { "body.scores.$": 50 },
      { query: { "body.scores": { $gt: 3 } } },
    );
    assert.deepEqual((await read(row)).body.scores, [1, 50, 9]);
  });

  it("makes no row for a guarded or positional write, and changes none the guard does not meet", async () => {
    assert.equal(
      await put(
        id(),
        { "body.name": "x" },
        { query: { "body.status": "open" } },
      ),
      null,
    );
    assert.equal(
      await put(
        id(),
        { "body.items.$.n": 1 },
        { query: { "body.items.id": "a" } },
      ),
      null,
    );
    assert.equal(
      await put(
        id(),
        { "body.name": "x" },
        { query: { $or: [{ "body.count": 1 }] } },
      ),
      null,
    );
    const { rows } = await sql({
      database,
      text: `SELECT count(*)::int AS n FROM ${views.table} WHERE doc #>> '{body,name}' = 'x'`,
    });
    assert.equal(rows[0].n, 0);

    const row = id();
    await put(row, { "body.name": "ada", "body.status": "open" });
    assert.equal(
      await put(
        row,
        { "body.name": "changed" },
        { query: { "body.status": "closed" } },
      ),
      null,
    );
    assert.equal((await read(row)).body.name, "ada");
    const met = await put(
      row,
      { "body.name": "changed" },
      { query: { "body.status": "open" } },
    );
    assert.equal(met.body.name, "changed");
  });

  it("refuses an update that does not fit the schema or cannot be applied, and writes nothing", async () => {
    const row = id();
    await put(row, {
      "body.name": "ada",
      "body.items": [
        { id: "a", n: 1 },
        { id: "b", n: 2 },
      ],
      "body.nested": { a: "text" },
    });
    const before = await read(row);
    await refused(put(row, { "body.count": "many" }), /schema/);
    await refused(put(row, { "body.status": "unknown" }), /schema/);
    await refused(put(row, { "body.name": null }), /schema/);
    await refused(
      put(row, { $inc: { "body.count": 1 }, $set: { "body.count": 2 } }),
      /one way/,
    );
    await refused(
      put(row, { $inc: { "body.count": 1e308 } }).then(() =>
        put(row, { $mul: { "body.count": 1e308 } }),
      ),
      /number/,
    );
    await put(row, { "body.count": 7 });
    // The executor would join text; MongoDB refuses, and so does this.
    await sql({
      database,
      text: `UPDATE ${views.table} SET doc = jsonb_set(doc, '{body,count}', '"seven"') WHERE id = $1`,
      values: [row],
    });
    await refused(put(row, { $inc: { "body.count": 1 } }), /number/);
    await sql({
      database,
      text: `UPDATE ${views.table} SET doc = $2 WHERE id = $1`,
      values: [row, JSON.stringify(before)],
    });
    // The query matched the row, but no one member of the list.
    await refused(
      put(
        row,
        { "body.items.$.n": 5 },
        { query: { "body.items.id": "a", "body.items.n": 2 } },
      ),
      /positional/,
    );
    await refused(
      put(
        row,
        { "body.items.$.labels.$": "x" },
        { query: { "body.items.id": "a" } },
      ),
      /once/,
    );
    await refused(put(row, { "body.name": "a\0b" }));
    await refused(
      write({ store: views, query: {}, data: { "body.name": "x" } }),
      /id/,
    );
    await refused(
      write({
        store: views,
        query: { "headers.id": row },
        data: { "headers.id": "another" },
      }),
      /id/,
    );
    assert.deepEqual(await read(row), before);
  });

  it("makes the row again when it is removed while a write waits for it", async () => {
    const row = id();
    await put(row, { "body.name": "ada", "body.count": 50 });
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let removed;
    const removing = createTransaction({
      database,
      // As the removal's own transaction is, which this one holds open.
      isolation: "READ COMMITTED",
      fn: async () => {
        await remove({ store: views, query: { "headers.id": row } });
        removed();
        await held;
      },
    });
    await new Promise((resolve) => (removed = resolve));
    // Waits for the removal, then finds no row and makes one.
    const writing = put(row, { "body.name": "bea", $inc: { "body.count": 1 } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await removing;
    const written = await writing;
    // A new row, counting from nothing: not 51, from the row removed.
    assert.equal(written.body.count, 1);
    assert.deepEqual(await read(row), written);
  });

  it("loses no update when many writers change one row at once, from its first write on", async () => {
    const row = id();
    const writers = 40;
    const results = await Promise.all(
      Array.from({ length: writers }, (_, i) =>
        put(row, {
          "body.name": "ada",
          $inc: { "body.nested.b": 1 },
          $push: { "body.scores": i },
        }),
      ),
    );
    const { body } = await read(row);
    assert.equal(body.nested.b, writers);
    assert.deepEqual(
      [...body.scores].sort((a, b) => a - b),
      Array.from({ length: writers }, (_, i) => i),
    );
    // Each writer was returned the row as its own write left it.
    assert.deepEqual(
      results.map((r) => r.body.nested.b).sort((a, b) => a - b),
      Array.from({ length: writers }, (_, i) => i + 1),
    );
    // The schema's default was taken once, by the write that made the row.
    assert.equal(body.count, 7);
  });

  it("lets one guarded write through when many race for the same change", async () => {
    const row = id();
    await put(row, { "body.name": "ada", "body.status": "open" });
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        put(
          row,
          { "body.status": "closed", "body.name": `winner-${i}` },
          { query: { "body.status": "open" } },
        ),
      ),
    );
    const winners = results.filter(Boolean);
    assert.equal(winners.length, 1);
    assert.equal((await read(row)).body.name, winners[0].body.name);
  });
});
