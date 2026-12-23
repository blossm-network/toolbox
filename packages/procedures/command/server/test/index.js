import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake } from "sinon";

import deps from "../deps.js";
import command from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

const mainFn = "some-main-fn";
const aggregateFn = "some-aggregate-fn";
const commandFn = "some-command-fn";
const queryAggregatesFn = "some-query-aggregates-fn";
const readFactFn = "some-read-fact-fn";
const streamFactFn = "some-stream-fact-fn";
const addFn = "some-add-fn";
const countFn = "some-count-fn";
const validateFn = "some-validate-fn";
const normalizeFn = "some-normalize-fn";
const fillFn = "some-fill-fn";
const version = "some-version";
const contexts = "some-contexts";

describe("Command handler", () => {
  afterEach(() => {
    restore();
  });

  it("should call with the correct params", async () => {
    const returnValue = "some-return-value";
    const listenFake = fake.returns(returnValue);
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const commandPostResult = "some-post-result";
    const commandPostFake = fake.returns(commandPostResult);
    replace(deps, "post", commandPostFake);

    const result = await command({
      version,
      mainFn,
      aggregateFn,
      commandFn,
      queryAggregatesFn,
      readFactFn,
      streamFactFn,
      addFn,
      countFn,
      validateFn,
      normalizeFn,
      fillFn,
      contexts,
    });

    expect(result).to.equal(returnValue);
    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith();
    expect(postFake).to.have.been.calledWith(commandPostResult);
    expect(commandPostFake).to.have.been.calledWith({
      version,
      mainFn,
      aggregateFn,
      commandFn,
      queryAggregatesFn,
      readFactFn,
      streamFactFn,
      validateFn,
      normalizeFn,
      addFn,
      countFn,
      fillFn,
      contexts,
    });
  });
  it("should call with the correct params with optionals omitted", async () => {
    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const commandPostResult = "some-post-result";
    const commandPostFake = fake.returns(commandPostResult);
    replace(deps, "post", commandPostFake);

    await command({
      version,
      mainFn,
      aggregateFn,
      commandFn,
      queryAggregatesFn,
      readFactFn,
      streamFactFn,
      addFn,
      countFn,
    });

    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith();
    expect(postFake).to.have.been.calledWith(commandPostResult);
    expect(commandPostFake).to.have.been.calledWith({
      version,
      mainFn,
      aggregateFn,
      commandFn,
      queryAggregatesFn,
      readFactFn,
      streamFactFn,
      addFn,
      countFn,
    });
  });
  it("serves a route per declared event rule and runs both ways through one runner", async () => {
    const routes = [];
    const server = {
      post: (handler, options) => (routes.push([handler, options]), server),
      listen: () => "listening",
    };
    replace(deps, "server", () => server);
    replace(deps, "post", fake.returns("post-handler"));
    replace(deps, "run", fake.returns("runner"));
    replace(deps, "event", fake.returns("event-handler"));
    const rules = [{ id: "some-rule" }];
    const eventFn = "some-event-fn";
    const readStepFn = "some-read-step-fn";
    const commitStepFn = "some-commit-step-fn";

    const result = await command({
      mainFn,
      aggregateFn,
      commandFn,
      queryAggregatesFn,
      readFactFn,
      streamFactFn,
      addFn,
      countFn,
      rules,
      eventFn,
      readStepFn,
      commitStepFn,
    });

    expect(result).to.equal("listening");
    expect(routes).to.deep.equal([
      ["event-handler", { path: "/_events/:rule" }],
      ["post-handler", undefined],
    ]);
    expect(deps.run).to.have.been.calledOnceWith({
      mainFn,
      rules,
      store: true,
      readStepFn,
      commitStepFn,
      aggregateFn,
      queryAggregatesFn,
      readFactFn,
      streamFactFn,
      countFn,
      commandFn,
    });
    expect(deps.event).to.have.been.calledOnceWith({
      rules,
      eventFn,
      runFn: "runner",
    });
    expect(deps.post.firstCall.args[0]).to.include({
      eventFn,
      runEventFn: "runner",
    });
  });
  it("serves no event route and builds no runner without rules", async () => {
    const routes = [];
    const server = {
      post: (handler, options) => (routes.push([handler, options]), server),
      listen: () => {},
    };
    replace(deps, "server", () => server);
    replace(deps, "post", fake.returns("post-handler"));
    replace(deps, "run", fake());
    for (const rules of [undefined, []])
      await command({ mainFn, eventFn: "some-event-fn", rules });
    expect(routes).to.deep.equal([
      ["post-handler", undefined],
      ["post-handler", undefined],
    ]);
    expect(deps.run).not.to.have.been.called;
    expect(deps.post.firstCall.args[0]).not.to.have.any.keys(
      "eventFn",
      "runEventFn",
    );
  });
  it("should throw correctly", async () => {
    const error = new Error("some-message");
    const listenFake = fake.rejects(error);
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const commandPostResult = "some-post-result";
    const commandPostFake = fake.returns(commandPostResult);
    replace(deps, "post", commandPostFake);

    try {
      await command({
        version,
        mainFn,
        aggregateFn,
        commandFn,
        queryAggregatesFn,
        readFactFn,
        streamFactFn,
        addFn,
        countFn,
      });

      //shouldn't get called
      expect(1).to.equal(0);
    } catch (e) {
      expect(e).to.equal(error);
    }
  });
});

describe("Command root policy composition", () => {
  afterEach(restore);

  it("rejects a missing required root before invoking the application", async () => {
    const { default: post } = await import("../../post/index.js");
    let handler;
    replace(deps, "post", post);
    replace(deps, "server", () => ({
      post: (fn) => {
        handler = fn;
        return { listen: () => undefined };
      },
    }));
    const main = fake.rejects(new Error("Application must not be reached"));
    await command({
      mainFn: main,
      requiresRoot: true,
      aggregateFn: () => undefined,
      queryAggregatesFn: () => undefined,
      readFactFn: () => undefined,
      streamFactFn: () => undefined,
      commandFn: () => undefined,
      countFn: () => undefined,
    });
    let error;
    try {
      await handler({ body: { headers: {} } }, {});
    } catch (err) {
      error = err;
    }
    expect(error?.statusCode).to.equal(400);
    expect(error?.message).to.equal("A root is required.");
    expect(main).not.to.have.been.called;
  });
});

describe("Command root policy allowed requests", () => {
  afterEach(restore);

  it("allows a supplied required root and commands with no root requirement", async () => {
    const { default: post } = await import("../../post/index.js");
    let handler;
    replace(deps, "post", post);
    replace(deps, "server", () => ({
      post: (fn) => {
        handler = fn;
        return { listen: () => undefined };
      },
    }));
    for (const [requiresRoot, root] of [
      [true, "existing-root"],
      [undefined, undefined],
      [false, undefined],
    ]) {
      // Stop at the application boundary so no event/RPC side effect is needed.
      const reachedMain = new Error("Application reached");
      const mainFn = fake.rejects(reachedMain);
      await command({
        mainFn,
        requiresRoot,
        aggregateFn: () => undefined,
        queryAggregatesFn: () => undefined,
        readFactFn: () => undefined,
        streamFactFn: () => undefined,
        commandFn: () => undefined,
        countFn: () => undefined,
      });
      let error;
      try {
        await handler({ body: { headers: {}, ...(root && { root }) } }, {});
      } catch (caught) {
        error = caught;
      }
      expect(error).to.equal(reachedMain);
      expect(mainFn).to.have.been.calledOnce;
      expect(mainFn.firstCall.args[0].root).to.equal(root);
    }
  });
});
