import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, match } from "sinon";

import deps from "../deps.js";

chai.use(sinonChai);
const { expect } = chai;

describe("View store", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "some-env";
  });
  afterEach(() => {
    restore();
  });

  it("should call with the correct params", async () => {
    const viewStore = (await import("../index.js")).default;

    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const deleteFake = fake.returns({
      post: postFake,
    });
    const generationResult = "some-generation-result";
    const generationFake = fake.returns(generationResult);
    replace(deps, "replayGeneration", generationFake);
    const putFake = fake.returns({
      delete: deleteFake,
    });
    const getFake = fake.returns({
      put: putFake,
    });
    const firstGetFake = fake.returns({
      get: getFake,
    });
    const serverFake = fake.returns({
      get: firstGetFake,
    });
    replace(deps, "server", serverFake);

    const viewStoreGetResult = "some-get-result";
    const viewStoreGetFake = fake.returns(viewStoreGetResult);
    replace(deps, "get", viewStoreGetFake);

    const viewStoreStreamResult = "some-stream-result";
    const viewStoreStreamFake = fake.returns(viewStoreStreamResult);
    replace(deps, "idStream", viewStoreStreamFake);

    const viewStorePutResult = "some-put-result";
    const viewStorePutFake = fake.returns(viewStorePutResult);
    replace(deps, "put", viewStorePutFake);

    const viewStoreDeleteResult = "some-delete-result";
    const viewStoreDeleteFake = fake.returns(viewStoreDeleteResult);
    replace(deps, "del", viewStoreDeleteFake);

    const streamFn = "some-stream-fn";
    const findFn = "some-find-fn";
    const countFn = "some-count-fn";
    const writeFn = "some-write-fn";
    const removeFn = "some-remove-fn";
    const queryFn = "some-query-fn";
    const sortFn = "some-sort-fn";
    const updateFn = "some-update-fn";
    const formatFn = "some-format-fn";
    const emptyFn = "some-empty-fn";
    const groupsLookupFn = "some-group-lookup-fn";
    const formatCsv = "some-format-csv-fn";
    const one = "some-one";
    const group = "some-group";
    const updateKeys = "some-update-keys";

    await viewStore({
      streamFn,
      findFn,
      countFn,
      writeFn,
      removeFn,
      queryFn,
      sortFn,
      updateFn,
      formatFn,
      emptyFn,
      groupsLookupFn,
      formatCsv,
      one,
      group,
      updateKeys,
    });

    expect(listenFake).to.have.been.calledOnce;
    expect(postFake).to.have.been.calledOnceWithExactly(generationResult, {
      path: "/replay-generation",
    });
    expect(serverFake).to.have.been.calledOnce;
    expect(getFake).to.have.been.calledWith(viewStoreGetResult, {
      path: "/:id?",
    });
    expect(firstGetFake).to.have.been.calledWith(viewStoreStreamResult, {
      path: "/stream-ids",
    });
    expect(putFake).to.have.been.calledWith(viewStorePutResult);
    expect(deleteFake).to.have.been.calledWith(viewStoreDeleteResult);
    expect(viewStoreGetFake).to.have.been.calledWith({
      findFn,
      countFn,
      queryFn,
      sortFn,
      formatFn,
      emptyFn,
      groupsLookupFn,
      formatCsv,
      one,
      group,
      updateKeys,
    });
    expect(viewStorePutFake).to.have.been.calledWith({
      writeFn,
      updateFn,
      formatFn,
      updateKeys,
    });
    expect(viewStoreDeleteFake).to.have.been.calledWith(
      {
        removeFn,
        groupsLookupFn,
        group,
      },
      {
        path: "/:id?",
      },
    );
  });
  it("should call with the correct params with optionals missing", async () => {
    const viewStore = (await import("../index.js")).default;

    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const deleteFake = fake.returns({
      post: postFake,
    });
    const generationResult = "some-generation-result";
    const generationFake = fake.returns(generationResult);
    replace(deps, "replayGeneration", generationFake);
    const putFake = fake.returns({
      delete: deleteFake,
    });
    const getFake = fake.returns({
      put: putFake,
    });
    const firstGetFake = fake.returns({
      get: getFake,
    });
    const serverFake = fake.returns({
      get: firstGetFake,
    });
    replace(deps, "server", serverFake);

    const viewStoreGetResult = "some-get-result";
    const viewStoreGetFake = fake.returns(viewStoreGetResult);
    replace(deps, "get", viewStoreGetFake);

    const viewStoreStreamResult = "some-stream-result";
    const viewStoreStreamFake = fake.returns(viewStoreStreamResult);
    replace(deps, "idStream", viewStoreStreamFake);

    const viewStorePutResult = "some-post-result";
    const viewStorePutFake = fake.returns(viewStorePutResult);
    replace(deps, "put", viewStorePutFake);

    const viewStoreDeleteResult = "some-delete-result";
    const viewStoreDeleteFake = fake.returns(viewStoreDeleteResult);
    replace(deps, "del", viewStoreDeleteFake);

    const streamFn = "some-stream-fn";
    const findFn = "some-find-fn";
    const countFn = "some-count-fn";
    const writeFn = "some-write-fn";
    const removeFn = "some-remove-fn";
    const groupsLookupFn = "some-group-lookup-fn";

    await viewStore({
      streamFn,
      findFn,
      countFn,
      writeFn,
      removeFn,
      groupsLookupFn,
    });

    expect(listenFake).to.have.been.calledOnce;
    expect(postFake).to.have.been.calledOnceWithExactly(generationResult, {
      path: "/replay-generation",
    });
    expect(serverFake).to.have.been.calledOnce;
    expect(getFake).to.have.been.calledWith(viewStoreGetResult, {
      path: "/:id?",
    });
    expect(firstGetFake).to.have.been.calledWith(viewStoreStreamResult, {
      path: "/stream-ids",
    });
    expect(putFake).to.have.been.calledWith(viewStorePutResult);
    expect(deleteFake).to.have.been.calledWith(viewStoreDeleteResult);
    expect(viewStoreStreamFake).to.have.been.calledWith({ streamFn });
    expect(viewStoreGetFake).to.have.been.calledWith({
      findFn,
      countFn,
      groupsLookupFn,
      formatFn: match((fn) => {
        const inputBody = "some-input-body";
        const input = { body: inputBody };
        const output = fn(input);
        return inputBody == output;
      }),
    });
    expect(viewStorePutFake).to.have.been.calledWith({
      writeFn,
      formatFn: match((fn) => {
        const inputBody = "some-input-body";
        const input = { body: inputBody };
        const output = fn(input);
        return inputBody == output;
      }),
    });
    expect(viewStoreDeleteFake).to.have.been.calledWith({
      removeFn,
      groupsLookupFn,
    });
  });
});
