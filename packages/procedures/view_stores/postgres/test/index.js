import assert from "node:assert/strict";
import deps from "../deps.js";
import typed from "../src/schema.js";
import translate from "../src/query.js";
import createStore from "../src/store.js";
import search, { declared } from "../src/search.js";
import unique from "../src/unique.js";
import {
  count,
  find,
  write as marked,
  remove,
  generation,
  stream,
  connect,
  statementTimeout,
} from "../index.js";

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
      // An operator the field's type does not take.
      { "body.tags": { $mod: [2, 0] } },
      { "body.name": { $mod: [2, 0] } },
      { "body.when": { $gt: "soon" } },
      { "body.count": "Infinity" },
      { "body.count": { $in: ["1e999"] } },
      { "body.items": { $elemMatch: { n: "-Infinity" } } },
    ])
      refused(() => schema.cast(bad));
  });
  it("casts as a query bound to the model, and blames the asker only for a value of the wrong type", () => {
    const bound = typed({
      name: {
        type: String,
        set(value) {
          if (!this.model) throw new Error("no model");
          return value;
        },
      },
      touchy: {
        type: String,
        set() {
          throw new Error("some-fault");
        },
      },
    });
    assert.deepEqual(bound.cast({ "body.name": "Ada" }), {
      "body.name": "Ada",
    });
    assert.throws(
      () => bound.cast({ "body.touchy": "x" }),
      (error) => error.message == "some-fault" && error.statusCode == undefined,
    );
  });
  it("refuses text PostgreSQL cannot hold and dates outside the plain years, wherever casting leaves them", () => {
    for (const bad of [
      { "headers.id": "\ud800" },
      { "headers.context": { root: "a\0b" } },
      { "body.anything": { "a\0b": "r" } },
      { "body.when": new Date(Date.UTC(10000, 0, 1)) },
      { "body.when": { $lt: new Date(-1e14) } },
      { "body.anything": new Date(NaN) },
    ])
      refused(() => schema.cast(bad));
    const made = typed({ name: { type: String, set: () => "a\0b" } });
    refused(() => made.cast({ "body.name": "x" }));
    // Nothing at all would drop the condition, and find every row.
    const none = typed({ name: { type: String, set: () => undefined } });
    refused(() => none.cast({ "body.name": "x" }));
  });
  it("refuses a schema with a type JSON cannot keep", () => {
    for (const definition of [
      { n: BigInt },
      { n: Buffer },
      { list: [BigInt] },
      { items: [{ n: Buffer }] },
      { nested: { n: BigInt } },
      { m: Map },
    ])
      assert.throws(
        () => typed(definition),
        (error) =>
          error instanceof TypeError && /Not: body\./.test(error.message),
        JSON.stringify(Object.keys(definition)),
      );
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
  it("refuses a sort by a list, or by a position in one", () => {
    for (const path of [
      "body.tags",
      "body.items.n",
      "body.items",
      "body.anything.0",
      "headers.groups.root",
    ])
      refused(() => translate({ schema }).order({ [path]: 1 }));
  });
  it("takes a position only in a list, after a field's name", () => {
    const { where, values } = translate({ schema });
    where({ "body.anything.0.n": 1 });
    assert.ok(
      values.includes(
        'lax $."body" ? (@.type() == "object" && @."anything".type() == "array")."anything"[0]."n"',
      ),
    );
    for (const path of ["body.anything.0.1", "0.n"])
      refused(() => translate({ schema }).where({ [path]: 1 }));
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

  it("blames the asker for a pattern PostgreSQL cannot compile, and for nothing else it raises", async () => {
    deps.db = failing("2201B");
    await assert.rejects(
      find({ store, query: {} }),
      (error) => error.statusCode == 400,
    );
    for (const code of ["22003", "22P05", "57014", "53300"]) {
      deps.db = failing(code);
      for (const read of [find, count])
        await assert.rejects(
          read({ store, query: {} }),
          (error) => error.code == code && error.statusCode == undefined,
        );
    }
  });
  it("hands back what a stream's own function throws, as thrown", async () => {
    const fault = Object.assign(new Error("some-fault"), { code: "2201B" });
    deps.db = {
      ...original,
      stream: async ({ fn }) => {
        await fn({ doc: {} });
      },
    };
    await assert.rejects(
      stream({
        store,
        query: {},
        fn: () => {
          throw fault;
        },
      }),
      (error) => error === fault,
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
  it("connects without startup statement_timeout (PgBouncer-safe) while tracking timeout per pool", () => {
    let given;
    const pool = {};
    deps.db = {
      ...original,
      connect: (connection) => {
        given = connection;
        return pool;
      },
    };
    connect({ host: "some-host" });
    assert.deepEqual(given, {
      host: "some-host",
    });
    assert.equal(statementTimeout, 10000);
  });
});

describe("PostgreSQL view store writes", () => {
  const original = deps.db;
  afterEach(() => (deps.db = original));
  const store = {
    database: {},
    table: '"s".views',
    marks: '"s".view_marks',
    schema,
  };
  // Every write has a mark. Most of these tests are of the rest of a write,
  // and are sent with this one.
  const mark = { key: "some-key", number: 6, generation: 2 };
  const write = (args) => marked({ mark, ...args });
  // A database holding one row, or none, that takes a write's mark unless
  // it is `stale`.
  const holding = (row, { written = 1, stale = false } = {}) => {
    const statements = Object.assign([], { texts: [] });
    deps.db = {
      ...original,
      createTransaction: ({ fn, isolation }) => {
        statements.push(isolation);
        return fn();
      },
      query: async ({ text, values }) => {
        statements.push([
          text.trim().split(/\s+/).slice(0, 2).join(" "),
          values,
        ]);
        statements.texts.push(text);
        if (text.includes("view_marks"))
          return { rows: stale ? [] : [{ id: values[0] }] };
        return {
          rows: text.startsWith("SELECT doc") && row ? [{ doc: row }] : [],
          rowCount: written,
        };
      },
    };
    return statements;
  };
  const row = () => ({
    headers: { id: "some-id" },
    body: {
      name: "ada",
      count: 1,
      items: [
        { id: "a", n: 1 },
        { id: "b", n: 2 },
      ],
    },
  });

  it("locks the row's id, reads what is committed, and writes the row once", async () => {
    const statements = holding(row());
    const result = await write({
      store,
      query: { "headers.id": "some-id", "body.items.id": "b" },
      data: {
        "headers.id": "some-id",
        $inc: { "body.count": "2" },
        "body.items.$.n": "9",
      },
    });
    assert.deepEqual(result.body, {
      name: "ada",
      count: 3,
      items: [
        { id: "a", n: 1 },
        { id: "b", n: 9 },
      ],
    });
    assert.equal(statements[0], "READ COMMITTED");
    assert.deepEqual(statements[1], [
      "SELECT pg_advisory_xact_lock(hashtextextended($1,",
      ['"s".views:some-id'],
    ]);
    // The mark is taken under the lock and before the row is read.
    assert.deepEqual(statements[2], [
      "INSERT INTO",
      ["some-id", "some-key", 6, 2],
    ]);
    assert.match(
      statements.texts[1],
      /ON CONFLICT \(view_id, root_key\) DO UPDATE[\s\S]+WHERE \(kept\.number, kept\.generation\) < \(EXCLUDED\.number, EXCLUDED\.generation\)/,
    );
    assert.equal(statements[3][0], "SELECT doc");
    assert.deepEqual(statements[4], [
      'UPDATE "s".views',
      ["some-id", JSON.stringify(result)],
    ]);
    assert.equal(statements.length, 5);
  });
  it("reads and writes nothing for a mark the row does not take", async () => {
    const statements = holding(row(), { stale: true });
    assert.equal(
      await write({
        store,
        query: { "headers.id": "some-id" },
        data: { "headers.id": "some-id", "body.name": "grace" },
      }),
      null,
    );
    assert.equal(statements.length, 3);
    assert.equal(statements[2][0], "INSERT INTO");
  });
  it("removes in one transaction, locking the id and taking the mark before the row, and removes nothing for a stale mark", async () => {
    const query = { "headers.id": "some-id", "body.name": "ada" };
    let statements = holding(row());
    assert.deepEqual(await remove({ store, query, mark }), { deletedCount: 1 });
    assert.equal(statements[0], "READ COMMITTED");
    assert.deepEqual(statements[1], [
      "SELECT pg_advisory_xact_lock(hashtextextended($1,",
      ['"s".views:some-id'],
    ]);
    assert.deepEqual(statements[2], [
      "INSERT INTO",
      ["some-id", "some-key", 6, 2],
    ]);
    assert.equal(statements[3][0], "DELETE FROM");
    assert.equal(statements.length, 4);

    statements = holding(row(), { stale: true });
    assert.deepEqual(await remove({ store, query, mark }), { deletedCount: 0 });
    assert.equal(statements.length, 3);
  });
  it("gives a replay the sequence's next number, as a number", async () => {
    let asked;
    deps.db = {
      ...original,
      query: async (statement) => {
        asked = statement;
        return { rows: [{ generation: "12" }] };
      },
    };
    assert.equal(
      await generation({
        store: { ...store, generations: '"s".replay_generation' },
      }),
      12,
    );
    assert.equal(asked.text, "SELECT nextval($1::regclass) AS generation");
    assert.deepEqual(asked.values, ['"s".replay_generation']);
  });
  it("makes a row only for a write that may, with the defaults a new row takes", async () => {
    let statements = holding(null);
    assert.equal(
      await write({
        store,
        query: { "headers.id": "some-id", "body.count": 1 },
        data: { "body.name": "x" },
      }),
      null,
    );
    assert.equal(statements.length, 4);
    statements = holding(null);
    const made = await write({
      store,
      query: { "headers.id": "some-id" },
      data: {
        "headers.id": "some-id",
        "body.name": "ADA",
        $setOnInsert: { "headers.created": "2026-01-01T00:00:00.000Z" },
      },
    });
    const { modified, ...headers } = made.headers;
    assert.match(modified, /^\d{4}-\d{2}-\d{2}T/);
    assert.deepEqual(
      { headers, body: made.body },
      {
        headers: { id: "some-id", created: "2026-01-01T00:00:00.000Z" },
        body: { name: "ada", count: 0, tags: [], items: [] },
      },
    );
    assert.equal(statements[4][0], "INSERT INTO");
  });
  it("finds the row by the query as the update cast it, holds it, and fails if it is not written", async () => {
    let casts = 0;
    const counting = typed({
      name: {
        type: String,
        set: (value) => {
          casts++;
          return value;
        },
      },
    });
    const statements = holding(row());
    await write({
      store: { ...store, schema: counting },
      query: { "headers.id": "some-id", "body.name": "ada" },
      data: { "body.name": "bea" },
    });
    // Once for the query and once for the value set.
    assert.equal(casts, 2);
    assert.match(statements.texts[2], /FOR UPDATE$/);

    holding(row(), { written: 0 });
    await assert.rejects(
      write({
        store,
        query: { "headers.id": "some-id" },
        data: { "body.name": "bea" },
      }),
      (error) => error.statusCode == 500,
    );
  });
  it("sets bits only in a whole number of 32 bits", async () => {
    holding({ headers: { id: "some-id" }, body: { count: 2 ** 31 } });
    await assert.rejects(
      write({
        store,
        query: { "headers.id": "some-id" },
        data: { $bit: { "body.count": { or: 1 } } },
      }),
      (error) => error.statusCode == 400,
    );
    // Through a list too: one member that is not the kind of number the
    // operator takes refuses the whole update, as a single place does.
    for (const [operator, bad, path, arrayFilters] of [
      ["$bit", 1.5, "body.anything.$[].n"],
      ["$bit", 1.5, "body.anything.$[e].n", [{ "e.id": "a" }]],
      ["$inc", "text", "body.anything.$[].n"],
      ["$mul", "text", "body.anything.$[e].n", [{ "e.id": "a" }]],
    ]) {
      const statements = holding({
        headers: { id: "some-id" },
        body: {
          anything: [
            { id: "a", n: bad },
            { id: "b", n: 2 },
          ],
        },
      });
      await assert.rejects(
        write({
          store,
          query: { "headers.id": "some-id" },
          data: { [operator]: { [path]: operator == "$bit" ? { or: 1 } : 1 } },
          arrayFilters,
        }),
        (error) => error.statusCode == 400,
        `${operator} ${path}`,
      );
      assert.equal(statements.length, 4);
    }
    // Nor is a number made inside one that is there.
    for (const anything of [5, "text", null, [{ n: 1 }]]) {
      const statements = holding({
        headers: { id: "some-id" },
        body: { anything },
      });
      await assert.rejects(
        write({
          store,
          query: { "headers.id": "some-id" },
          data: { $inc: { "body.anything.n": 1 } },
        }),
        (error) => error.statusCode == 400,
        JSON.stringify(anything),
      );
      assert.equal(statements.length, 4);
    }
    // A member the filter leaves out is not looked at.
    holding({
      headers: { id: "some-id" },
      body: {
        anything: [
          { id: "a", n: "text" },
          { id: "b", n: 2 },
        ],
      },
    });
    const picked = await write({
      store,
      query: { "headers.id": "some-id" },
      data: { $inc: { "body.anything.$[e].n": 1 } },
      arrayFilters: [{ "e.id": "b" }],
    });
    assert.deepEqual(picked.body.anything, [
      { id: "a", n: "text" },
      { id: "b", n: 3 },
    ]);
    holding({ headers: { id: "some-id" }, body: { count: 4 } });
    const result = await write({
      store,
      query: { "headers.id": "some-id" },
      data: { $bit: { "body.count": { or: 1 } } },
    });
    assert.equal(result.body.count, 5);
  });
  it("picks the members of a list itself, by the filter on each member", async () => {
    holding({
      headers: { id: "some-id" },
      body: { anything: [[1, 2], [3]] },
    });
    const sized = await write({
      store,
      query: { "headers.id": "some-id" },
      data: { $set: { "body.anything.$[e]": [9] } },
      arrayFilters: [{ e: { $size: 2 } }],
    });
    assert.deepEqual(sized.body.anything, [[9], [3]]);
    // No member picked: nothing changes, and the write still succeeds.
    holding({ headers: { id: "some-id" }, body: { anything: [[3]] } });
    const none = await write({
      store,
      query: { "headers.id": "some-id" },
      data: { $set: { "body.anything.$[e]": [9] } },
      arrayFilters: [{ e: { $size: 2 } }],
    });
    assert.deepEqual(none.body.anything, [[3]]);
    // A pattern the matcher cannot compile is the asker's.
    holding(row());
    await assert.rejects(
      write({
        store,
        query: { "headers.id": "some-id" },
        data: { $set: { "body.items.$[e].n": 2 } },
        arrayFilters: [{ "e.id": { $regex: "[" } }],
      }),
      (error) => error.statusCode == 400,
    );
    // A name is letters and digits.
    const statements = holding(row());
    await assert.rejects(
      write({
        store,
        query: { "headers.id": "some-id" },
        data: { $inc: { "body.items.$[e_x].n": 1 } },
        arrayFilters: [{ "e_x.id": "a" }],
      }),
      (error) => error.statusCode == 400,
    );
    assert.equal(statements.length, 0);
  });
  it("refuses a place that cannot hold the change, and takes out of a list only what is named", async () => {
    for (const data of [
      { $pop: { "body.name.items": 1 } },
      { $pull: { "body.name.items": 1 } },
      { $rename: { "body.name": "body.count.x" } },
    ]) {
      const statements = holding(row());
      await assert.rejects(
        write({ store, query: { "headers.id": "some-id" }, data }),
        (error) => error.statusCode == 400,
        JSON.stringify(data),
      );
      assert.ok(
        !statements.texts.some((text) =>
          /^\s*(UPDATE|INSERT INTO "s"\.views\b)/.test(text),
        ),
      );
    }
    // A path that leads nowhere is fine to remove.
    holding(row());
    await write({
      store,
      query: { "headers.id": "some-id" },
      data: { $unset: { "body.name.items": "" } },
    });
    holding({
      headers: { id: "some-id" },
      body: { anything: [[1, 2], 3, 1, { a: 1, b: 2 }] },
    });
    const pulled = await write({
      store,
      query: { "headers.id": "some-id" },
      data: { $pullAll: { "body.anything": [1, { b: 2, a: 1 }] } },
    });
    // An object is the same whatever order its fields are in: a row keeps
    // no order for them.
    assert.deepEqual(pulled.body.anything, [[1, 2], 3]);
  });
  it("applies each operator as MongoDB does", async () => {
    const changed = async (body, data, arrayFilters) => {
      holding({ headers: { id: "some-id" }, body });
      const result = await write({
        store,
        query: { "headers.id": "some-id" },
        data,
        arrayFilters,
      });
      return result.body;
    };
    // A set keeps what it holds, duplicates included, and adds what is new.
    assert.deepEqual(
      (
        await changed(
          { tags: ["a", "a"] },
          { $addToSet: { "body.tags": { $each: ["b", "a", "b"] } } },
        )
      ).tags,
      ["a", "a", "b"],
    );
    // Whole members are ordered field by field, by the fields' names,
    // however each was written.
    assert.deepEqual(
      (
        await changed(
          {
            anything: [
              { a: 1, b: 0 },
              { b: 5, a: 0 },
            ],
          },
          {
            $push: { "body.anything": { $each: [{ b: 1, a: 0 }], $sort: 1 } },
          },
        )
      ).anything,
      [
        { b: 1, a: 0 },
        { b: 5, a: 0 },
        { a: 1, b: 0 },
      ],
    );
    // Conditions on a member as a document, as well as on its fields.
    const numbered = () => ({ items: [{ n: 1 }, { n: 2 }, { n: 3 }] });
    assert.deepEqual(
      (
        await changed(numbered(), {
          $pull: { "body.items": { $or: [{ n: 1 }, { n: 2 }] } },
        })
      ).items,
      [{ n: 3 }],
    );
    assert.deepEqual(
      (
        await changed(numbered(), {
          $pull: { "body.items": { $nor: [{ n: 1 }, { n: 2 }] } },
        })
      ).items,
      [{ n: 1 }, { n: 2 }],
    );
    // A position past the end fills the list up to it.
    assert.deepEqual(
      (await changed({ tags: ["a"] }, { $set: { "body.tags.3": "d" } })).tags,
      ["a", null, null, "d"],
    );
    // By several fields, at a position, cut from either end.
    const items = [
      { id: "b", n: 1 },
      { id: "a", n: 1 },
      { id: "c", n: 0 },
    ];
    assert.deepEqual(
      (
        await changed(
          { items },
          { $push: { "body.items": { $each: [], $sort: { n: 1, id: 1 } } } },
        )
      ).items.map(({ id }) => id),
      ["c", "a", "b"],
    );
    assert.deepEqual(
      (
        await changed(
          { tags: ["a", "d"] },
          {
            $push: {
              "body.tags": { $each: ["b", "c"], $position: 1, $slice: -3 },
            },
          },
        )
      ).tags,
      ["b", "c", "d"],
    );
    assert.deepEqual(
      await changed(
        { anything: { b: 0, a: 100 }, count: 5, tags: ["a", "b", "c"] },
        {
          $min: { "body.anything": { b: 100, a: 0 } },
          $max: { "body.count": 3 },
          $pop: { "body.tags": -1 },
        },
      ),
      { anything: { b: 100, a: 0 }, count: 5, tags: ["b", "c"] },
    );
    assert.deepEqual(
      await changed(
        { count: 6, anything: [1, [1], { n: 1 }, { n: 2 }, 2] },
        {
          $bit: { "body.count": { and: 3, or: 8 } },
          $pull: { "body.anything": { n: { $gte: 2 } } },
        },
      ),
      { count: 10, anything: [1, [1], { n: 1 }, 2] },
    );
    assert.deepEqual(
      (
        await changed(
          { anything: [1, [1], 1] },
          { $pull: { "body.anything": 1 } },
        )
      ).anything,
      [[1]],
    );
    // A field renamed keeps its value; one that is not there is left alone,
    // wherever it was to go.
    assert.deepEqual(
      await changed(
        { name: "ada", count: 5 },
        { $rename: { "body.name": "body.anything.was" } },
      ),
      { count: 5, anything: { was: "ada" } },
    );
    assert.deepEqual(
      await changed(
        { name: "ada" },
        { $rename: { "body.when": "body.name.x" } },
      ),
      { name: "ada" },
    );
    // Taking a field out of a list's member leaves the list its length.
    assert.deepEqual(
      (await changed({ tags: ["a", "b"] }, { $unset: { "body.tags.0": "" } }))
        .tags,
      [null, "b"],
    );
  });
  it("changes nothing for an update of only what the schema does not declare", async () => {
    const statements = holding(row());
    const result = await write({
      store,
      query: { "headers.id": "some-id", "body.items.id": "a" },
      data: { "body.items.$.undeclared": 1 },
    });
    assert.deepEqual(result, row());
    assert.equal(statements.length, 5);
  });
  it("renames nothing inside a list, and writes no field every object has", async () => {
    for (const data of [
      { $rename: { "body.items.0.id": "body.items.0.n" } },
      { $rename: { "body.name": "body.items.0.id" } },
      { $set: { "body.anything.constructor.x": 1 } },
      { $set: { "body.anything.__proto__": { x: 1 } } },
      { $bit: { "body.count": { toString: 1 } } },
      // A position written two ways, and one far past the end.
      { $set: { "body.tags.01": "x" } },
      { $set: { "body.tags.4294967294": "x" } },
    ]) {
      const statements = holding({
        ...row(),
        body: { ...row().body, tags: ["a"] },
      });
      await assert.rejects(
        write({ store, query: { "headers.id": "some-id" }, data }),
        (error) => error.statusCode == 400,
        JSON.stringify(data),
      );
      assert.ok(
        !statements.texts.some((text) =>
          /^\s*(UPDATE|INSERT INTO "s"\.views\b)/.test(text),
        ),
      );
    }
    assert.equal({}.x, undefined);
  });
  it("refuses the positional operator after a condition that excludes", async () => {
    // On a field of the members too.
    const statements = holding(row());
    await assert.rejects(
      write({
        store,
        query: { "headers.id": "some-id", "body.items.n": { $ne: 3 } },
        data: { "body.items.$.id": "x" },
      }),
      (error) => error.statusCode == 400,
    );
    assert.equal(statements.length, 4);
    // A field of an object may be named like a position written oddly.
    holding({
      headers: { id: "some-id" },
      body: { anything: { "01": "old" } },
    });
    const named = await write({
      store,
      query: { "headers.id": "some-id" },
      data: { "body.anything.01": "new" },
    });
    assert.deepEqual(named.body.anything, { "01": "new" });
    for (const condition of [
      { $ne: "z" },
      { $nin: ["z"] },
      { $not: { $eq: "z" } },
    ]) {
      const statements = holding({
        headers: { id: "some-id" },
        body: { tags: ["a", "b"] },
      });
      await assert.rejects(
        write({
          store,
          query: { "headers.id": "some-id", "body.tags": condition },
          data: { "body.tags.$": "x" },
        }),
        (error) => error.statusCode == 400,
      );
      assert.equal(statements.length, 4);
    }
  });
  it("refuses before it locks or writes anything", async () => {
    for (const [query, data, arrayFilters] of [
      [{}, { "body.name": "x" }],
      [{ "headers.id": "some-id" }, { "body.count": "many" }],
      // An operator that isn't one, and forms the executor would get wrong.
      [{ "headers.id": "some-id" }, { $foo: { "body.name": "x" } }],
      [
        { "headers.id": "some-id" },
        { $currentDate: { "body.when": { $type: "timestamp" } } },
      ],
      [{ "headers.id": "some-id" }, { $pullAll: { "body.tags": "a" } }],
      [{ "headers.id": "some-id" }, { $pop: { "body.tags": 2 } }],
      [{ "headers.id": "some-id" }, { $inc: { "body.anything": "1" } }],
      [
        { "headers.id": "some-id" },
        { $bit: { "body.count": { or: 2 ** 31 } } },
      ],
      [
        { "headers.id": "some-id" },
        { "body.name": "a", $setOnInsert: { "body.name": "b" } },
      ],
      [
        { "headers.id": "some-id" },
        {
          $rename: { "body.anything": "body.name" },
          $setOnInsert: { "body.name": "b" },
        },
      ],
      [
        { "headers.id": "some-id" },
        { $addToSet: { "body.tags": { $each: ["b"], $sort: 1 } } },
      ],
      [
        { "headers.id": "some-id" },
        { $push: { "body.items": { $each: [], $sort: { n: 2 } } } },
      ],
      [{ "headers.id": "some-id" }, { $push: { "body.tags": { $slice: 1 } } }],
      // Two paths, one inside the other as written, whatever the list holds.
      [
        { "headers.id": "some-id" },
        {
          $push: { "body.items": { id: "c", n: 0 } },
          $set: { "body.items.$[].n": 1 },
        },
      ],
      [
        { "headers.id": "some-id" },
        { $push: { "body.tags": { $each: [], $sort: [1] } } },
      ],
      // Array filters: a clause with no name, two for one name, one unused,
      // and a name with none.
      ...[
        [{ "e.n": { $gte: 0 }, $or: [{ "e.id": "b" }] }],
        [{ $or: [{ "e.id": "b" }] }],
        [{ "e.id": "a" }, { "e.n": 1 }],
        [{ "e.id": "a" }, { "f.id": "a" }],
        [{ "f.id": "a" }],
        [{ $or: [{ "e.id": "b" }], "e.n": { $gte: 0 } }],
        [],
      ].map((arrayFilters) => [
        { "headers.id": "some-id" },
        { $inc: { "body.items.$[e].n": 1 } },
        arrayFilters,
      ]),
      [
        { "headers.id": "some-id" },
        { "body.items.$[e].n": 2 },
        [{ "e.missing": 1 }],
      ],
    ].map(([query, data, arrayFilters]) => [query, data, arrayFilters])) {
      const statements = holding(row());
      await assert.rejects(
        write({ store, query, data, arrayFilters }),
        (error) => error.statusCode == 400,
        JSON.stringify(data),
      );
      assert.equal(statements.length, 0);
    }
    for (const data of [
      { $inc: { "body.name": 1 } },
      { "headers.id": "another" },
      { $set: { "body.count": 1 }, $inc: { "body.count": 1 } },
    ]) {
      const statements = holding(row());
      await assert.rejects(
        write({ store, query: { "headers.id": "some-id" }, data }),
        (error) => error.statusCode == 400,
      );
      // Never written.
      assert.ok(
        !statements.texts.some((text) =>
          /^\s*(UPDATE|INSERT INTO "s"\.views\b)/.test(text),
        ),
      );
    }
  });
});

describe("PostgreSQL view store search", () => {
  const strings = '"s".view_strings';
  const indexes = [
    [{ "body.name": "text", "body.owner.id": "text", "body.count": 1 }],
    [{ "body.about": "text" }, { weights: { "body.about": 3 } }],
  ];
  const searching = (text) => {
    const { parameter, values } = translate({ schema });
    const found = search({
      store: { search: declared({ indexes, strings }) },
      text,
      parameter,
    });
    return { match: found.match, rank: found.rank(), values };
  };

  it("takes its fields and weights from the text indexes a view declares", () => {
    const { fields } = declared({ indexes, strings });
    assert.deepEqual(
      fields.map(({ path, weight, partial }) => [path, weight, partial]),
      [
        ["body.name", 1, true],
        // An id is matched whole.
        ["body.owner.id", 1, false],
        ["body.about", 3, true],
      ],
    );
    assert.deepEqual(declared({ strings }).fields, []);
    for (const bad of [
      [[{ "body.items.0": "text" }]],
      [[{ "body..name": "text" }]],
      [[{ "body.name": "text" }, { weights: { "body.name": 0 } }]],
      [[{ "body.name": "text" }, { weights: { "body.name": 0.5 } }]],
      [[{ "body.name": "text" }, { weights: { "body.name": 100000 } }]],
      [[{ "body.name": "text" }, { weights: { "body.name": "2" } }]],
      [[{ "body.name": "text" }, { weights: { "body.nmae": 2 } }]],
      [[{ "body.name": "text" }, { weights: [] }]],
      [[{ "body.name": 1 }, { weights: { "body.name": 2 } }]],
    ])
      assert.throws(() => declared({ indexes: bad, strings }), TypeError);
  });
  it("keeps the text searched for, and a field's own name, out of the statement", () => {
    const hostile = `x' OR 1=1; --`;
    const { match, rank, values } = searching(`${hostile} "${hostile}" -y`);
    assert.ok(!`${match}${rank}`.includes("1=1"));
    assert.ok(values.includes(hostile));
    const named = declared({
      indexes: [[{ "body.it's": "text" }]],
      strings,
    });
    assert.ok(named.vector.includes(`'lax $."body"."it''s"[*]'::jsonpath`));
  });
  it("refuses a search of a view with no text, and an index it cannot make", async () => {
    refused(() =>
      search({
        store: { search: declared({ strings }) },
        text: "x",
        parameter: () => "$1",
      }),
    );
    for (const indexes of [
      [[{ "body.name": 1 }, { background: true }]],
      [[{ "body.name": "text" }, { default_language: "french" }]],
      [[{ "body.name": 1 }, { unique: 1 }]],
      [[{ "body.name": 1 }, { unique: true, sparse: "false" }]],
      [[{ "body.name": 1 }, { unique: true, partialFilterExpression: [] }]],
    ])
      await assert.rejects(
        createStore({ database: {}, namespace: "s", schema: {}, indexes }),
        (error) => error instanceof TypeError && /index/.test(error.message),
      );
  });
});

describe("PostgreSQL view store unique indexes", () => {
  const made = (indexes) => unique({ indexes, schema, within: '"s"' });

  it("makes one for each index declared unique, and nothing for any other", () => {
    const { indexes, functions } = made([
      [{ "body.name": 1 }],
      [{ "body.name": 1 }, { unique: false }],
      [{ "body.name": 1, "body.nested.a": -1 }, { unique: true }],
      [{ "body.count": 1 }, { unique: true, sparse: true }],
    ]);
    assert.equal(functions.size, 0);
    assert.deepEqual(
      [...indexes.values()],
      [
        `((coalesce(doc #> ARRAY['body', 'name'], 'null'::jsonb)), (coalesce(doc #> ARRAY['body', 'nested', 'a'], 'null'::jsonb)))`,
        `((coalesce(doc #> ARRAY['body', 'count'], 'null'::jsonb))) WHERE doc #> ARRAY['body', 'count'] IS NOT NULL`,
      ],
    );
    assert.ok([...indexes.keys()].every((name) => /^views_unique_/.test(name)));
  });
  it("writes a condition's values into it, and a field's own name, as text", () => {
    const hostile = `x' OR 1=1; --`;
    const { indexes, functions } = made([
      [
        { "body.it's": 1 },
        {
          unique: true,
          partialFilterExpression: {
            "body.anything": { $in: [hostile, "$2"] },
          },
        },
      ],
    ]);
    const [[name, body]] = [...functions];
    assert.ok(body.includes(`x'' OR 1=1; --`));
    assert.ok(!/\$\d+::/.test(body.replaceAll(`"$2"`, "")));
    const [on] = [...indexes.values()];
    assert.ok(on.includes(`ARRAY['body', 'it''s']`));
    assert.ok(on.endsWith(` WHERE "s".${name}(doc)`));
  });
  it("refuses a unique index it cannot keep", () => {
    for (const indexes of [
      [[{}, { unique: true }]],
      [[{ "body.name": "text" }, { unique: true }]],
      // Each member of a list would have to be told apart.
      [[{ "body.tags": 1 }, { unique: true }]],
      [[{ "body.items.id": 1 }, { unique: true }]],
      [[{ "body.items.0": 1 }, { unique: true }]],
      [[{ "body..name": 1 }, { unique: true }]],
      [
        [
          { "body.name": 1 },
          { unique: true, sparse: true, partialFilterExpression: {} },
        ],
      ],
      [
        [
          { "body.name": 1 },
          { unique: true, partialFilterExpression: { "headers.id": "a" } },
        ],
      ],
      [
        [
          { "body.name": 1 },
          {
            unique: true,
            partialFilterExpression: { "body.count": { $near: 1 } },
          },
        ],
      ],
      [
        [
          { "body.name": 1 },
          {
            unique: true,
            partialFilterExpression: { $or: [{ "headers.id": "a" }] },
          },
        ],
      ],
    ])
      assert.throws(() => made(indexes), TypeError);
  });
});

describe("PostgreSQL view store vectors and keyset cursors", () => {
  it("extracts vector schema columns and validates dimensions and metrics", () => {
    const vecSchema = typed({
      name: String,
      embedding: { type: "vector", dimensions: 3, metric: "cosine" },
    });
    assert.equal(vecSchema.vectors.length, 1);
    const [col] = vecSchema.vectors;
    assert.equal(col.path, "body.embedding");
    assert.equal(col.dimensions, 3);
    assert.equal(col.metric, "cosine");
    assert.equal(col.operator, "<=>");
    assert.equal(col.opClass, "vector_cosine_ops");

    assert.throws(
      () => typed({ embedding: { type: "vector", dimensions: 0 } }),
      TypeError,
    );
    assert.throws(
      () =>
        typed({
          embedding: { type: "vector", dimensions: 3, metric: "invalid" },
        }),
      TypeError,
    );
  });

  it("translates keyset cursor predicates for mixed ASC/DESC sorts", () => {
    const tr = translate({ schema });
    const clause = tr.afterCursor({
      sort: { "body.count": -1, "body.name": 1 },
      cursor: { s: "", k: [42, "ada"], id: "row-1" },
    });
    assert.ok(clause.includes("doc #>"));
    assert.ok(clause.includes("id >"));
    assert.ok(tr.values.includes("row-1"));
  });
});
