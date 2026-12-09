import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake } from "sinon";

import deps from "../deps.js";

const normalizeTransactionFn = (tx) => tx;

chai.use(sinonChai);
const { expect } = chai;

const findSnapshotsFn = "some-find-snapshots-fn";
const findEventsFn = "some-find-events-fn";
const findOneSnapshotFn = "some-find-one-snapshot-fn";
const eventStreamFn = "some-event-steam-fn";
const handlers = "some-handlers";
const reserveRootCountsFn = "some-reserve-root-counts-fn";
const rootStreamFn = "some-root-stream-fn";
const countFn = "some-count-fn";
const saveEventsFn = "some-save-events-fn";
const publishPendingFn = fake();
const saveBlockFn = "some-save-block-fn";
const createTransactionFn = "some-create-transaction-fn";
const idempotencyConflictCheckFn = "some-idempotency-conflict-check-fn";
const latestBlockFn = "some-latest-block-fn";
const saveSnapshotFn = "some-save-snapshot-fn";
const encryptFn = "some-encrypt-fn";
const createBlockFn = "some-create-block-fn";
const signFn = "some-sign-fn";
const blockPublisherPublicKeyFn = "some-block-publisher-public-key-fn";

describe("Event store", () => {
  afterEach(restore);
  it("should call with the correct params", async () => {
    const eventStore = (await import("../index.js")).default;
    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const stepPostFake = fake.returns({
      post: postFake,
    });
    const createBlockFake = fake.returns({
      post: stepPostFake,
    });
    const getFake = fake.returns({
      post: createBlockFake,
    });
    const stepGetFake = fake.returns({
      get: getFake,
    });
    const eventGetFake = fake.returns({
      get: stepGetFake,
    });
    const rootStreamFake = fake.returns({
      get: eventGetFake,
    });
    const countFake = fake.returns({
      get: rootStreamFake,
    });
    const aggregateStreamFake = fake.returns({
      get: countFake,
    });
    const serverFake = fake.returns({
      get: aggregateStreamFake,
    });
    replace(deps, "server", serverFake);
    const eventStoreGetResult = "some-get-result";
    const eventStoreGetFake = fake.returns(eventStoreGetResult);
    replace(deps, "get", eventStoreGetFake);
    const eventStoreAggregateStreamResult = "some-aggregate-stream-result";
    const eventStoreAggregateStreamFake = fake.returns(
      eventStoreAggregateStreamResult,
    );
    replace(deps, "aggregateStream", eventStoreAggregateStreamFake);
    const eventStoreRootStreamResult = "some-root-stream-result";
    const eventStoreRootStreamFake = fake.returns(eventStoreRootStreamResult);
    replace(deps, "rootStream", eventStoreRootStreamFake);
    const eventStoreCreateBlockResult = "some-create-block-result";
    const eventStoreCreateBlockFake = fake.returns(eventStoreCreateBlockResult);
    replace(deps, "createBlock", eventStoreCreateBlockFake);
    const eventStoreCountResult = "some-count-result";
    const eventStoreCountFake = fake.returns(eventStoreCountResult);
    replace(deps, "count", eventStoreCountFake);
    const eventStorePostResult = "some-post-result";
    const eventStorePostFake = fake.returns(eventStorePostResult);
    replace(deps, "post", eventStorePostFake);
    const isPublic = "some-public";
    await eventStore({
      normalizeTransactionFn,
      findSnapshotsFn,
      findEventsFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
      reserveRootCountsFn,
      saveEventsFn,
      publishPendingFn,
      rootStreamFn,
      createTransactionFn,
      latestBlockFn,
      saveBlockFn,
      idempotencyConflictCheckFn,
      countFn,
      saveSnapshotFn,
      encryptFn,
      createBlockFn,
      signFn,
      blockPublisherPublicKeyFn,
      isPublic,
    });
    expect(listenFake).to.have.been.calledOnce;
    expect(serverFake).to.have.been.calledOnce;
    expect(getFake).to.have.been.calledWith(eventStoreGetResult, {
      path: "/:root?",
    });
    expect(aggregateStreamFake).to.have.been.calledWith(
      eventStoreAggregateStreamResult,
      {
        path: "/stream-aggregates",
      },
    );
    expect(rootStreamFake).to.have.been.calledWith(eventStoreRootStreamResult, {
      path: "/roots",
    });
    expect(countFake).to.have.been.calledWith(eventStoreCountResult, {
      path: "/count/:root",
    });
    expect(createBlockFake).to.have.been.calledWith(
      eventStoreCreateBlockResult,
      {
        path: "/create-block",
      },
    );
    expect(postFake).to.have.been.calledWith(eventStorePostResult);
    // Exact events and steps sit before the root route, and refuse unless the
    // adapter says it serves them.
    for (const [route, path] of [
      [eventGetFake, "/events/:hash?"],
      [stepGetFake, "/steps"],
      [stepPostFake, "/steps"],
    ]) {
      expect(route.firstCall.args[1]).to.deep.equal({ path });
      let refusal;
      try {
        await route.firstCall.args[0]();
      } catch (error) {
        refusal = error;
      }
      expect(refusal.statusCode).to.equal(400);
    }
    expect(eventStoreGetFake).to.have.been.calledWith({
      rootStreamFn,
      findSnapshotsFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
    });
    expect(eventStoreAggregateStreamFake).to.have.been.calledWith({
      rootStreamFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
    });
    expect(eventStoreRootStreamFake).to.have.been.calledWith({ rootStreamFn });
    expect(eventStoreCountFake).to.have.been.calledWith({ countFn });
    const recoverPublications =
      eventStorePostFake.firstCall.args[0].publishPendingFn;
    expect(eventStoreCreateBlockFake).to.have.been.calledWith({
      saveSnapshotFn,
      rootStreamFn,
      createTransactionFn,
      saveBlockFn,
      latestBlockFn,
      encryptFn,
      createBlockFn,
      signFn,
      blockPublisherPublicKeyFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
      isPublic,
      publishPendingFn: recoverPublications,
    });
    expect(eventStorePostFake).to.have.been.calledWith({
      normalizeTransactionFn,
      saveEventsFn,
      reserveRootCountsFn,
      publishPendingFn: recoverPublications,
      idempotencyConflictCheckFn,
      createTransactionFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
    });
  });
  it("serves exact events and steps for an adapter that says so", async () => {
    const eventStore = (await import("../index.js")).default;
    const routes = [];
    const server = {
      get: (handler, options) => (
        routes.push(["get", handler, options]),
        server
      ),
      post: (handler, options) => (
        routes.push(["post", handler, options]),
        server
      ),
      listen: () => {},
    };
    replace(deps, "server", () => server);
    for (const name of ["getEvent", "readStep", "commitStep"])
      replace(deps, name, fake.returns(name));
    await eventStore({
      normalizeTransactionFn,
      findEventsFn,
      reserveRootCountsFn,
      saveEventsFn,
      publishPendingFn,
      createTransactionFn,
      steps: true,
    });
    const paths = routes.map(([method, , options]) => [method, options?.path]);
    expect(paths.findIndex(([, path]) => path == "/events/:hash?")).to.be.below(
      paths.findIndex(([, path]) => path == "/:root?"),
    );
    expect(
      routes
        .filter(([, handler]) => typeof handler == "string")
        .map(([method, handler, options]) => [method, handler, options.path]),
    ).to.deep.equal([
      ["get", "getEvent", "/events/:hash?"],
      ["get", "readStep", "/steps"],
      ["post", "commitStep", "/steps"],
    ]);
    replace(
      deps,
      "post",
      fake.returns(() => {}),
    );
    await eventStore({
      normalizeTransactionFn,
      findEventsFn,
      publishPendingFn,
      steps: true,
    });
    expect(deps.post.firstCall.args[0].findEventsFn).to.equal(findEventsFn);
    expect(deps.getEvent).to.have.been.calledWith({ findEventsFn });
    expect(deps.readStep).to.have.been.calledWith({ findEventsFn });
    const { publishPendingFn: recover, ...rest } =
      deps.commitStep.firstCall.args[0];
    expect(rest).to.deep.equal({
      findEventsFn,
      createTransactionFn,
      saveEventsFn,
      reserveRootCountsFn,
      normalizeTransactionFn,
    });
    expect(recover).to.be.a("function");
  });
  it("gives appends and step commits the write transaction, and block creation the other", async () => {
    const eventStore = (await import("../index.js")).default;
    const server = { get: () => server, post: () => server, listen: () => {} };
    replace(deps, "server", () => server);
    for (const name of ["post", "commitStep", "createBlock"])
      replace(
        deps,
        name,
        fake.returns(() => {}),
      );
    const createWriteTransactionFn = "some-create-write-transaction-fn";
    await eventStore({
      normalizeTransactionFn,
      publishPendingFn,
      createTransactionFn,
      createWriteTransactionFn,
      steps: true,
    });
    for (const name of ["post", "commitStep"])
      expect(deps[name].firstCall.args[0].createTransactionFn).to.equal(
        createWriteTransactionFn,
      );
    expect(deps.createBlock.firstCall.args[0].createTransactionFn).to.equal(
      createTransactionFn,
    );
  });
});
