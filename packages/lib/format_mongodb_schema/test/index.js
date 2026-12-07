import * as chai from "chai";
import formatSchema, { hasOptions } from "../index.js";

const { expect } = chai;

describe("Format schema", () => {
  it("tells a field with options from a map with a child called type", () => {
    for (const field of [
      { type: String, unique: true },
      { type: "String" },
      { type: [String] },
      { type: { a: String }, default: {} },
    ])
      expect(hasOptions(field)).to.be.true;
    for (const field of [
      { ip: String, type: { type: String } },
      { type: { type: String } },
      { a: String },
      [{ type: String }],
      "String",
      String,
      null,
    ])
      expect(hasOptions(field)).to.be.false;
  });
  it("should format correctly", () => {
    const schema = {
      a: {
        type: { type: String },
        b: String,
      },
      c: {
        v: Number,
        b: Number,
      },
      e: { type: [{ type: { type: String } }] },
      f: [{ g: String }],
      y: String,
      b: { c: Number },
      v: { n: Number },
      d: String,
      p: [String],
      t: { type: String, unique: true },
      u: [{ g: Number }],
      g: { a: { b: Number } },
      h: { a: { b: String, c: String, d: String } },
      i: { a: { b: String, c: ["String"] } },
      j: { a: { b: { c: { d: String } } } },
      k: { type: { a: { b: { c: { d: String } } } }, default: {} },
      l: { m: String, n: [{ o: String, p: String }] },
      m: [{ q: String, type: String }],
      z: [{ x: String, type: { type: String, in: ["string", "amount"] } }],
    };
    const typeKey = "some-type-key";

    const formattedSchema = formatSchema(schema, typeKey);
    expect(formattedSchema).to.deep.equal({
      a: {
        [typeKey]: {
          type: String,
          b: String,
          _id: false,
        },
      },
      c: {
        [typeKey]: {
          v: Number,
          b: Number,
          _id: false,
        },
      },
      e: {
        [typeKey]: [{ type: String, _id: false }],
      },
      f: {
        [typeKey]: [{ g: String, _id: false }],
      },
      y: { [typeKey]: String },
      b: {
        [typeKey]: {
          c: Number,
          _id: false,
        },
      },
      v: { [typeKey]: { n: Number, _id: false } },
      d: { [typeKey]: String },
      p: { [typeKey]: [String] },
      t: { [typeKey]: String, unique: true },
      u: { [typeKey]: [{ g: Number, _id: false }] },
      g: {
        [typeKey]: { a: { b: Number, _id: false }, _id: false },
      },
      h: {
        [typeKey]: {
          a: {
            b: String,
            c: String,
            d: String,
            _id: false,
          },
          _id: false,
        },
      },
      i: {
        [typeKey]: {
          a: { b: String, c: ["String"], _id: false },
          _id: false,
        },
      },
      j: {
        [typeKey]: {
          a: {
            b: { c: { d: String, _id: false }, _id: false },
            _id: false,
          },
          _id: false,
        },
      },
      k: {
        [typeKey]: {
          a: {
            b: { c: { d: String, _id: false }, _id: false },
            _id: false,
          },
          _id: false,
        },
        default: {},
      },
      l: {
        [typeKey]: {
          m: String,
          n: [
            {
              o: String,
              p: String,
              _id: false,
            },
          ],
          _id: false,
        },
      },
      m: { [typeKey]: [{ q: String, type: String, _id: false }] },
      z: {
        [typeKey]: [{ x: String, type: String, _id: false }],
      },
    });
  });
  it("should format correctly with options", () => {
    const schema = {
      a: {
        type: { type: String },
        b: String,
      },
      c: {
        v: Number,
        b: Number,
      },
      e: { type: [{ type: { type: String } }] },
      f: [{ g: String }],
    };
    const typeKey = "some-type-key";
    const options = {
      some: "options",
      someMore: "oPtIoNs",
    };

    const formattedSchema = formatSchema(schema, typeKey, { options });
    expect(formattedSchema).to.deep.equal({
      a: {
        [typeKey]: {
          type: String,
          b: String,
          _id: false,
        },
        some: "options",
        someMore: "oPtIoNs",
      },
      c: {
        [typeKey]: {
          v: Number,
          b: Number,
          _id: false,
        },
        some: "options",
        someMore: "oPtIoNs",
      },
      e: {
        [typeKey]: [{ type: String, _id: false }],
        some: "options",
        someMore: "oPtIoNs",
      },
      f: {
        [typeKey]: [{ g: String, _id: false }],
        some: "options",
        someMore: "oPtIoNs",
      },
    });
  });
});

describe("Array descriptor options", () => {
  it("preserves validators, defaults and indexes", () => {
    const validate = (values) => values.length > 0;
    const descriptor = {
      type: [String],
      required: true,
      default: [],
      index: true,
      validate,
    };
    const result = formatSchema({ list: descriptor }, "$type");
    expect(result.list).to.deep.equal({
      $type: [String],
      required: true,
      default: [],
      index: true,
      validate,
    });
  });
  it("does not mutate the source schema", () => {
    const item = Object.freeze({ name: String });
    const items = Object.freeze([item]);
    const schema = Object.freeze({ items });
    expect(formatSchema(schema, "$type")).to.deep.equal({
      items: { $type: [{ name: String, _id: false }] },
    });
    expect(schema.items[0]).to.equal(item);
  });
});

describe("View indexes", () => {
  it("derives a view store's indexes from what a view declares", async () => {
    const { viewIndexes } = await import("../index.js");
    const assert = (await import("node:assert/strict")).default;
    assert.deepEqual(
      viewIndexes({
        indexes: [
          [{ name: "text", "owner.id": "text" }, { weights: { name: 5 } }],
          [{ email: 1 }, { unique: true }],
        ],
        sorts: [{ count: -1 }],
        context: "team",
      }),
      {
        indexes: [
          [{ "headers.context": 1 }],
          [{ "headers.context": 1, "body.count": -1 }],
          [{ "headers.groups": 1 }],
          [{ "body.name": 1 }],
          [
            {
              "body.name": "text",
              "body.owner.id": "text",
              "headers.id": "text",
            },
            { weights: { "body.name": 5 }, name: "text-search" },
          ],
          [{ "body.email": 1 }, { unique: true }],
          [{ "body.email": 1, "body.count": -1 }],
        ],
        partial: ["body.name"],
        filters: [{ "headers.groups": 1 }, { "body.email": 1 }],
        sorts: [{ "headers.context": 1, "body.count": -1 }],
      },
    );
    assert.deepEqual(viewIndexes(), {
      indexes: [[{ "headers.groups": 1 }]],
      partial: [],
      filters: [{ "headers.groups": 1 }],
      sorts: [],
    });
    // A sort is the store's to keep an index for with no context too.
    assert.deepEqual(viewIndexes({ sorts: [{ count: 1 }] }).sorts, [
      { "body.count": 1 },
    ]);
  });
});
