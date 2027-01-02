import assert from "node:assert/strict";
import { Mongoose } from "mongoose";
import transactionSchema, {
  validateCallerHmac,
  validateClaims,
} from "../index.js";

const hmac = "a1".repeat(32);
const act = (depth) =>
  depth == 0 ? undefined : { sub: "agent", act: act(depth - 1) };

describe("Transaction checks without Mongoose", () => {
  it("passes claims the schema keeps", () => {
    assert.deepEqual(
      validateClaims({
        iss: "https://f.some.network",
        aud: ["a", "b"],
        sub: "subject",
        exp: 4102444800,
        iat: 1,
        nbf: 1,
        principal: { root: "r", service: "s", network: "n" },
        act: act(4),
        scopes: ["read"],
        allowedRoots: ["root"],
        maxCost: 0,
        other: { any: "thing" },
      }),
      [],
    );
    assert.deepEqual(validateClaims(undefined), []);
    assert.deepEqual(validateCallerHmac(hmac), []);
  });

  for (const [name, claims, key] of [
    ["an ISO string exp", { exp: "9999-12-31T00:00:00.000Z" }, "exp"],
    ["a numeric string iat", { iat: "1" }, "iat"],
    ["a fractional nbf", { nbf: 1.5 }, "nbf"],
    ["act nested more than 4 deep", { act: act(5) }, "act"],
    ["act with no sub", { act: {} }, "act"],
    ["scopes that are not a list", { scopes: "read" }, "scopes"],
    ["empty scopes", { scopes: [] }, "scopes"],
    ["an empty allowed root", { allowedRoots: [""] }, "allowedRoots"],
    ["a negative maxCost", { maxCost: -1 }, "maxCost"],
    ["a string maxCost", { maxCost: "1" }, "maxCost"],
    ["a numeric audience", { aud: [1] }, "aud"],
    ["a principal that is text", { principal: "root" }, "principal"],
  ])
    it(`refuses ${name}`, () => {
      const errors = validateClaims(claims);
      assert.equal(errors.length, 1);
      assert.match(errors[0], new RegExp(`^claims\\.${key} must be `));
    });

  it("gives every error, not only the first", () => {
    assert.equal(
      validateClaims({ exp: "soon", scopes: [], maxCost: -1 }).length,
      3,
    );
    assert.deepEqual(validateClaims([]), ["claims must be a map."]);
  });

  it("refuses a caller hash that is not 64 lowercase hexadecimal characters", () => {
    for (const bad of [hmac.toUpperCase(), hmac.slice(1), `${hmac}0`, 1, null])
      assert.equal(validateCallerHmac(bad).length, 1);
  });

  // One home per rule: what these refuse, the schema refuses too.
  it("agrees with the Mongoose schema", async () => {
    const mongoose = new Mongoose();
    const Model = mongoose.model(
      "Transaction",
      new mongoose.Schema(
        { tx: { type: transactionSchema(mongoose.Schema) } },
        { _id: false, autoCreate: false, autoIndex: false },
      ),
    );
    const kept = (tx) =>
      new Model({ tx }).validate().then(
        () => true,
        () => false,
      );
    for (const claims of [
      { exp: 4102444800 },
      { exp: "9999-12-31T00:00:00.000Z" },
      { act: act(4) },
      { act: act(5) },
      { scopes: [] },
      { allowedRoots: ["a"] },
      { maxCost: -1 },
      { aud: [1] },
      { principal: "root" },
      { principal: { root: "r" } },
    ])
      assert.equal(
        await kept({ claims }),
        validateClaims(claims).length == 0,
        JSON.stringify(claims),
      );
    for (const callerHmac of [hmac, hmac.toUpperCase()])
      assert.equal(
        await kept({ callerHmac }),
        validateCallerHmac(callerHmac).length == 0,
      );
  });
});
