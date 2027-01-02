import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = async (payload, file = "validate.js") => {
  const source = readFileSync(
    new URL(`../src/command/deploy/src/${file}`, import.meta.url),
    "utf8",
  )
    .replace(
      '"@blossm/validator"',
      JSON.stringify(
        new URL("../../../lib/validator/index.js", import.meta.url).href,
      ),
    )
    .replace(
      /import config from .*?;/,
      `const config = ${JSON.stringify({ payload })};`,
    );
  return (
    await import(
      `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
    )
  ).default;
};
// The 409 a failed validation answers with, and where it failed.
const rejects = (fn, path) =>
  assert.throws(fn, (error) => {
    const { statusCode, info } = error.toJSON();
    assert.equal(statusCode, 409);
    assert.ok(
      info.errors[0].path == path || info.errors[0].path.startsWith(`${path}.`),
      info.errors[0].path,
    );
    return true;
  });

describe("Generated command literal constraints", function () {
  for (const [type, literal, other] of [
    ["boolean", false, true],
    ["number", 0, 1],
    ["string", "", "other"],
  ]) {
    for (const array of [false, true]) {
      it(`enforces ${type} ${JSON.stringify(literal)} in ${
        array ? "array items" : "scalars"
      }`, async () => {
        const shape = { type, is: literal };
        const validate = await load({
          value: array ? { type: [shape] } : shape,
        });
        assert.doesNotThrow(() =>
          validate({ value: array ? [literal] : literal }),
        );
        assert.throws(() => validate({ value: array ? [other] : other }));
      });
    }
  }
  for (const array of [false, true]) {
    const payload = (value) => ({ value: array ? [value] : value });
    const schema = (shape) => ({ value: array ? { type: [shape] } : shape });
    it(`preserves truthy literals in ${array ? "array items" : "scalars"}`, async () => {
      const validate = await load(schema({ type: "string", is: "fixed" }));
      assert.doesNotThrow(() => validate(payload("fixed")));
      assert.throws(() => validate(payload("other")));
    });
    it(`preserves membership constraints in ${array ? "array items" : "scalars"}`, async () => {
      const validate = await load(
        schema({ type: "string", in: ["first", "second"] }),
      );
      assert.doesNotThrow(() => validate(payload("second")));
      assert.throws(() => validate(payload("other")));
    });
    it(`preserves network substitution in ${array ? "array items" : "scalars"}`, async () => {
      const validate = await load(schema({ type: "string", is: "$network" }));
      const context = { network: "fixture.network" };
      assert.doesNotThrow(() =>
        validate(payload(context.network), { context }),
      );
      assert.throws(() => validate(payload("other.network"), { context }));
      assert.doesNotThrow(() => validate(payload("$network")));
    });
  }
});

describe("Generated command payload validation", function () {
  // A value each validator takes, and one it doesn't.
  const values = {
    string: ["a", 1],
    number: [1, "a"],
    boolean: [true, "a"],
    object: [{}, "a"],
    stringArray: [["a"], [1]],
    numberArray: [[1], ["a"]],
    booleanArray: [[true], ["a"]],
    objectArray: [[{}], ["a"]],
    buffer: [Buffer.from("a"), "a"],
    countryCode: ["US", 1],
    password: ["abcd1234!", "short"],
    date: ["2026-01-01T00:00:00.000Z", "never"],
    name: [{ first: "a", last: "b" }, { first: 1 }],
    uuid: ["6b1c6f6e-1b0e-4c49-9d3b-0c8a1f0e8f11", "a"],
    ethAddress: ["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "a"],
    email: ["user@example.com", "a"],
    phoneNumber: ["+19195551144", "a"],
    numeric: ["1", "a"],
    imageUrl: ["https://example.com/a.png", "a"],
    domain: ["example.com", "a"],
    positiveNumber: [1, -1],
    percentRange: [1, -1],
    dayRange: [1, 7],
    dateRange: [1, 32],
    monthRange: [1, 12],
    yearRange: [2000, 1],
    location: [{ postalCode: "a", countryCode: "US" }, "a"],
    dateComponents: [{ time: 0, day: 1, month: 0, year: 2000 }, "a"],
  };

  it("has a value here for every payload validator", async () => {
    const { PAYLOAD_VALIDATORS } = await import("@blossm/validator");
    assert.deepEqual(Object.keys(values).sort(), [...PAYLOAD_VALIDATORS].sort());
  });

  for (const [type, [ok, bad]] of Object.entries(values)) {
    it(`validates ${type} as a field and as each item of a list`, async () => {
      const validate = await load({ value: type, list: [type] });
      assert.doesNotThrow(() => validate({ value: ok, list: [ok, ok] }));
      assert.doesNotThrow(() => validate({ value: ok, list: [] }));
      rejects(() => validate({ value: bad, list: [ok] }), "payload.value");
      rejects(() => validate({ value: ok, list: [ok, bad] }), "payload.list");
      rejects(() => validate({ value: ok, list: ok }), "payload.list");
      rejects(() => validate({ value: ok }), "payload.list");
    });
  }

  it("throws on a validator name that isn't a payload validator", async () => {
    for (const type of ["array", "fn", "numberRange", "findError", "strng"]) {
      for (const [rule, value] of [
        [type, "a"],
        [[type], ["a"]],
        [{ type }, { type: "a" }],
        [{ type: [type] }, ["a"]],
      ]) {
        const validate = await load({ value: rule });
        assert.throws(
          () => validate({ value }),
          (error) =>
            error.statusCode == undefined &&
            error.message.includes("unsupported validator") &&
            error.message.includes(JSON.stringify(type)),
        );
      }
    }
    for (const rule of [["string", "number"], []]) {
      const validate = await load({ value: rule });
      assert.throws(() => validate({ value: ["a"] }), /must name one item type/);
    }
  });

  it("validates list items and maps that have a field named type", async () => {
    const device = { type: "string", name: "string" };
    const validate = await load({
      device,
      devices: [device],
      listed: { type: [device], optional: true },
      only: { type: "object", properties: { type: "string" } },
    });
    const ok = { type: "mobile", name: "phone" };
    const payload = { device: ok, devices: [ok], only: { type: "a" } };
    assert.doesNotThrow(() => validate(payload));
    assert.doesNotThrow(() => validate({ ...payload, listed: [ok, ok] }));
    rejects(() => validate({ ...payload, device: "mobile" }), "payload.device");
    rejects(
      () => validate({ ...payload, device: { type: "mobile" } }),
      "payload.device.name",
    );
    rejects(
      () => validate({ ...payload, devices: [ok, { name: "phone" }] }),
      "payload.devices.type",
    );
    rejects(() => validate({ ...payload, devices: ["mobile"] }), "payload.devices");
    rejects(
      () => validate({ ...payload, listed: [{ type: 1, name: "phone" }] }),
      "payload.listed.type",
    );
    rejects(() => validate({ ...payload, only: { type: 1 } }), "payload.only.type");
  });

  it("holds in and is on validators that take no custom predicate", async () => {
    const validate = await load({
      id: { type: "uuid", in: [values.uuid[0]] },
      ids: [{ type: "uuid", in: [values.uuid[0]] }],
      mail: { type: "email", is: "user@example.com" },
      network: { type: "domain", is: "$network" },
      tags: { type: "stringArray", in: ["a", "b"] },
      roles: { type: ["string"], in: ["a", "b"], optional: true },
      count: { type: "positiveNumber", is: 1, optional: true },
    });
    const context = { network: "example.com" };
    const payload = {
      id: values.uuid[0],
      ids: [values.uuid[0]],
      mail: "user@example.com",
      network: "example.com",
      tags: ["a", "b"],
    };
    const other = "0b8f7a52-5a3f-4f0e-8c56-3b1f6c2a9d10";
    assert.doesNotThrow(() => validate(payload, { context }));
    assert.doesNotThrow(() =>
      validate({ ...payload, roles: ["b"], count: 1 }, { context }),
    );
    for (const [property, value] of [
      ["id", other],
      ["ids", [values.uuid[0], other]],
      ["mail", "other@example.com"],
      ["network", "other.example.com"],
      ["tags", ["a", "c"]],
      ["roles", ["c"]],
      ["count", 2],
    ])
      rejects(
        () => validate({ ...payload, [property]: value }, { context }),
        `payload.${property}`,
      );
  });

  it("leaves the declared payload as it was", async () => {
    const payload = {
      name: "string",
      tags: ["string"],
      nested: { type: "string", name: "string" },
      each: [{ root: "string", roles: [{ type: "string", in: ["a"] }] }],
    };
    const source = readFileSync(
      new URL("../src/command/deploy/src/validate.js", import.meta.url),
      "utf8",
    )
      .replace(
        '"@blossm/validator"',
        JSON.stringify(
          new URL("../../../lib/validator/index.js", import.meta.url).href,
        ),
      )
      .replace(
        /import config from .*?;/,
        "const config = globalThis.__validationConfig;",
      );
    const freeze = (value) => {
      if (value && typeof value == "object")
        Object.values(value).forEach(freeze);
      return Object.freeze(value);
    };
    globalThis.__validationConfig = freeze({ payload: structuredClone(payload) });
    try {
      const { default: validate } = await import(
        `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
      );
      const value = {
        name: "a",
        tags: ["a"],
        nested: { type: "a", name: "b" },
        each: [{ root: "a", roles: ["a"] }],
      };
      assert.doesNotThrow(() => validate(value));
      assert.doesNotThrow(() => validate(value));
      assert.deepEqual(globalThis.__validationConfig.payload, payload);
    } finally {
      delete globalThis.__validationConfig;
    }
  });

  it("skips a missing field that is optional or has a default", async () => {
    const validate = await load({
      note: { type: "string", optional: true },
      limit: { type: "number", default: 0 },
      name: "string",
    });
    assert.doesNotThrow(() => validate({ name: "a" }));
    assert.doesNotThrow(() => validate({ name: "a", note: null }));
    rejects(() => validate({ name: "a", note: 1 }), "payload.note");
    rejects(() => validate({}), "payload.name");
  });
});

describe("Generated command payload filling", function () {
  it("returns a payload declared as object unchanged", async () => {
    const fill = await load("object", "fill.js");
    const payload = { 0: "kept", any: { thing: true } };
    assert.equal(await fill(payload), payload);
  });
  it("fills defaults of a payload declared as a map", async () => {
    const fill = await load(
      { limit: { type: "number", default: 5 }, name: "string" },
      "fill.js",
    );
    assert.deepEqual(await fill({ name: "a" }), { name: "a", limit: 5 });
  });
});
