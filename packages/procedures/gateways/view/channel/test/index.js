import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake } from "sinon";

import deps from "../deps.js";
import get from "../index.js";

chai.use(sinonChai);
const { expect } = chai;

const name = "some-name";

const context = "some-context";
const network = "some.network";
process.env.NETWORK = network;

describe("View gateway get", () => {
  beforeEach(() => {
    process.env.CONTEXT = context;
  });
  afterEach(() => {
    restore();
  });
  it("should call with the correct params", async () => {
    const queryContextRoot = "some-query-context-root";
    const queryContextService = "some-query-context-service";
    const queryContextNetwork = "some-query-context-network";
    const queryContext = {
      [context]: {
        root: queryContextRoot,
        service: queryContextService,
        network: queryContextNetwork,
      },
    };
    const key = "some-a-key";
    const query = {
      name,
      key,
    };

    const req = {
      context: queryContext,
      query,
    };

    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const res = {
      status: statusFake,
    };

    const channelName = "some-channel-name";
    const channelNameFake = fake.returns(channelName);
    replace(deps, "channelName", channelNameFake);
    await get(req, res);

    expect(sendFake).to.have.been.calledWith(channelName);
    expect(channelNameFake).to.have.been.calledWith({
      name,
      network,
      key: "some-a-key",
      context: {
        root: queryContextRoot,
        domain: context,
        service: queryContextService,
        network: queryContextNetwork,
      },
    });
  });
  it("should call with the correct params with no env context and principal", async () => {
    const contextPrincipalRoot = "some-context-principal-root";
    const contextPrincipalService = "some-context-principal-service";
    const contextPrincipalNetwork = "some-context-principal-network";

    const context = {
      principal: {
        root: contextPrincipalRoot,
        service: contextPrincipalService,
        network: contextPrincipalNetwork,
        bogus: "any",
      },
    };

    const query = {
      name,
    };

    const req = {
      context,
      query,
    };

    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const res = {
      status: statusFake,
    };

    const channelName = "some-channel-name";
    const channelNameFake = fake.returns(channelName);
    replace(deps, "channelName", channelNameFake);

    delete process.env.CONTEXT;
    await get(req, res);

    expect(sendFake).to.have.been.calledWith(channelName);
    expect(channelNameFake).to.have.been.calledWith({
      name,
      network,
      principal: {
        root: contextPrincipalRoot,
        service: contextPrincipalService,
        network: contextPrincipalNetwork,
      },
    });
  });
  it("should throw if no context property", async () => {
    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "forbiddenError", {
      message: messageFake,
    });

    try {
      await get({ context: {}, query: {} });
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "Missing required permissions.",
      );
      expect(e).to.equal(error);
    }
  });
  it("should throw if no context", async () => {
    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "forbiddenError", {
      message: messageFake,
    });

    try {
      await get({ query: { context: { [context]: { root: "spoofed" } } } });
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "Missing required permissions.",
      );
      expect(e).to.equal(error);
    }
  });
  it("should answer 400 when the parts can't name a channel", async () => {
    replace(
      deps,
      "channelName",
      fake.throws(new TypeError("A channel can't be named with this key.")),
    );
    const error = new Error("bad request");
    const messageFake = fake.returns(error);
    replace(deps, "badRequestError", { message: messageFake });
    const sendFake = fake();
    try {
      await get(
        { context: { [context]: {} }, query: { name, key: "a.b" } },
        { status: fake.returns({ send: sendFake }) },
      );
      expect.fail("should have thrown");
    } catch (e) {
      expect(e).to.equal(error);
    }
    expect(messageFake).to.have.been.calledWith("This channel isn't valid.");
    expect(sendFake).to.not.have.been.called;
  });
});
