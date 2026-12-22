import assert from "node:assert/strict";
import crypto from "crypto";
import * as chai from "chai";
import sinonChai from "sinon-chai";
import chaiAsPromised from "chai-as-promised";
import chaiDatetime from "chai-datetime";
import { fake, replace, restore, useFakeTimers } from "sinon";
import base64url from "base64url";

import deps from "../deps.js";
import { create, validate } from "../index.js";

const { expect } = chai;

chai.use(sinonChai);
chai.use(chaiAsPromised);
chai.use(chaiDatetime);

let clock;
const now = new Date("2026-01-01T00:00:00.000Z");

const audience = "some-aud";
const issuer = "https://f.example.network";
const algorithm = "ML-DSA-65";
const keyId = "access-3";
const options = {
  issuer,
  subject: "some-sub",
  audience,
  expiresIn: 60000,
};

describe("Validate", () => {
  beforeEach(() => {
    clock = useFakeTimers(now.getTime());
  });
  afterEach(() => {
    clock.restore();
    restore();
  });
  it("it should validate a valid jwt token", async () => {
    const sig = Buffer.from("some-signature").toString("base64");
    const token = await create({ options, keyId, signFn: () => sig });
    const verifyFn = fake.returns(true);
    const validatedClaims = await validate({
      token,
      verifyFn,
      audience,
      algorithm,
    });

    const [header, payload, signature] = token.split(".");
    expect(verifyFn).to.have.been.calledWith({
      message: `${header}.${payload}`,
      signature: base64url.toBase64(signature),
      keyId,
      algorithm,
    });
    expect(validatedClaims).to.exist;
  });
  it("it should validate a valid jwt token with data", async () => {
    const value = "value";
    const payload = { key: value };
    const sig = Buffer.from("some-signature").toString("base64");
    const token = await create({ options, keyId, payload, signFn: () => sig });
    const verifyFn = fake.returns(true);
    const validatedToken = await validate({
      token,
      verifyFn,
      audience,
      algorithm,
    });
    expect(validatedToken.key).to.equal(value);
  });
  it("it should be invalid if the secret is wrong", async () => {
    const value = "value";
    const payload = { key: value };
    const sig = Buffer.from("some-signature").toString("base64");
    const token = await create({ options, keyId, payload, signFn: () => sig });
    const verifyFn = fake.returns(false);

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "invalidCredentialsError", {
      message: messageFake,
    });

    try {
      await validate({ token, verifyFn, audience, algorithm });

      //shouldn't get called.
      expect(1).to.equal(2);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith("The signature is wrong.");
      expect(e).to.equal(error);
    }
  });
  it("it should be invalid if the algorithm is wrong", async () => {
    const value = "value";
    const payload = { key: value };
    const sig = Buffer.from("some-signature").toString("base64");
    const token = await create({
      options,
      keyId,
      payload,
      signFn: () => sig,
      algorithm: "some-bad-algorithm",
    });
    const verifyFn = fake.returns(true);

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "invalidCredentialsError", {
      message: messageFake,
    });

    try {
      await validate({ token, verifyFn, audience, algorithm });

      //shouldn't get called.
      expect(1).to.equal(2);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "The token algorithm is wrong.",
      );
      expect(e).to.equal(error);
    }
  });
  it("it should be invalid if the audience is wrong", async () => {
    const value = "value";
    const payload = { key: value };
    const sig = Buffer.from("some-signature").toString("base64");
    const token = await create({
      options: {
        ...options,
        audience: ["some-other-audience", "yet-another-audience"],
      },
      keyId,
      payload,
      signFn: () => sig,
      algorithm,
    });
    const verifyFn = fake.returns(true);

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "invalidCredentialsError", {
      message: messageFake,
    });

    try {
      await validate({ token, verifyFn, audience, algorithm });

      //shouldn't get called.
      expect(1).to.equal(2);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "The token is intended for a different audience.",
      );
      expect(e).to.equal(error);
    }
  });
  it("should throw if token is expired", async () => {
    const sig = Buffer.from("some-signature").toString("base64");
    const token = await create({
      options: {
        ...options,
        expiresIn: -1000,
      },
      keyId,
      signFn: () => sig,
    });
    const verifyFn = fake.returns(true);

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "invalidCredentialsError", {
      message: messageFake,
    });

    try {
      await validate({ token, verifyFn, audience, algorithm });

      //shouldn't get called.
      expect(1).to.equal(2);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith("The token is expired.", {
        info: { reason: "expired" },
      });
      expect(e).to.equal(error);
    }
  });
  it("should throw if token is before nbf", async () => {
    const sig = Buffer.from("some-signature").toString("base64");
    const token = await create({
      options: {
        ...options,
        activeIn: 1000,
      },
      keyId,
      signFn: () => sig,
    });
    const verifyFn = fake.returns(true);

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "invalidCredentialsError", {
      message: messageFake,
    });

    try {
      await validate({ token, verifyFn, audience, algorithm });

      //shouldn't get called.
      expect(1).to.equal(2);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "The token isn't active yet.",
      );
      expect(e).to.equal(error);
    }
  });
});

