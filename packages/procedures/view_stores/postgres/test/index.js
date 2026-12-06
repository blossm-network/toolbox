import assert from "node:assert/strict";
import deps from "../deps.js";
import typed from "../src/schema.js";
import translate from "../src/query.js";
import { count, find, connect, statementTimeout } from "../index.js";

const schema = typed({
  name: { type: String, lowercase: true },
  count: { type: Number, default: 0 },
  when: Date,
  active: Boolean,
  tags: [String],
  items: [{ id: String, n: Number }],
  nested: { a: String },
  profile: { age: Number },
  anything: Object,
});
const refused = (fn) => assert.throws(fn, (error) => error.statusCode == 400);

describe("PostgreSQL view store schema", () => {
  it("casts a query as the MongoDB view store's library does", () => {
    for (const [asked, typed] of [
      [{ "body.count": "5" }, { "body.count": 5 }],
      [{ "body.name": 5 }, { "body.name": "5" }],
      // The schema's own setters run.
      [{ "body.name": "ADA" }, { "body.name": "ada" }],
      [{ "body.active": "true" }, { "body.active": true }],
      [{ "body.items.n": "2" }, { "body.items.n": 2 }],
      [{ "body.tags": 3 }, { "body.tags": "3" }],
      [{ "body.count": null }, { "body.count": null }],
      [{ "body.undeclared": "5" }, { "body.undeclared": "5" }],
      // Inside an object, and inside the members of a list.
      [{ "body.profile": { age: "2" } }, { "body.profile": { age: 2 } }],
      [
        { "body.items": { $elemMatch: { n: { $gt: "1" } } } },
        { "body.items": { $elemMatch: { n: { $gt: 1 } } } },
      ],
      // A list against one value means any of them.
      [{ "body.name": [1, 2] }, { "body.name": { $in: ["1", "2"] } }],
      // A date becomes the text a row keeps it as.
      [
        { "body.when": { $lt: new Date("2026-01-02T03:04:05.006Z") } },
        { "body.when": { $lt: "2026-01-02T03:04:05.006Z" } },
      ],
      [
        { "headers.created": "2026-01-02T03:04:05Z" },
        { "headers.created": "2026-01-02T03:04:05.000Z" },
      ],
      [
        { $or: [{ "body.count": "1" }, { $nor: [{ "body.count": "2" }] }] },
        { $or: [{ "body.count": 1 }, { $nor: [{ "body.count": 2 }] }] },
      ],
    ])
      assert.deepEqual(schema.cast(asked), typed, JSON.stringify(asked));
    const asked = { "body.count": "5" };
    schema.cast(asked);
    assert.deepEqual(asked, { "body.count": "5" });
  });
  it("refuses a value that cannot be the field's type, or is not finite", () => {
    for (const bad of [
      { "body.count": "many" },
      { "body.when": { $gt: "soon" } },
      { "body.count": "Infinity" },
      { "body.count": { $in: ["1e999"] } },
      { "body.items": { $elemMatch: { n: "-Infinity" } } },
    ])
      refused(() => schema.cast(bad));
  });
  it("says which fields sort as one typed value", () => {
    for (const [path, kind] of [
      ["body.name", "string"],
      ["body.count", "number"],
      ["body.when", "date"],
      ["body.active", "boolean"],
      ["body.nested.a", "string"],
      ["headers.created", "date"],
      ["body.tags", undefined],
      ["body.items.n", undefined],
      ["body.items.0.n", undefined],
      ["body.anything", undefined],
      ["body.undeclared", undefined],
    ])
      assert.equal(schema.field(path).kind, kind, path);
  });
});

describe("PostgreSQL view store query", () => {
  it("reads a row by its id column and a context by its index", () => {
    const { where, values } = translate({ schema });
    const context = { root: "r", domain: "d", service: "s", network: "n" };
    assert.equal(
      where({ "headers.id": "some-id", "headers.context": context }),
      "(id = $1 AND doc #> '{headers,context}' = $2::jsonb)",
    );
    assert.deepEqual(values, ["some-id", JSON.stringify(context)]);
  });
  it("keeps every value and every path out of the statement", () => {
    const { where, order, values } = translate({ schema });
    const hostile = `'; DROP TABLE views; --`;
    const text =
      where({
        [`body.${hostile}`]: hostile,
        "body.name": { $regex: hostile, $in: [hostile] },
        "body.items": { $elemMatch: { [hostile]: { $gt: hostile } } },
      }) + order({ [`body.${hostile}`]: 1, "body.name": -1 });
    assert.equal(text.includes("DROP"), false);
    assert.equal(text.includes("'"), text.includes("'{}'"));
    assert.ok(values.flat().some((value) => `${value}`.includes("DROP")));
    assert.match(text, /DESC NULLS LAST, id ASC$/);
  });
  it("refuses a range against something with no order", () => {
    for (const bound of [null, { a: 1 }, [1]])
      refused(() =>
        translate({ schema }).where({ "body.anything": { $gt: bound } }),
      );
  });
});

describe("PostgreSQL view store reads", () => {
  const original = deps.db;
  afterEach(() => (deps.db = original));
  const store = { database: {}, table: '"s".views', schema };
  const failing = (code) => ({
    ...original,
    query: async () => {
      throw Object.assign(new Error("some-error"), { code });
    },
  });

  it("answers a query PostgreSQL cannot take, or ran out of time on, as the asker's", async () => {
    for (const code of ["2201B", "22003", "22P05", "57014"]) {
      deps.db = failing(code);
      await assert.rejects(
        find({ store, query: {} }),
        (error) => error.statusCode == 400,
      );
    }
    deps.db = failing("53300");
    await assert.rejects(
      find({ store, query: {} }),
      (error) => error.code == "53300",
    );
  });
  it("counts past 32 bits, and refuses a count it cannot hold", async () => {
    deps.db = {
      ...original,
      query: async () => ({ rows: [{ count: "4294967296" }] }),
    };
    assert.equal(await count({ store, query: {} }), 4294967296);
    deps.db = {
      ...original,
      query: async () => ({ rows: [{ count: "9007199254740993" }] }),
    };
    await assert.rejects(
      count({ store, query: {} }),
      (error) => error.statusCode == 500,
    );
  });
  it("connects with a limit on how long a statement may run", () => {
    let given;
    deps.db = { ...original, connect: (connection) => (given = connection) };
    connect({ host: "some-host" });
    assert.deepEqual(given, {
      statement_timeout: statementTimeout,
      host: "some-host",
    });
    assert.equal(statementTimeout, 10000);
  });
});
