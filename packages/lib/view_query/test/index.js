import assert from "node:assert/strict";

import {
  query,
  sort,
  text,
  under,
  parallel,
  arrayFilters,
  limits,
} from "../index.js";

const refused = (fn, pattern) =>
  assert.throws(fn, (error) => {
    assert.equal(error.statusCode, 400);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });

describe("View query", () => {
  it("accepts every supported condition", () => {
    const accepted = {
      name: "some-name",
      count: 3,
      on: true,
      none: null,
      when: new Date(0),
      "nested.path.0.name": "some-name",
      whole: { a: 1, b: [1, { c: 2 }] },
      list: [1, 2],
      range: { $gt: 1, $gte: 1, $lt: 9, $lte: 9, $ne: 5, $eq: 4 },
      among: { $in: ["a", null], $nin: [{ a: 1 }] },
      every: { $all: ["a", "b"], $size: 2 },
      there: { $exists: true, $type: ["string", "null"] },
      like: { $regex: "^some", $options: "im" },
      odd: { $mod: [2, 1] },
      not: { $not: { $gt: 3 } },
      items: { $elemMatch: { id: "some-id", n: { $gt: 1 } } },
      scalars: { $elemMatch: { $gt: 1, $lt: 5 } },
      $and: [{ a: 1 }, { $or: [{ b: 2 }, { $nor: [{ c: 3 }] }] }],
    };
    assert.deepEqual(query(accepted), accepted);
    assert.deepEqual(query(undefined), {});
  });
  it("reads an operator's own argument from its text form", () => {
    assert.deepEqual(
      query({
        a: { $exists: "false", $size: "2", $mod: ["2", "1"] },
        b: { $elemMatch: { c: { $not: { $exists: "true" } } } },
        // Compared with a field, so left for the adapter to cast.
        d: "3",
        e: { $gt: "3" },
      }),
      {
        a: { $exists: false, $size: 2, $mod: [2, 1] },
        b: { $elemMatch: { c: { $not: { $exists: true } } } },
        d: "3",
        e: { $gt: "3" },
      },
    );
  });
  it("refuses an operator it does not know, wherever it is", () => {
    for (const bad of [
      { $where: "sleep(1000)" },
      { $expr: { $gt: ["$a", 1] } },
      { $text: { $search: "a" } },
      { a: { $near: [0, 0] } },
      { a: { $bitsAllSet: 1 } },
      { a: { $not: { $where: "x" } } },
      { a: { $elemMatch: { $jsonSchema: {} } } },
      { $or: [{ a: { $function: {} } }] },
      { a: { $in: [{ $gt: 1 }] } },
      { a: { b: { $gt: 1 } } },
    ])
      refused(() => query(bad));
  });
  it("refuses a field that could reach outside the document", () => {
    for (const field of [
      "__proto__",
      "a.constructor",
      "a.prototype.b",
      "a..b",
      "",
      "a.$b",
      "a".repeat(limits.path + 1),
    ])
      refused(() => query({ [field]: 1 }), /can't be queried/);
    refused(() => query({ a: { constructor: 1 } }));
  });
  it("refuses a malformed condition", () => {
    for (const bad of [
      { a: { $gt: 1, b: 2 } },
      { a: { $in: "a" } },
      { a: { $exists: "yes" } },
      { a: { $size: -1 } },
      { a: { $mod: [0, 1] } },
      { a: { $type: "decimal" } },
      { a: { $regex: /a/ } },
      { a: /a/ },
      { a: { $regex: "a", $options: "g" } },
      { a: { $regex: "a", $options: "ii" } },
      { a: { $options: "i" } },
      { a: { $not: 3 } },
      { a: { $not: { b: 1 } } },
      { $and: [] },
      { $or: { a: 1 } },
      { a: Number.NaN },
      { a: undefined },
      { a: () => {} },
      { a: new Date("not a date") },
      { a: new Map() },
      [],
      "a",
    ])
      refused(() => query(bad));
  });
  it("refuses a query past its sizes", () => {
    const deep = {};
    let at = deep;
    for (let i = 0; i <= limits.depth; i++) at = at.a = {};
    refused(() => query({ a: deep }), /nested/);
    refused(
      () => query({ a: { $in: Array(limits.members + 1).fill(1) } }),
      /at most/,
    );
    refused(
      () => query({ a: { $regex: "a".repeat(limits.regex + 1) } }),
      /at most/,
    );
    refused(
      () =>
        query({
          $or: Array.from({ length: limits.nodes }, (_, i) => ({ a: i })),
        }),
      /too many/,
    );
    refused(() => query({ a: "a".repeat(limits.bytes) }), /too large/);
  });
  it("reads a sort's directions and refuses anything else", () => {
    assert.deepEqual(sort({ a: "1", "b.c": -1, d: "-1" }), {
      a: 1,
      "b.c": -1,
      d: -1,
    });
    assert.equal(sort(undefined), undefined);
    for (const bad of [
      { a: 2 },
      { a: "asc" },
      { a: { $meta: "textScore" } },
      { $natural: 1 },
      { __proto__: null, constructor: 1 },
      "a",
      Object.fromEntries(
        Array.from({ length: limits.sortKeys + 1 }, (_, i) => [`a${i}`, 1]),
      ),
    ])
      refused(() => sort(bad));
  });
  it("places fields under a prefix, through and/or and not into an element", () => {
    assert.deepEqual(
      under("body", {
        a: 1,
        $or: [{ b: 2 }, { $and: [{ "c.d": 3 }] }],
        e: { $elemMatch: { f: 4 } },
      }),
      {
        "body.a": 1,
        $or: [{ "body.b": 2 }, { $and: [{ "body.c.d": 3 }] }],
        "body.e": { $elemMatch: { f: 4 } },
      },
    );
    assert.deepEqual(under("body", { a: 1, "b.c": -1 }), {
      "body.a": 1,
      "body.b.c": -1,
    });
  });
  it("bounds how many rows a stream hands on at once", () => {
    assert.equal(parallel("10"), 10);
    assert.equal(parallel(undefined), undefined);
    for (const bad of [0, "0", limits.parallel + 1, "many", 1.5])
      refused(() => parallel(bad));
  });
  it("refuses anything that is not an object or a list as JSON has them", () => {
    for (const bad of [
      /x/,
      new Map(),
      Promise.resolve(),
      new (class Query {})(),
      { a: { $elemMatch: /x/ } },
      { a: { $not: new Map() } },
      { a: Array(1e9) },
      { a: { $in: Array(5) } },
      { a: { $mod: Array(2) } },
      { a: { $type: Array(2) } },
      { $or: Array(3) },
      { a: Object.assign(Array(3), { 0: 1, 2: 3 }) },
    ])
      refused(() => query(bad));
    refused(() => sort(new Map()));
    assert.deepEqual(query(Object.assign(Object.create(null), { a: 1 })), {
      a: 1,
    });
  });
  it("refuses text no store can hold", () => {
    for (const bad of ["a\0b", "\ud800"]) {
      refused(() => query({ a: bad }));
      refused(() => query({ a: { $in: [bad] } }));
      refused(() => query({ a: { b: [bad] } }));
      refused(() => query({ a: { [bad]: 1 } }));
      refused(() => query({ [bad]: 1 }));
      refused(() => query({ a: { $regex: bad } }));
      refused(() => sort({ [bad]: 1 }));
      refused(() => text(bad));
    }
    assert.deepEqual(query({ a: "\ud83d\ude00" }), { a: "\ud83d\ude00" });
  });
  it("holds an update's array filters to the same grammar", () => {
    assert.deepEqual(arrayFilters([{ "e.id": "a" }, { f: { $gt: "1" } }]), [
      { "e.id": "a" },
      { f: { $gt: "1" } },
    ]);
    assert.equal(arrayFilters(undefined), undefined);
    for (const bad of [
      "e",
      [{ $where: "true" }],
      [{ e: { $bitsAllSet: 1 } }],
      Array(limits.arrayFilters + 1).fill({ e: 1 }),
      Array(2),
    ])
      refused(() => arrayFilters(bad));
  });
  it("accepts a search of a bounded length", () => {
    assert.equal(text("some search"), "some search");
    assert.equal(text(undefined), undefined);
    for (const bad of ["", "a".repeat(limits.text + 1), { $search: "a" }, 3])
      refused(() => text(bad));
  });
});