describe("Signed token time claims", () => {
  const keys = crypto.generateKeyPairSync("ml-dsa-65");
  const tokenFor = (claims, header) => {
    const message = [{ alg: algorithm, kid: keyId, ...header }, claims]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".");
    const signature = crypto
      .sign(null, Buffer.from(message), keys.privateKey)
      .toString("base64url");
    return `${message}.${signature}`;
  };
  const verifyFn = ({ message, signature }) =>
    crypto.verify(
      null,
      Buffer.from(message),
      keys.publicKey,
      Buffer.from(signature, "base64"),
    );
  for (const exp of [
    undefined,
    null,
    "invalid",
    "2030-01-01T00:00:00.000Z",
    1700000000.5,
  ]) {
    it(`rejects invalid expiry ${JSON.stringify(exp)}`, async () => {
      await assert.rejects(
        validate({
          token: tokenFor({ aud: audience, exp }),
          verifyFn,
          audience,
          algorithm,
        }),
        { message: "The token time claim is invalid." },
      );
    });
  }
  const futureExp = Math.floor(Date.now() / 1000) + 60;
  // A token that is signed but does not say who it is for is a bad token,
  // refused like any other, and not a fault in checking it.
  for (const aud of [
    undefined,
    null,
    1,
    true,
    [],
    ["some-aud", 1],
    "some-aud,other-aud",
    { a: 1 },
  ])
    it(`refuses a signed token whose audience is ${JSON.stringify(aud)}`, async () => {
      await assert.rejects(
        validate({
          token: tokenFor({
            aud,
            exp: futureExp,
          }),
          verifyFn,
          audience,
          algorithm,
        }),
        {
          statusCode: 401,
          message: "The token is intended for a different audience.",
        },
      );
    });
  it("accepts a JSON array audience containing the expected audience", async () => {
    const claims = await validate({
      token: tokenFor({
        iss: issuer,
        aud: ["other-aud", audience],
        exp: futureExp,
      }),
      verifyFn,
      audience,
      issuer,
      algorithm,
    });
    assert.deepEqual(claims.aud, ["other-aud", audience]);
  });
  it("enforces issuer when supplied", async () => {
    await assert.rejects(
      validate({
        token: tokenFor({
          iss: "https://f.wrong.network",
          aud: audience,
          exp: futureExp,
        }),
        verifyFn,
        audience,
        issuer,
        algorithm,
      }),
      { statusCode: 401, message: "The token issuer is invalid." },
    );
  });
  it("validates RFC 8693 act and delegation claims when present", async () => {
    const valid = await validate({
      token: tokenFor({
        iss: issuer,
        aud: audience,
        exp: futureExp,
        act: { sub: "agent-1", act: { sub: "orchestrator" } },
        scopes: ["core:account:read"],
        allowedRoots: ["root-1"],
        maxCost: 5,
      }),
      verifyFn,
      audience,
      issuer,
      algorithm,
    });
    assert.equal(valid.act.sub, "agent-1");
    for (const bad of [
      { act: { sub: "" } },
      { act: "agent-1" },
      { scopes: [] },
      { allowedRoots: [123] },
      { maxCost: -1 },
    ])
      await assert.rejects(
        validate({
          token: tokenFor({ aud: audience, exp: futureExp, ...bad }),
          verifyFn,
          audience,
          algorithm,
        }),
        { statusCode: 401, message: "The token delegation claim is invalid." },
      );
  });
  for (const payload of ["null", '"claims"', "1", "[]", "not json"])
    it(`refuses a signed token whose claims are ${payload}`, async () => {
      const header = Buffer.from(
        JSON.stringify({ alg: algorithm, kid: keyId }),
      ).toString("base64url");
      await assert.rejects(
        validate({
          token: `${header}.${Buffer.from(payload).toString("base64url")}.c2ln`,
          verifyFn: () => true,
          audience,
          algorithm,
        }),
        { statusCode: 401 },
      );
    });
  it("rejects malformed nbf instead of ignoring it", async () => {
    await assert.rejects(
      validate({
        token: tokenFor({
          aud: audience,
          exp: 4102444800,
          nbf: "invalid",
        }),
        verifyFn,
        audience,
        algorithm,
      }),
      { message: "The token time claim is invalid." },
    );
  });
  it("rejects a token at its exact expiration instant", async () => {
    const clock = useFakeTimers(1700000000 * 1000);
    try {
      await assert.rejects(
        validate({
          token: tokenFor({ aud: audience, exp: 1700000000 }),
          verifyFn,
          audience,
          algorithm,
        }),
        { message: "The token is expired." },
      );
    } finally {
      clock.restore();
    }
  });
  const live = { aud: audience, exp: 4102444800 };
  it("asks the verifier for the key version the token names", async () => {
    const verified = fake(verifyFn);
    await validate({ token: tokenFor(live), verifyFn: verified, audience });
    expect(verified.firstCall.args[0]).to.include({ keyId, algorithm });
  });
  for (const [description, header, message] of [
    ["no key version", { kid: undefined }, "The token format is invalid."],
    [
      "a key version that is not text",
      { kid: 3 },
      "The token format is invalid.",
    ],
    ["another algorithm", { alg: "ES256" }, "The token algorithm is wrong."],
    ["no algorithm", { alg: "none" }, "The token algorithm is wrong."],
  ])
    it(`rejects a token with ${description} before verification`, async () => {
      const verified = fake.returns(true);
      await assert.rejects(
        validate({
          token: tokenFor(live, header),
          verifyFn: verified,
          audience,
        }),
        { message },
      );
      expect(verified).to.not.have.been.called;
    });
  it("rejects a header that is not an object before verification", async () => {
    const verified = fake.returns(true);
    for (const header of ["null", "not json"])
      await assert.rejects(
        validate({
          token: `${Buffer.from(header).toString("base64url")}.e30.c2ln`,
          verifyFn: verified,
          audience,
        }),
        { message: /^The token (format is invalid|algorithm is wrong)\.$/ },
      );
    expect(verified).to.not.have.been.called;
  });
  it("rejects mismatched audience, expired, or not-yet-active tokens before calling verifyFn", async () => {
    const verified = fake.returns(true);
    await assert.rejects(
      validate({
        token: tokenFor({ aud: "other-aud", exp: 4102444800 }),
        verifyFn: verified,
        audience,
      }),
      { message: "The token is intended for a different audience." },
    );
    await assert.rejects(
      validate({
        token: tokenFor({ aud: audience, exp: 946684800 }),
        verifyFn: verified,
        audience,
      }),
      { message: "The token is expired." },
    );
    await assert.rejects(
      validate({
        token: tokenFor({
          aud: audience,
          exp: 4102444800,
          nbf: 4070908800,
        }),
        verifyFn: verified,
        audience,
      }),
      { message: "The token isn't active yet." },
    );
    expect(verified).to.not.have.been.called;
  });
});

