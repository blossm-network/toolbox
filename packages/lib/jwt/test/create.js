import assert from "node:assert/strict";
import * as chai from "chai";
import sinonChai from "sinon-chai";
import chaiDatetime from "chai-datetime";
const { expect } = chai;
import { restore, replace, useFakeTimers, fake } from "sinon";
import base64url from "base64url";

import deps from "../deps.js";
import { create } from "../index.js";

chai.use(sinonChai);
chai.use(chaiDatetime);

const expiresIn = 300000;
const activeIn = 10000;

let clock;

const now = new Date("2026-01-01T00:00:00.000Z");

describe("Create", () => {
  beforeEach(() => {
    clock = useFakeTimers(now.getTime());
  });
  afterEach(() => {
    clock.restore();
    restore();
  });
  it("it should create a jwt token if all variables are passed in", async () => {
    const uuid = "some-uuid";
    replace(deps, "uuid", fake.returns(uuid));
    const issuer = "some-issuer";
    const subject = "some-subject";
    const audience = "some-audience";
    const root = "some-root";
    const options = {
      issuer,
      subject,
      audience,
      expiresIn,
      activeIn,
    };
    const algorithm = "ML-DSA-65";
    const keyId = "access-3";
    const payload = {
      root,
      a: 1,
    };
    const signature = Buffer.from("some-signature").toString("base64");
    const signFnFake = fake.returns(signature);
    const result = await create({
      payload,
      options,
      signFn: signFnFake,
      keyId,
      algorithm,
    });

    const header = {
      alg: algorithm,
      typ: "JWT",
      kid: keyId,
    };

    const stringifiedHeader = JSON.stringify(header);
    const encodedHeader = base64url.fromBase64(
      Buffer.from(stringifiedHeader).toString("base64"),
    );
    const nowSec = Math.floor(deps.fineTimestamp() / 1000);
    const stringifiedPayload = JSON.stringify({
      root,
      a: 1,
      iss: issuer,
      aud: audience,
      sub: subject,
      exp: Math.floor((deps.fineTimestamp() + expiresIn) / 1000),
      nbf: Math.floor((deps.fineTimestamp() + activeIn) / 1000),
      iat: nowSec,
      jti: uuid,
    });
    const encodedPayload = base64url.fromBase64(
      Buffer.from(stringifiedPayload).toString("base64"),
    );
    const token = `${encodedHeader}.${encodedPayload}`;

    expect(signFnFake).to.have.been.calledWith(token);

    expect(result).to.equal(`${token}.${base64url.fromBase64(signature)}`);
  });
  it("it should create a jwt token if audience is an array", async () => {
    const uuid = "some-uuid";
    replace(deps, "uuid", fake.returns(uuid));
    const issuer = "some-issuer";
    const subject = "some-subject";
    const audience = ["some-audience", "some-other-audience"];
    const root = "some-root";
    const options = {
      issuer,
      subject,
      audience,
      expiresIn,
      activeIn,
    };
    const algorithm = "ML-DSA-65";
    const keyId = "access-3";
    const payload = {
      root,
      a: 1,
    };
    const signature = Buffer.from("some-signature").toString("base64");
    const signFnFake = fake.returns(signature);
    const result = await create({
      payload,
      options,
      signFn: signFnFake,
      keyId,
      algorithm,
    });

    const header = {
      alg: algorithm,
      typ: "JWT",
      kid: keyId,
    };

    const stringifiedHeader = JSON.stringify(header);
    const encodedHeader = base64url.fromBase64(
      Buffer.from(stringifiedHeader).toString("base64"),
    );
    const nowSec = Math.floor(deps.fineTimestamp() / 1000);
    const stringifiedPayload = JSON.stringify({
      root,
      a: 1,
      iss: issuer,
      aud: ["some-audience", "some-other-audience"],
      sub: subject,
      exp: Math.floor((deps.fineTimestamp() + expiresIn) / 1000),
      nbf: Math.floor((deps.fineTimestamp() + activeIn) / 1000),
      iat: nowSec,
      jti: uuid,
    });
    const encodedPayload = base64url.fromBase64(
      Buffer.from(stringifiedPayload).toString("base64"),
    );
    const token = `${encodedHeader}.${encodedPayload}`;

    expect(signFnFake).to.have.been.calledWith(token);

    expect(result).to.equal(`${token}.${base64url.fromBase64(signature)}`);
  });
  it("it should create a jwt token with optionals missing", async () => {
    const uuid = "some-uuid";
    replace(deps, "uuid", fake.returns(uuid));
    const issuer = "some-issuer";
    const subject = "some-subject";
    const audience = "some-audience";
    const root = "some-root";
    const options = {
      issuer,
      subject,
      audience,
      expiresIn,
    };
    const payload = {
      root,
      a: 1,
    };
    const signature = Buffer.from("some-signature").toString("base64");
    const signFnFake = fake.returns(signature);
    const result = await create({ payload, options, signFn: signFnFake });

    const header = {
      alg: "ML-DSA-65",
      typ: "JWT",
    };

    const stringifiedHeader = JSON.stringify(header);
    const encodedHeader = base64url.fromBase64(
      Buffer.from(stringifiedHeader).toString("base64"),
    );
    const nowSec = Math.floor(deps.fineTimestamp() / 1000);
    const stringifiedPayload = JSON.stringify({
      root,
      a: 1,
      iss: issuer,
      aud: audience,
      sub: subject,
      exp: Math.floor((deps.fineTimestamp() + expiresIn) / 1000),
      nbf: nowSec,
      iat: nowSec,
      jti: uuid,
    });
    const encodedPayload = base64url.fromBase64(
      Buffer.from(stringifiedPayload).toString("base64"),
    );
    const token = `${encodedHeader}.${encodedPayload}`;

    expect(signFnFake).to.have.been.calledWith(token);

    expect(result).to.equal(`${token}.${base64url.fromBase64(signature)}`);
  });
  it("writes expiresAt as exp unchanged, however slow the signer", async () => {
    const expiresAt = 1893456000;
    const token = await create({
      options: { issuer: "i", subject: "s", audience: "a", expiresAt },
      signFn: async () => {
        clock.tick(60000);
        return "";
      },
    });
    const { exp } = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString(),
    );
    expect(exp).to.equal(expiresAt);
  });
  it("refuses expiresAt beside expiresIn, and one that is not an integer NumericDate", async () => {
    const make = (options) => create({ options, signFn: fake.returns("") });
    await assert.rejects(make({ expiresAt: 1893456000, expiresIn }), {
      message: "State expiresAt or expiresIn, not both.",
    });
    for (const expiresAt of [
      "2030-01-01T00:00:00.000Z",
      "invalid",
      1900000000.5,
      null,
      new Date(),
    ])
      await assert.rejects(make({ expiresAt }), {
        message: "expiresAt must be an integer NumericDate in seconds.",
      });
  });
});
