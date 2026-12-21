import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Query } from "mingo";
import { query as sql } from "@blossm/postgres-database";
import { query as grammar } from "@blossm/view-query";

import {
  connect,
  store as createStore,
  find,
  count,
  stream,
  remove as removing,
} from "../../index.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvt_${randomUUID().slice(0, 8)}`;
const schema = {
  name: String,
  count: Number,
  active: Boolean,
  when: Date,
  tags: [String],
  scores: [Number],
  items: [{ id: String, n: Number, labels: [String] }],
  nested: { a: String, b: Number },
  anything: Object,
};
const context = { root: "r", domain: "d", service: "s", network: "n" };

// A small repeatable generator, so a failure can be run again.
let seed = 20261206;
const random = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const maybe = (value, chance = 0.75) =>
  random() < chance ? value() : undefined;
const some = (make, most = 3) =>
  Array.from({ length: Math.floor(random() * (most + 1)) }, make);

const names = ["ada", "Bob", "carol", "dave\nline", "é", "", "a.b", "10", "9"];
const numbers = [-3, 0, 1, 1.5, 2, 9, 10, 100];
const dates = [
  "2026-01-01T00:00:00.000Z",
  "2026-06-15T12:30:00.000Z",
  "2027-01-01T00:00:00.000Z",
];
const strip = (value) => JSON.parse(JSON.stringify(value));
const document = (i) =>
  strip({
    headers: {
      id: `id-${String(i).padStart(4, "0")}`,
      context: i % 2 ? context : { ...context, root: "other" },
      groups: some(() => ({
        root: pick(["g1", "g2", "g3"]),
        service: "s",
        network: "n",
      })),
    },
    body: {
      name: maybe(() => pick([...names, null])),
      count: maybe(() => pick([...numbers, null])),
      active: maybe(() => pick([true, false])),
      when: maybe(() => pick(dates)),
      tags: maybe(() => some(() => pick(names))),
      scores: maybe(() => some(() => pick(numbers))),
      items: maybe(() =>
        some(() => ({
          id: pick(names),
          n: maybe(() => pick(numbers)),
          labels: maybe(() => some(() => pick(names))),
        })),
      ),
      nested: maybe(() => ({ a: maybe(() => pick(names)), b: pick(numbers) })),
      anything: maybe(() =>
        pick([
          1,
          "one",
          true,
          null,
          [1, 2],
          { a: 1, b: 2 },
          { b: 2, a: 1 },
          [],
        ]),
      ),
    },
  });

// The matcher steps into a list inside a list of objects for equality only,
// where MongoDB does for every operator. Such a field is `plain` here, and
// its other operators are tested by hand below.
const condition = (values, plain) => {
  const value = () => pick(values);
  if (plain)
    return pick([
      () => value(),
      () => ({ $eq: value() }),
      () => ({ $ne: value() }),
    ])();
  return pick([
    () => value(),
    () => ({ $eq: value() }),
    () => ({ $ne: value() }),
    () => ({ $in: some(value) }),
    () => ({ $nin: some(value) }),
    () => ({
      [pick(["$gt", "$gte", "$lt", "$lte"])]: pick(
        values.filter((v) => v !== null),
      ),
    }),
    () => ({
      $gte: pick(values.filter((v) => v !== null)),
      $lt: pick(values.filter((v) => v !== null)),
    }),
    () => ({ $exists: pick([true, false]) }),
    () => ({
      $type: pick([
        "string",
        "number",
        "bool",
        "object",
        "null",
        ["string", "null"],
      ]),
    }),
    () => ({ $not: { $gt: pick(values.filter((v) => v !== null)) } }),
  ])();
};
const fields = [
  ["body.name", names],
  ["body.count", numbers],
  ["body.active", [true, false]],
  ["body.when", dates],
  ["body.tags", names],
  ["body.scores", numbers],
  ["body.items.id", names],
  ["body.items.n", numbers],
  ["body.items.labels", names, true],
  ["body.nested.a", names],
  ["body.nested.b", numbers],
  ["body.items.0.id", names],
  ["body.scores.1", numbers],
];
const one = () =>
  pick([
    () => {
      const [path, values, plain] = pick(fields);
      // Null on a field of the objects in a list is this store's own
      // rule, tested by hand below.
      return {
        [path]: condition(
          path.startsWith("body.items.") ? values : [...values, null],
          plain,
        ),
      };
    },
    () => ({
      "body.anything": pick([
        1,
        "one",
        null,
        [1, 2],
        { a: 1, b: 2 },
        [],
        { $in: [true, { b: 2, a: 1 }] },
      ]),
    }),
    () => ({ "body.anything": { $exists: pick([true, false]) } }),
    () => ({
      [pick(["body.tags", "body.scores", "body.items", "body.anything"])]: {
        $size: pick([0, 1, 2]),
      },
    }),
    () => ({ "body.tags": { $all: some(() => pick(names), 2) } }),
    () => ({
      "body.scores": {
        $elemMatch: { $gte: pick(numbers), $lt: pick(numbers) },
      },
    }),
    () => ({ "body.tags": { $elemMatch: { $in: some(() => pick(names)) } } }),
    () => ({
      "body.items": { $elemMatch: { id: pick(names), n: condition(numbers) } },
    }),
    () => ({
      "body.items": {
        $elemMatch: {
          labels: pick(names),
          n: { $exists: pick([true, false]) },
        },
      },
    }),
    () => ({
      "headers.groups": {
        $elemMatch: {
          $in: some(() => ({
            root: pick(["g1", "g2", "g9"]),
            service: "s",
            network: "n",
          })),
        },
      },
    }),
    () => ({
      [pick(["body.name", "body.tags", "body.items.id"])]: {
        $regex: pick(["^a", "a$", "^$", "B", "[0-9]+", "e.l", "a\\.b"]),
        $options: pick(["", "i", "s", "m", "is"]),
      },
    }),
    () => ({
      "headers.context": pick([
        context,
        { ...context, root: "other" },
        { ...context, root: "none" },
      ]),
    }),
    () => ({
      "headers.id": `id-${String(Math.floor(random() * 250)).padStart(4, "0")}`,
    }),
  ])();
