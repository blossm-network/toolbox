import assert from "node:assert/strict";
import { validateEventStoreSchema, validateViewStoreSchema } from "../index.js";

const one = (errors, pattern) => {
  assert.equal(errors.length, 1, JSON.stringify(errors));
  assert.match(errors[0], pattern);
};

describe("Static PostgreSQL store schema checks", () => {
  const ok = {
    name: "String",
    count: { type: "Number", default: 0 },
    flags: ["Boolean"],
    when: Date,
    any: "Mixed",
    raw: "Object",
    device: { type: { type: "String" }, platform: "String" },
    members: [{ root: "String", roles: ["String"] }],
    nested: { type: { a: "String" }, default: undefined },
    list: { type: ["String"], default: [[1]] },
    open: [],
  };

  it("passes every type a row keeps as JSON", () => {
    assert.deepEqual(validateEventStoreSchema(ok), []);
    assert.deepEqual(validateEventStoreSchema(undefined), []);
    assert.deepEqual(validateEventStoreSchema({}), []);
    assert.deepEqual(validateViewStoreSchema(ok, undefined), []);
  });

  it("refuses a schema that is not a map", () => {
    for (const schema of [[], "String", 1])
      one(validateEventStoreSchema(schema), /schema must be a map/);
  });

  it("refuses an array of arrays wherever it is", () => {
    one(
      validateEventStoreSchema({ grid: [["Number"]] }),
      /at grid: array of arrays/,
    );
    one(
      validateEventStoreSchema({ a: { type: [["Number"]] } }),
      /at a: array of arrays/,
    );
    one(
      validateViewStoreSchema({ a: { b: [{ c: [["String"]] }] } }),
      /at a\.b\.\$\.c: array of arrays/,
    );
  });

  it("refuses a type JSON cannot keep, with every one named", () => {
    const errors = validateEventStoreSchema({
      id: "ObjectId",
      bytes: { type: "Buffer" },
      big: ["BigInt"],
      deep: { map: "Map" },
      blank: null,
      fn: Buffer,
    });
    assert.equal(errors.length, 6);
    assert.match(errors[0], /at id: ObjectId/);
    assert.match(errors[2], /at big\.\$: BigInt/);
    assert.match(errors[3], /at deep\.map: Map/);
  });

  it("takes a vector only in a view store, within its limits", () => {
    const vector = { type: "vector", dimensions: 3, metric: "l2" };
    assert.deepEqual(validateViewStoreSchema({ v: vector }), []);
    assert.deepEqual(
      validateViewStoreSchema({ v: { type: "vector", dimensions: 2000 } }),
      [],
    );
    one(validateEventStoreSchema({ v: vector }), /at v: vector/);
    for (const dimensions of [0, 2001, 1.5, "3", undefined])
      one(
        validateViewStoreSchema({ v: { type: "vector", dimensions } }),
        /dimensions must be an integer between 1 and 2000/,
      );
    one(
      validateViewStoreSchema({
        v: { type: "vector", dimensions: 3, metric: "dot" },
      }),
      /metric must be one of: cosine, l2, inner_product/,
    );
  });

  it("checks a text index's weights and every index's paths", () => {
    assert.deepEqual(
      validateViewStoreSchema({}, [
        [{ name: "text", "tags.label": "text" }, { weights: { name: 2 } }],
        [{ created: -1, name: 1 }, { unique: true }],
      ]),
      [],
    );
    assert.deepEqual(validateViewStoreSchema({}, []), []);
    one(
      validateViewStoreSchema({}, [
        [{ name: "text" }, { weights: { other: 2 } }],
      ]),
      /weights are for its own text fields/,
    );
    one(
      validateViewStoreSchema({}, [
        [{ name: 1, title: "text" }, { weights: { name: 2 } }],
      ]),
      /weights are for its own text fields/,
    );
    for (const weight of [0, 100000, 1.5, "2"])
      one(
        validateViewStoreSchema({}, [
          [{ name: "text" }, { weights: { name: weight } }],
        ]),
        /whole number from 1 to 99,999/,
      );
    for (const path of ["items.0.name", "a..b", ""])
      one(
        validateViewStoreSchema({}, [[{ [path]: "text" }]]),
        /an index can't be on/,
      );
    one(
      validateViewStoreSchema({}, [[{ name: "2dsphere" }]]),
      /can't be on "name"/,
    );
    one(validateViewStoreSchema({}, {}), /indexes must be a list/);
    one(
      validateViewStoreSchema({}, [{ name: 1 }]),
      /must be a list of the fields/,
    );
  });
});
