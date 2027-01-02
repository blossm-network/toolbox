import assert from "node:assert/strict";
import validator, {
  PAYLOAD_VALIDATORS,
  hasRuleOptions,
  toJsonSchema,
  payloadToJsonSchema,
  mongooseSchemaToJsonSchema,
} from "../index.js";

describe("Validator JSON Schema 2020-12 conversion", () => {
  it("maps validator rules to JSON Schema without mutating input", () => {
    const rules = Object.freeze({
      email: "email",
      id: { type: "uuid", description: "Account id" },
      tags: { type: "stringArray", optional: true },
      age: { type: "positiveNumber", min: 18, max: 120, optional: true },
    });
    const schema = payloadToJsonSchema(rules);
    assert.deepEqual(schema, {
      type: "object",
      properties: {
        email: { type: "string", format: "email" },
        id: { type: "string", format: "uuid", description: "Account id" },
        tags: { type: "array", items: { type: "string" } },
        age: {
          type: "number",
          exclusiveMinimum: 0,
          minimum: 18,
          maximum: 120,
        },
      },
      required: ["email", "id"],
      additionalProperties: false,
    });
    assert.equal(validator.toJsonSchema, toJsonSchema);
  });

  it("maps Mongoose schemas including vectors and nested objects with a child named type", () => {
    const input = Object.freeze({
      name: { type: "String", required: true },
      device: Object.freeze({
        ip: "String",
        type: Object.freeze({ type: "String" }),
      }),
      embedding: Object.freeze({
        type: "vector",
        dimensions: 1536,
        metric: "cosine",
      }),
      tags: ["String"],
    });
    const schema = mongooseSchemaToJsonSchema(input);
    assert.deepEqual(schema, {
      type: "object",
      properties: {
        name: { type: "string" },
        device: {
          type: "object",
          properties: {
            ip: { type: "string" },
            type: { type: "string" },
          },
          additionalProperties: false,
        },
        embedding: {
          type: "array",
          items: { type: "number" },
          minItems: 1536,
          maxItems: 1536,
        },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["name"],
      additionalProperties: false,
    });
  });

  it("names every validator of one JSON value, and no other export", () => {
    const excluded = [
      "findError",
      "findErrorInArray",
      "toJsonSchema",
      "payloadToJsonSchema",
      "mongooseSchemaToJsonSchema",
      "PAYLOAD_VALIDATORS",
      "hasRuleOptions",
      "fn",
      "fnArray",
      "numbersEqual",
      "numberRange",
      "scheduleIntervalRange",
      "dayTimeRange",
    ];
    assert.deepEqual(
      [...PAYLOAD_VALIDATORS].sort(),
      Object.keys(validator)
        .filter((name) => !excluded.includes(name))
        .sort(),
    );
    assert.ok(PAYLOAD_VALIDATORS.has("object"));
    for (const name of PAYLOAD_VALIDATORS) {
      assert.equal(typeof validator[name], "function", name);
      assert.notDeepEqual(toJsonSchema(name), {}, name);
    }
    assert.equal(validator.PAYLOAD_VALIDATORS, PAYLOAD_VALIDATORS);
    assert.equal(validator.hasRuleOptions, hasRuleOptions);
  });

  it("tells a validator with options from a map with a field named type", () => {
    for (const rule of [
      { type: "string" },
      { type: "uuid", optional: true, title: "id", description: "An id" },
      { type: "string", in: ["a"], is: "a", enum: ["a"], default: "a" },
      { type: "number", min: 0, max: 1, nullable: true, required: false },
      { type: "string", minLength: 1, maxLength: 2, pattern: "^a$" },
      { type: "object", properties: { type: "string" } },
      { type: ["string"] },
      { type: [{ type: "string", name: "string" }], optional: true },
    ])
      assert.equal(hasRuleOptions(rule), true, JSON.stringify(rule));
    for (const rule of [
      { type: "string", name: "string" },
      { type: { type: "string" } },
      { type: "array" },
      { type: "fn" },
      { type: "numberRange" },
      { type: [] },
      { type: ["string", "number"] },
      { name: "string" },
      {},
      ["string"],
      "string",
      null,
      undefined,
    ])
      assert.equal(hasRuleOptions(rule), false, JSON.stringify(rule));
  });

  it("maps in to enum and a literal is to const", () => {
    assert.deepEqual(
      payloadToJsonSchema({
        role: { type: "string", in: ["admin", "member"] },
        roles: { type: ["string"], in: ["admin"] },
        tags: { type: "stringArray", in: ["a", "b"] },
        each: [{ type: "string", in: ["a"] }],
        kind: { type: "string", is: "fixed" },
        off: { type: "boolean", is: false },
        zero: { type: "number", is: 0 },
        network: { type: "domain", is: "$network" },
      }).properties,
      {
        role: { type: "string", enum: ["admin", "member"] },
        roles: { type: "array", items: { type: "string", enum: ["admin"] } },
        tags: { type: "array", items: { type: "string", enum: ["a", "b"] } },
        each: { type: "array", items: { type: "string", enum: ["a"] } },
        kind: { type: "string", const: "fixed" },
        off: { type: "boolean", const: false },
        zero: { type: "number", const: 0 },
        network: { type: "string", format: "hostname" },
      },
    );
  });

  it("does not require a field that has a default", () => {
    assert.deepEqual(
      payloadToJsonSchema({
        value: { type: "string", default: "0" },
        off: { type: "boolean", default: false },
        name: "string",
      }),
      {
        type: "object",
        properties: {
          value: { type: "string", default: "0" },
          off: { type: "boolean", default: false },
          name: { type: "string" },
        },
        required: ["name"],
        additionalProperties: false,
      },
    );
  });

  it("keeps maps and list items that have a field named type as objects", () => {
    const device = {
      type: "object",
      properties: { type: { type: "string" }, name: { type: "string" } },
      required: ["type", "name"],
      additionalProperties: false,
    };
    assert.deepEqual(
      payloadToJsonSchema({
        device: { type: "string", name: "string" },
        devices: [{ type: "string", name: "string" }],
        listed: { type: [{ type: "string", name: "string" }], optional: true },
        only: { type: "object", properties: { type: "string" } },
      }),
      {
        type: "object",
        properties: {
          device,
          devices: { type: "array", items: device },
          listed: { type: "array", items: device },
          only: {
            type: "object",
            properties: { type: { type: "string" } },
            required: ["type"],
            additionalProperties: false,
          },
        },
        required: ["device", "devices", "only"],
        additionalProperties: false,
      },
    );
  });

  it("maps an object payload or field to any object", () => {
    const any = { type: "object", additionalProperties: true };
    assert.deepEqual(payloadToJsonSchema("object"), any);
    assert.deepEqual(
      payloadToJsonSchema({
        bare: "object",
        ruled: { type: "object", optional: true },
      }).properties,
      { bare: any, ruled: any },
    );
  });
});
