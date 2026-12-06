import assert from "node:assert/strict";
import typed from "../src/schema.js";
import translate from "../src/query.js";

const schema = typed({
  name: String,
  count: { type: Number, default: 0 },
  when: Date,
  active: Boolean,
  tags: [String],
  items: [{ id: String, n: Number }],
  nested: { a: String },
  anything: Object,
});

describe("PostgreSQL view store schema", () => {
  it("types a field of the body and says whether one value can be there", () => {
    for (const [path, kind, single] of [
      ["name", "string", true],
      ["count", "number", true],
      ["when", "date", true],
      ["active", "boolean", true],
      ["nested.a", "string", true],
      ["tags", "string", false],
      ["items.n", "number", false],
      ["items.0.n", "number", false],
      ["anything", undefined, false],
      ["undeclared", undefined, false],
    ]) {
      const field = schema.field(path);
      assert.equal(field.kind, kind, path);
      assert.equal(field.single, single, path);
    }
  });
  it("casts what a field is compared with, and refuses what cannot be", () => {
    assert.equal(schema.field("count").cast("5"), 5);
    assert.equal(schema.field("name").cast(5), "5");
    assert.equal(schema.field("active").cast("true"), true);
    assert.equal(schema.field("items.n").cast("2"), 2);
    assert.equal(schema.field("tags").cast(3), "3");
    assert.equal(schema.field("count").cast(null), null);
    assert.deepEqual(schema.field("undeclared").cast("5"), "5");
    assert.equal(
      schema.field("when").cast("2026-01-02T03:04:05.006Z").toISOString(),
      "2026-01-02T03:04:05.006Z",
    );
    assert.throws(
      () => schema.field("count").cast("many"),
      (error) => error.statusCode == 400,
    );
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
  it("keeps every value out of the statement", () => {
    const { where, order, values } = translate({ schema });
    const hostile = `'; DROP TABLE views; --`;
    const text =
      where({
        [`body.${hostile}`]: hostile,
        "body.name": { $regex: hostile, $in: [hostile] },
      }) + order({ "body.name": 1 });
    assert.equal(text.includes("DROP"), false);
    assert.equal(
      values.some((value) => `${value}`.includes("DROP")),
      true,
    );
    // A sort path is written into the statement, quoted.
    assert.match(
      translate({ schema }).order({ "body.a'b": -1 }),
      /'\{"body","a''b"\}' DESC NULLS LAST, id ASC$/,
    );
  });
  it("refuses a range against something with no order", () => {
    for (const bound of [null, { a: 1 }, [1]])
      assert.throws(
        () => translate({ schema }).where({ "body.anything": { $gt: bound } }),
        (error) => error.statusCode == 400,
      );
  });
});
