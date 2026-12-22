import assert from "node:assert/strict";
import { Mongoose } from "mongoose";
import transactionSchema from "../index.js";

// Real Mongoose models, validated without opening a connection.
describe("Event transaction schema", () => {
  const mongoose = new Mongoose();
  const Model = mongoose.model(
    "Transaction",
    new mongoose.Schema(
      { tx: { type: transactionSchema(mongoose.Schema) } },
      { _id: false, autoCreate: false, autoIndex: false },
    ),
  );
  const normalize = async (tx) => {
    const document = new Model({ tx });
    await document.validate();
    return document.toObject({ minimize: false }).tx;
  };
  const step = {
    network: "some.network",
    host: "some.host",
    procedure: "some-procedure",
    hash: "some-hash",
  };

  it("normalizes path dates, keeps integer NumericDate claims and delegation claims", async () => {
    const date = new Date("2026-01-02T03:04:05.006Z");
    const iso = date.toISOString();
    const sec = Math.floor(date.getTime() / 1000);
    assert.deepEqual(
      await normalize({
        callerHmac:
          "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
        id: "some-id",
        dropped: "undeclared",
        claims: {
          iss: "https://f.some.network",
          aud: ["a", "b"],
          sub: "subject",
          exp: sec + 900,
          iat: sec,
          nbf: sec,
          jti: "some-jti",
          principal: {
            root: "p-root",
            service: "core",
            network: "some.network",
          },
          act: { sub: "agent-1", iss: "https://agents.example" },
          scopes: ["core:account:read"],
          allowedRoots: ["r-1"],
          maxCost: 12.5,
          custom: { empty: {} },
        },
        path: [{ ...step, issued: date, timestamp: iso, extra: 1 }],
      }),
      {
        callerHmac:
          "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1",
        id: "some-id",
        claims: {
          iss: "https://f.some.network",
          aud: ["a", "b"],
          sub: "subject",
          exp: sec + 900,
          iat: sec,
          nbf: sec,
          jti: "some-jti",
          principal: {
            root: "p-root",
            service: "core",
            network: "some.network",
          },
          act: { sub: "agent-1", iss: "https://agents.example" },
          scopes: ["core:account:read"],
          allowedRoots: ["r-1"],
          maxCost: 12.5,
          custom: { empty: {} },
        },
        path: [{ ...step, issued: iso, timestamp: iso, extra: 1 }],
      },
    );
  });

  it("leaves absent optional fields absent", async () => {
    assert.deepEqual(await normalize({ id: "some-id" }), { id: "some-id" });
    assert.deepEqual(await normalize({ claims: { aud: "a" }, path: [] }), {
      claims: { aud: "a" },
      path: [],
    });
  });

  it("keeps a caller's name and no address", async () => {
    const callerHmac = "0123456789abcdef".repeat(4);
    assert.deepEqual(await normalize({ callerHmac, ip: "203.0.113.7" }), {
      callerHmac,
    });
    for (const other of [
      "203.0.113.7",
      "2001:db8::1",
      callerHmac.toUpperCase(),
      callerHmac.slice(1),
      `${callerHmac}0`,
      "",
      null,
      false,
      0,
    ])
      await assert.rejects(normalize({ callerHmac: other }), (error) => {
        assert(error.errors["tx.callerHmac"], `expected an error for ${other}`);
        return true;
      });
  });

  it("rejects invalid dates, audiences, delegation claims and incomplete path entries", async () => {
    const rejects = (tx, path) =>
      assert.rejects(normalize(tx), (error) => {
        assert(error.errors[path], `expected an error at ${path}`);
        return true;
      });
    for (const field of ["exp", "iat", "nbf"]) {
      await rejects(
        { claims: { [field]: "2026-01-01T00:00:00.000Z" } },
        `tx.claims.${field}`,
      );
      await rejects({ claims: { [field]: 1700000000.5 } }, `tx.claims.${field}`);
    }
    for (const aud of [1, ["a", 1], { a: 1 }])
      await rejects({ claims: { aud } }, "tx.claims.aud");
    for (const act of [null, "agent", {}, { sub: "" }])
      await rejects({ claims: { act } }, "tx.claims.act");
    for (const scopes of [[], [1], "read"])
      await rejects({ claims: { scopes } }, "tx.claims.scopes");
    for (const allowedRoots of [[], [""], "root"])
      await rejects({ claims: { allowedRoots } }, "tx.claims.allowedRoots");
    for (const maxCost of [-1, "10", NaN])
      await rejects({ claims: { maxCost } }, "tx.claims.maxCost");
    for (const field of ["issued", "timestamp"])
      await rejects(
        { path: [{ ...step, [field]: "not-a-date" }] },
        `tx.path.0.${field}`,
      );
    for (const field of Object.keys(step))
      await rejects(
        { path: [{ ...step, [field]: undefined }] },
        `tx.path.0.${field}`,
      );
  });
});
