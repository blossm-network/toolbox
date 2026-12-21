import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, fake, replace } from "sinon";

import deps from "../deps.js";
import createBlock from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

describe("Event store create block", () => {
  afterEach(() => {
    restore();
  });

  it("should call with the correct params", async () => {
    const createdTransactionResult = "some-created-transaction-result";
    const runFake = fake.resolves({
      block: createdTransactionResult,
      full: false,
    });
    const buildBlockFake = fake.returns(runFake);
    replace(deps, "buildBlock", buildBlockFake);

    const req = {};

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const saveSnapshotFn = "some-save-snapshot-fn";
    const rootStreamFn = "some-root-stream-fn";
    const latestBlockFn = "some-latest-block-fn";
    const saveBlockFn = "some-save-block-fn";
    const encryptFn = "some-encrypt-fn";
    const signFn = "some-sign-fn";
    const findOneSnapshotFn = "some-find-one-snapshot-fn";
    const eventStreamFn = "some-event-stream-fn";
    const handlers = "some-handlers";
    const blockPublisherPublicKeyFn = "some-block-publisher-key-fn";
    const isPublic = "some public";
    const createTransactionFnFake = fake();
    const createBlockFnFake = fake();

    await createBlock({
      saveSnapshotFn,
      rootStreamFn,
      latestBlockFn,
      saveBlockFn,
      createTransactionFn: createTransactionFnFake,
      encryptFn,
      signFn,
      blockPublisherPublicKeyFn,
      findOneSnapshotFn,
      eventStreamFn,
      createBlockFn: createBlockFnFake,
      handlers,
      isPublic,
      publishPendingFn: fake.resolves(),
    })(req, res);

    expect(runFake).to.have.been.calledOnce;
    expect(createBlockFnFake).to.not.have.been.called;
    expect(buildBlockFake).to.have.been.calledWith({
      saveSnapshotFn,
      rootStreamFn,
      latestBlockFn,
      saveBlockFn,
      createTransactionFn: createTransactionFnFake,
      encryptFn,
      signFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
      blockPublisherPublicKeyFn,
      isPublic,
      blockLimit: 100,
    });
    expect(sendFake).to.have.been.calledWith(createdTransactionResult);
  });
  it("should call with the correct params if block has reached limit", async () => {
    const createdTransactionResult = "some-created-transaction-result";
    const runFake = fake.resolves({
      block: createdTransactionResult,
      full: true,
    });
    const buildBlockFake = fake.returns(runFake);
    replace(deps, "buildBlock", buildBlockFake);

    const req = {};

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const saveSnapshotFn = "some-save-snapshot-fn";
    const rootStreamFn = "some-root-stream-fn";
    const latestBlockFn = "some-latest-block-fn";
    const saveBlockFn = "some-save-block-fn";
    const encryptFn = "some-encrypt-fn";
    const signFn = "some-sign-fn";
    const findOneSnapshotFn = "some-find-one-snapshot-fn";
    const eventStreamFn = "some-event-stream-fn";
    const handlers = "some-handlers";
    const blockPublisherPublicKeyFn = "some-block-publisher-key-fn";
    const isPublic = "some public";
    const createTransactionFnFake = fake();
    const createBlockFnFake = fake();

    await createBlock({
      saveSnapshotFn,
      rootStreamFn,
      latestBlockFn,
      saveBlockFn,
      createTransactionFn: createTransactionFnFake,
      encryptFn,
      signFn,
      blockPublisherPublicKeyFn,
      findOneSnapshotFn,
      eventStreamFn,
      createBlockFn: createBlockFnFake,
      handlers,
      isPublic,
      publishPendingFn: fake.resolves(),
    })(req, res);

    expect(runFake).to.have.been.calledOnce;
    expect(createBlockFnFake).to.have.been.calledOnce;
    expect(buildBlockFake).to.have.been.calledWith({
      saveSnapshotFn,
      rootStreamFn,
      latestBlockFn,
      saveBlockFn,
      createTransactionFn: createTransactionFnFake,
      encryptFn,
      signFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
      blockPublisherPublicKeyFn,
      isPublic,
      blockLimit: 100,
    });
    expect(sendFake).to.have.been.calledWith(createdTransactionResult);
  });
});