const any = (depth = 0) =>
  depth < 2 && random() < 0.35
    ? {
        [pick(["$and", "$or", "$nor"])]: [
          any(depth + 1),
          ...some(() => any(depth + 1), 2),
        ],
      }
    : Object.assign({}, one(), random() < 0.3 ? one() : {});

// Every mutation has a mark. These tests are of the rest of a mutation, so
// each is sent as the first reading of a root of its own, which a row always
// takes: test/integration/marks.js is of the marks.
const mark = () => ({ key: randomUUID(), number: 0, generation: 0 });
const remove = (args) => removing({ ...args, mark: mark() });

describe("PostgreSQL view store, on PostgreSQL", () => {
  let database, views;
  const documents = Array.from({ length: 200 }, (_, i) => document(i));

  before(async () => {
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 4,
    });
    views = await createStore({ database, namespace: `${run}_a`, schema });
    // A second start of the same store changes nothing.
    await createStore({ database, namespace: `${run}_a`, schema });
    for (const doc of documents)
      await sql({
        database,
        text: `INSERT INTO ${views.table} (id, doc) VALUES ($1, $2)`,
        values: [doc.headers.id, JSON.stringify(doc)],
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

  const ids = async (query) =>
    (await find({ store: views, query })).map((doc) => doc.headers.id);
  // The matcher is asked the query as the schema casts it, which is the
  // query the MongoDB view store would send its database.
  const expected = (query) =>
    documents
      .filter((doc) => new Query(views.schema.cast(query)).test(doc))
      .map((doc) => doc.headers.id);

  it("answers 1,500 generated queries as an independent matcher does", async () => {
    let matched = 0;
    for (let i = 0; i < 1500; i++) {
      const query = any();
      // Only what the shared grammar accepts ever reaches the store.
      grammar(query);
      const got = await ids(query);
      const want = expected(query);
      // On a difference, say which rows and what they hold.
      const differing = documents
        .filter(({ headers: { id } }) => got.includes(id) != want.includes(id))
        .slice(0, 3)
        .map(
          (doc) =>
            `${got.includes(doc.headers.id) ? "extra" : "missing"} ${JSON.stringify(doc)}`,
        );
      assert.deepEqual(
        got,
        want,
        `${JSON.stringify(query)}\n${differing.join("\n")}`,
      );
      assert.equal(await count({ store: views, query }), got.length);
      if (got.length && got.length < documents.length) matched++;
    }
    // The comparison means little if most queries match all or nothing.
    assert.ok(
      matched > 500,
      `${matched} queries matched some rows and not all`,
    );
  });

  it("casts what a field is compared with to the field's type", async () => {
    for (const [asked, typed] of [
      [{ "body.count": "10" }, { "body.count": 10 }],
      [
        { "body.count": { $gte: "2", $lt: "10" } },
        { "body.count": { $gte: 2, $lt: 10 } },
      ],
      [
        { "body.scores": { $in: ["1.5", "9"] } },
        { "body.scores": { $in: [1.5, 9] } },
      ],
      [{ "body.active": "true" }, { "body.active": true }],
      [{ "body.name": 10 }, { "body.name": "10" }],
      [
        { "body.items": { $elemMatch: { n: { $gt: "1" } } } },
        { "body.items": { $elemMatch: { n: { $gt: 1 } } } },
      ],
      [
        { "body.scores": { $elemMatch: { $gt: "1", $lt: "10" } } },
        { "body.scores": { $elemMatch: { $gt: 1, $lt: 10 } } },
      ],
      [
        { "body.when": { $gte: new Date(dates[1]) } },
        { "body.when": { $gte: dates[1] } },
      ],
      [{ "body.when": new Date(dates[0]) }, { "body.when": dates[0] }],
      [
        { "body.when": { $lt: "2026-06-15T12:30:00Z" } },
        { "body.when": { $lt: dates[1] } },
      ],
    ]) {
      const got = await ids(asked);
      assert.ok(got.length, JSON.stringify(asked));
      assert.deepEqual(got, expected(typed), JSON.stringify(asked));
    }
    await assert.rejects(
      ids({ "body.count": "many" }),
      (e) => e.statusCode == 400,
    );
    await assert.rejects(
      ids({ "body.when": { $gt: "soon" } }),
      (e) => e.statusCode == 400,
    );
  });

  // MongoDB drops a number's fraction before dividing; the matcher this
  // suite compares with does not, so this one is worked out here.
  it("divides the whole part of a number", async () => {
    for (const [divisor, remainder] of [
      [2, 0],
      [2, 1],
      [3, 1],
      [-2, 1],
      [2, -1],
    ]) {
      const got = await ids({ "body.count": { $mod: [divisor, remainder] } });
      assert.deepEqual(
        got,
        documents
          .filter(
            ({ body: { count } }) =>
              typeof count == "number" &&
              Math.trunc(count) % divisor === remainder,
          )
          .map((doc) => doc.headers.id),
      );
    }
    // The schema's library has no remainder of a list, so neither store does.
    await assert.rejects(
      ids({ "body.scores": { $mod: [3, 1] } }),
      (error) => error.statusCode == 400,
    );
  });

  // Likewise a list among the values of $in: equal to it, as $eq is.
  it("finds a list among the values it may equal", async () => {
    const got = await ids({ "body.anything": { $in: [true, [1, 2]] } });
    assert.deepEqual(
      got,
      documents
        .filter(({ body: { anything } }) =>
          ["true", "[1,2]"].includes(JSON.stringify(anything)),
        )
        .map((doc) => doc.headers.id),
    );
    // Written as a bare list, the schema's library reads "any of these".
    assert.deepEqual(
      await ids({ "body.anything": [1, "one"] }),
      await ids({ "body.anything": { $in: [1, "one"] } }),
    );
    // And a value in a list that is itself inside a list of objects.
    const nested = await ids({ "body.items.labels": { $in: ["ada", "é"] } });
    assert.ok(nested.length);
    assert.deepEqual(
      nested,
      expected({
        $or: [{ "body.items.labels": "ada" }, { "body.items.labels": "é" }],
      }),
    );
    assert.deepEqual(
      await ids({ "body.items.labels": { $nin: ["ada", "é"] } }),
      expected({
        $nor: [{ "body.items.labels": "ada" }, { "body.items.labels": "é" }],
      }),
    );
    const labelled = documents
      .filter(({ body: { items = [] } }) =>
        items.some(({ labels = [] }) => labels.length),
      )
      .map((doc) => doc.headers.id);
    assert.deepEqual(
      await ids({ "body.items.labels": { $type: "string" } }),
      labelled,
    );
    assert.deepEqual(
      await ids({ "body.items.labels": { $gte: "" } }),
      labelled,
    );
    assert.deepEqual(
      await ids({ "body.items.labels": { $regex: "" } }),
      labelled,
    );
    // A list is a list where it is one, not where a path gathers values.
    assert.deepEqual(
      await ids({ "body.tags": { $type: "array" } }),
      documents
        .filter(({ body }) => Array.isArray(body.tags))
        .map((doc) => doc.headers.id),
    );
    assert.deepEqual(await ids({ "body.items.n": { $type: "array" } }), []);
  });

  it("takes null to mean a null there, or nothing at the path at all", async () => {
    const all = (test) => documents.filter(test).map((doc) => doc.headers.id);
    assert.deepEqual(
      await ids({ "body.count": null }),
      all(({ body }) => body.count == null),
    );
    // Some object in the list has an `n`, so there is something at the path.
    assert.deepEqual(
      await ids({ "body.items.n": null }),
      all(({ body: { items = [] } }) => !items.some((item) => "n" in item)),
    );
    assert.deepEqual(
      await ids({ "body.items.n": { $ne: null } }),
      all(({ body: { items = [] } }) => items.some((item) => "n" in item)),
    );
  });

  it("tells a date from other text, and refuses a pattern that cannot compile", async () => {
    assert.deepEqual(
      await ids({ "body.when": { $type: "date" } }),
      expected({ "body.when": { $exists: true } }),
    );
    assert.deepEqual(await ids({ "body.name": { $type: "date" } }), []);
    await assert.rejects(
      ids({ "body.name": { $regex: "(" } }),
      (e) => e.statusCode == 400,
    );
  });

  it("sorts by the field's type, absent first, and settles ties by id", async () => {
    const order = async (sort) =>
      (await find({ store: views, query: {}, sort })).map(
        (doc) => doc.headers.id,
      );
    const by = (read, compare, direction) =>
      [...documents]
        .sort((a, b) => {
          const [x, y] = [read(a) ?? null, read(b) ?? null];
          const result =
            x === null || y === null
              ? x === null
                ? y === null
                  ? 0
                  : -1
                : 1
              : compare(x, y);
          return direction * result || (a.headers.id < b.headers.id ? -1 : 1);
        })
        .map((doc) => doc.headers.id);
    const bytes = (x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y));
    for (const direction of [1, -1]) {
      assert.deepEqual(
        await order({ "body.count": direction }),
        by(
          (d) => d.body.count,
          (x, y) => x - y,
          direction,
        ),
      );
      assert.deepEqual(
        await order({ "body.name": direction }),
        by((d) => d.body.name, bytes, direction),
      );
      assert.deepEqual(
        await order({ "body.when": direction }),
        by((d) => d.body.when, bytes, direction),
      );
      assert.deepEqual(
        await order({ "body.nested.b": direction }),
        by(
          (d) => d.body.nested?.b,
          (x, y) => x - y,
          direction,
        ),
      );
    }
    assert.deepEqual(
      await order(undefined),
      documents.map((doc) => doc.headers.id),
    );
    // A list has no one value to sort by.
    await assert.rejects(
      order({ "body.tags": 1 }),
      (error) => error.statusCode == 400,
    );
  });

  it("pages, counts and streams the same rows", async () => {
    const query = { "headers.context": context };
    const sort = { "body.count": -1 };
    const all = (await find({ store: views, query, sort })).map(
      (d) => d.headers.id,
    );
    assert.equal(all.length, 100);
    assert.equal(await count({ store: views, query }), 100);
    const pages = [];
    for (let skip = 0; skip < 100; skip += 30)
      pages.push(
        ...(await find({ store: views, query, sort, limit: 30, skip })).map(
          (d) => d.headers.id,
        ),
      );
    assert.deepEqual(pages, all);
    const streamed = [];
    await stream({
      store: views,
      query,
      sort,
      parallel: 7,
      fn: async (doc) => streamed.push(doc.headers.id),
    });
    assert.deepEqual([...streamed].sort(), [...all].sort());
    const whole = await find({
      store: views,
      query: { "headers.id": "id-0001" },
    });
    assert.deepEqual(whole, [documents[1]]);
  });

  it("uses the primary key and the context index", async () => {
    await sql({ database, text: `ANALYZE ${views.table}` });
    const plan = async (text, values) =>
      (await sql({ database, text: `EXPLAIN ${text}`, values })).rows
        .map((row) => row["QUERY PLAN"])
        .join("\n");
    const { default: translate } = await import("../../src/query.js");
    for (const [query, index] of [
      [{ "headers.id": "id-0001" }, "views_pkey"],
      [{ "headers.context": { ...context, root: "none" } }, "views_context"],
    ]) {
      const { where, values } = translate(views);
      assert.match(
        await plan(
          `SELECT doc FROM ${views.table} WHERE ${where(query)}`,
          values,
        ),
        new RegExp(index),
      );
    }
  });

  it("removes the row a removal names, and not where it is outside the query", async () => {
    const other = await createStore({
      database,
      namespace: `${run}_b`,
      schema,
    });
    for (const doc of documents.slice(0, 10))
      await sql({
        database,
        text: `INSERT INTO ${other.table} (id, doc) VALUES ($1, $2)`,
        values: [doc.headers.id, JSON.stringify(doc)],
      });
    const matching = { "headers.context": context };
    assert.equal(await count({ store: other, query: matching }), 5);
    const [inside] = await find({ store: other, query: matching });
    assert.deepEqual(
      await remove({
        store: other,
        query: { "headers.id": inside.headers.id, ...matching },
      }),
      { deletedCount: 1 },
    );
    assert.equal(await count({ store: other, query: matching }), 4);
    assert.equal(await count({ store: other, query: {} }), 9);
    assert.deepEqual(
      await remove({
        store: other,
        query: { "headers.id": "id-0000", "headers.context": context },
      }),
      { deletedCount: 0 },
    );
    assert.deepEqual(
      await remove({ store: other, query: { "headers.id": "id-0000" } }),
      { deletedCount: 1 },
    );
    // The other store's rows were never touched.
    assert.equal(await count({ store: views, query: {} }), 200);
  });

  it("refuses a row whose document does not carry its id as text", async () => {
    for (const [id, doc] of [
      ["one", { headers: { id: "another" } }],
      ["one", { headers: {} }],
      ["one", {}],
      ["one", { headers: { id: null } }],
      ["1", { headers: { id: 1 } }],
    ])
      await assert.rejects(
        sql({
          database,
          text: `INSERT INTO ${views.table} (id, doc) VALUES ($1, $2)`,
          values: [id, JSON.stringify(doc)],
        }),
        (error) => error.code == "23514",
        JSON.stringify(doc),
      );
  });

  describe("at the edges", () => {
    let edges;
    const rows = {
      nestedList: { a: [[10]] },
      list: { a: [10, "ten"] },
      scalars: { a: [1] },
      objects: { a: [{}, { x: 1 }] },
      badDate: { when: "2026-99-99T99:99:99.999Z" },
      farDate: { when: new Date(Date.UTC(10000, 0, 1)).toISOString() },
      date: { when: "2026-01-01T00:00:00.000Z" },
      profile: { profile: { age: 2 } },
      tags: { tags: ["x", "y"] },
    };
    const found = async (query) =>
      (await find({ store: edges, query })).map((doc) => doc.headers.id);

    before(async () => {
      edges = await createStore({
        database,
        namespace: `${run}_c`,
        schema: { when: Date, profile: { age: Number }, tags: [String] },
      });
      for (const [id, body] of Object.entries(rows))
        await sql({
          database,
          text: `INSERT INTO ${edges.table} (id, doc) VALUES ($1, $2)`,
          values: [id, JSON.stringify({ headers: { id }, body })],
        });
    });

    it("tests a member of a list by itself under $elemMatch, not what is inside it", async () => {
      assert.deepEqual(await found({ "body.a": { $elemMatch: { $gt: 5 } } }), [
        "list",
      ]);
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $type: "number" } } }),
        ["list", "scalars"],
      );
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $mod: [5, 0] } } }),
        ["list"],
      );
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $regex: "^t" } } }),
        ["list"],
      );
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $type: "array" } } }),
        ["nestedList"],
      );
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $size: 1 } } }),
        ["nestedList"],
      );
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $eq: [10] } } }),
        ["nestedList"],
      );
      // Not greater than 5 is true of a list, an object and text alike.
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $not: { $gt: 5 } } } }),
        ["list", "nestedList", "objects", "scalars"],
      );
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { $elemMatch: { $gt: 5 } } } }),
        ["nestedList"],
      );
      // Outside $elemMatch a path does look inside a list.
      assert.deepEqual(await found({ "body.a": { $gt: 5 } }), ["list"]);
    });

    it("looks up the fields of $elemMatch only in members that are objects", async () => {
      assert.deepEqual(
        await found({ "body.a": { $elemMatch: { x: { $exists: false } } } }),
        ["objects"],
      );
      assert.deepEqual(await found({ "body.a": { $elemMatch: { x: null } } }), [
        "objects",
      ]);
      assert.deepEqual(await found({ "body.a": { $elemMatch: { x: 1 } } }), [
        "objects",
      ]);
    });

    it("takes a position only in a list", async () => {
      assert.deepEqual(await found({ "body.tags.0": "x" }), ["tags"]);
      assert.deepEqual(await found({ "body.tags.1": "y" }), ["tags"]);
      // One value is not a list of one.
      assert.deepEqual(await found({ "body.profile.age.0": 2 }), []);
      assert.deepEqual(await found({ "body.profile.0.age": 2 }), []);
      // Nor is one reached through a list of lists, which a path stops at.
      const nested = await createStore({
        database,
        namespace: `${run}_n`,
        schema,
      });
      for (const [id, anything] of [
        ["deep", [[{ n: "hit" }, { n: ["miss"] }]]],
        ["flat", [{ n: "no" }, { n: ["hit"] }]],
      ])
        await sql({
          database,
          text: `INSERT INTO ${nested.table} (id, doc) VALUES ($1, $2)`,
          values: [id, JSON.stringify({ headers: { id }, body: { anything } })],
        });
      assert.deepEqual(
        (
          await find({ store: nested, query: { "body.anything.n.0": "hit" } })
        ).map((doc) => doc.headers.id),
        ["flat"],
      );
    });

    it("knows a date by the form a row keeps one in", async () => {
      // A row is only ever given the years 0000 to 9999.
      assert.deepEqual(await found({ "body.when": { $type: "date" } }), [
        "date",
      ]);
      assert.deepEqual(
        await found({ "body.when": { $type: ["date", "null"] } }),
        ["date"],
      );
      assert.deepEqual(await found({ "body.when": { $type: "string" } }), [
        "badDate",
        "date",
        "farDate",
      ]);
      await assert.rejects(
        found({ "body.when": { $gt: new Date(Date.UTC(10000, 0, 1)) } }),
        (error) => error.statusCode == 400,
      );
    });

    it("casts inside an object it is compared with", async () => {
      assert.deepEqual(await found({ "body.profile": { age: "2" } }), [
        "profile",
      ]);
      assert.deepEqual(
        await found({ "body.profile.age": { $in: ["2", "3"] } }),
        ["profile"],
      );
    });

    it("takes any size the grammar accepts", async () => {
      assert.deepEqual(await found({ "body.tags": { $size: 2 } }), ["tags"]);
      for (const size of [2147483647, 2147483648, Number.MAX_SAFE_INTEGER])
        assert.deepEqual(await found({ "body.tags": { $size: size } }), []);
      assert.deepEqual(
        await found({ "body.a": { $mod: [Number.MAX_SAFE_INTEGER, 0] } }),
        [],
      );
    });

    it("stops a statement that runs too long via SET LOCAL, without startup parameters or blaming the asker", async () => {
      const {
        rows: [{ statement_timeout: startupTimeout }],
      } = await sql({ database, text: "SHOW statement_timeout" });
      assert.equal(startupTimeout, "0");
      const hurried = connect({
        connectionString: process.env.TEST_POSTGRES_URL,
        max: 1,
        statement_timeout: 1,
      });
      try {
        // Enough work for a millisecond to pass, in a query the grammar takes.
        const query = grammar({
          $or: Array.from({ length: 60 }, (_, i) => ({
            "body.items.labels": { $regex: `(a+)+${i}$` },
          })),
        });
        await assert.rejects(
          count({ store: { ...views, database: hurried }, query }),
          (error) => error.code == "57014" && error.statusCode == undefined,
        );
      } finally {
        await hurried.end();
      }
    });

    it("removes a row once when many remove it at the same time", async () => {
      const racing = await createStore({
        database,
        namespace: `${run}_d`,
        schema,
      });
      for (let i = 0; i < 5; i++)
        await sql({
          database,
          text: `INSERT INTO ${racing.table} (id, doc) VALUES ($1, $2)`,
          values: [
            `r${i}`,
            JSON.stringify({
              headers: { id: `r${i}` },
              body: { name: "same" },
            }),
          ],
        });
      const results = await Promise.all(
        Array.from({ length: 12 }, () =>
          remove({
            store: racing,
            query: { "headers.id": "r2", "body.name": "same" },
          }),
        ),
      );
      const removed = results.reduce(
        (sum, { deletedCount }) => sum + deletedCount,
        0,
      );
      assert.equal(removed, 1);
      assert.equal(await count({ store: racing, query: {} }), 4);
    });
  });
});
