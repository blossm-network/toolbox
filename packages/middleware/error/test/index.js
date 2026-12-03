import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, fake } from "sinon";

import errorMiddleware from "../index.js";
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
  it("should remove the token correctly if unauthorized", async () => {
    const req = {};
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
    expect(clearCookieFake).to.have.been.calledOnceWith("access", {
      domain: "some.network",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
    expect(nextFake).to.have.been.calledWith();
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
