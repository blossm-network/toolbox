import assert from "node:assert/strict";
import validator, {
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
});