describe("Compact token encoding", () => {
  const keys = crypto.generateKeyPairSync("ml-dsa-65");
  const verify = ({ message, signature }) =>
    crypto.verify(
      null,
      Buffer.from(message),
      keys.publicKey,
      Buffer.from(signature, "base64"),
    );
  let token;
  before(async () => {
    token = await create({
      options: { ...options, expiresIn: 60000 },
      keyId,
      signFn: (message) =>
        crypto
          .sign(null, Buffer.from(message), keys.privateKey)
          .toString("base64"),
    });
  });
  it("accepts an actual signed token from create", async () => {
    const claims = await validate({
      token,
      verifyFn: verify,
      audience,
      algorithm,
    });
    expect(claims.aud).to.equal(audience);
  });
  it("holds a token made with expiresAt to that instant", async () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 60;
    const token = await create({
      options: { ...options, expiresIn: undefined, expiresAt },
      keyId,
      signFn: (message) =>
        crypto
          .sign(null, Buffer.from(message), keys.privateKey)
          .toString("base64"),
    });
    const check = () =>
      validate({ token, verifyFn: verify, audience, algorithm });
    expect((await check()).exp).to.equal(expiresAt);
    const clock = useFakeTimers(expiresAt * 1000);
    try {
      await assert.rejects(check(), { message: "The token is expired." });
    } finally {
      clock.restore();
    }
  });
  for (const [description, alter] of [
    ["an extra segment", (parts) => [...parts, "ignored"].join(".")],
    ["a missing segment", (parts) => parts.slice(0, 2).join(".")],
    ["a non-string token", () => null],
    ...[0, 1, 2].flatMap((index) =>
      [
        ["empty", () => ""],
        ["invalid character", (part) => `${part}!!`],
        ["padding", (part) => `${part}=`],
        ["noncanonical trailing bits", () => "Zh"],
      ].map(([kind, change]) => [
        `${kind} in segment ${index + 1}`,
        (parts) =>
          parts.map((part, i) => (i == index ? change(part) : part)).join("."),
      ]),
    ),
  ]) {
    it(`rejects ${description} before verification`, async () => {
      const verifyFn = fake(verify);
      await assert.rejects(
        validate({
          token: alter(token.split(".")),
          verifyFn,
          audience,
          algorithm,
        }),
        { message: "The token format is invalid." },
      );
      expect(verifyFn).to.not.have.been.called;
    });
  }
});
