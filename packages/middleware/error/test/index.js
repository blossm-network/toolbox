import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake } from "sinon";

import errorMiddleware from "../index.js";
import deps from "../deps.js";
import { publicError } from "@blossm/errors";

chai.use(sinonChai);

const { expect } = chai;

describe("Error middleware", () => {
  afterEach(() => {
    restore();
  });
  it("should call correctly", async () => {
    const req = {};

    const statusCode = "some-status-code";
    const code = "some-code";
    const message = "some-message";

    const err = {
      statusCode,
      code,
      message,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const res = {
      status: statusFake,
    };

    const nextFake = fake();
    await errorMiddleware(err, req, res, nextFake);
    expect(statusFake).to.have.been.calledWith(statusCode);
    expect(sendFake).to.have.been.calledWith(publicError(err));
    expect(nextFake).to.have.been.calledWith();
  });
  it("should call correctly with no status code", async () => {
    const req = {};

    const err = {};
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const res = {
      status: statusFake,
    };

    const nextFake = fake();

    await errorMiddleware(err, req, res, nextFake);
    expect(statusFake).to.have.been.calledWith(500);
    expect(sendFake).to.have.been.calledWith(publicError(err));
    expect(nextFake).to.have.been.calledWith();
  });
  it("should remove the token the route read if unauthorized", async () => {
    const req = { tokenCookie: "some-token" };
    process.env.NETWORK = "some.network";

    const statusCode = 401;
    const err = {
      statusCode,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const clearCookieFake = fake();
    const res = {
      status: statusFake,
      clearCookie: clearCookieFake,
    };
    const nextFake = fake();
    await errorMiddleware(err, req, res, nextFake);
    expect(statusFake).to.have.been.calledWith(statusCode);
    expect(sendFake).to.have.been.calledWith(publicError(err));
    expect(clearCookieFake).to.have.been.calledOnceWith("some-token", {
      domain: "some.network",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
    expect(nextFake).to.have.been.calledWith();
  });
  it("should leave every token alone if the route read none", async () => {
    const clearCookieFake = fake();
    const res = {
      status: fake.returns({ send: fake() }),
      clearCookie: clearCookieFake,
    };
    await errorMiddleware({ statusCode: 401 }, {}, res, fake());
    expect(clearCookieFake).to.not.have.been.called;
  });
  it("should log the name and code of a failure and its causes, not their messages", async () => {
    const errorFake = fake();
    replace(deps, "logger", { error: errorFake, info: fake() });

    const refused = Object.assign(new Error("some-secret-in-a-message"), {
      code: "EAUTH",
    });
    const err = new TypeError("some-other-secret", { cause: refused });
    const res = { status: fake.returns({ send: fake() }) };

    await errorMiddleware(err, {}, res, fake());

    const logged = errorFake.lastCall.args[1];
    expect(logged.causes).to.deep.equal(["TypeError", "Error EAUTH"]);
    expect(JSON.stringify(logged)).to.not.include("secret");
  });
  it("should call correctly with headers already sent", async () => {
    const req = {};

    const err = {};
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const res = {
      status: statusFake,
      headersSent: "some",
    };
    const nextFake = fake();
    await errorMiddleware(err, req, res, nextFake);
    expect(nextFake).to.have.been.calledWith(err);
  });
});
