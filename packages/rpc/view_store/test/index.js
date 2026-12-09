import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake } from "sinon";

import deps from "../deps.js";
import viewStore from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

const name = "some-name";
const context = "some-context";
const region = "some-region";
const network = "some-network";

const internalTokenFn = "some-internal-token-fn";
const externalTokenFn = "some-external-token-fn";
const currentToken = "some-current-token";

const query = "some-query";
const id = "some-id";
const sort = "some-sort";
const download = "some-download";
const bootstrap = "some-bootstrap";
const limit = "some-limit";
const skip = "some-skip";
const text = "some-text";
const contexts = { c: 2 };

const envContext = "some-env-context";
const envRegion = "some-env-region";

process.env.GCP_REGION = envRegion;
process.env.NETWORK = network;

describe("Get views", () => {
  beforeEach(() => {
    process.env.CONTEXT = envContext;
  });
  afterEach(() => {
    restore();
  });

  it("should call read with the correct params", async () => {
    const views = "some-views";
    const withFake = fake.returns({ body: views });
    const inFake = fake.returns({
      with: withFake,
    });
    const getFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      get: getFake,
    });
    replace(deps, "rpc", rpcFake);

    const { body: result } = await viewStore({
      name,
      context,
      region,
      network,
    })
      .set({
        context: contexts,
        currentToken,
        token: {
          internalFn: internalTokenFn,
          externalFn: externalTokenFn,
        },
      })
      .read({ query, sort, download, id, bootstrap, text, limit, skip });

    expect(rpcFake).to.have.been.calledWith({
      region,
      operationNameComponents: [name, context, "view-store"],
    });
    expect(getFake).to.have.been.calledWith({
      query,
      sort,
      download,
      id,
      bootstrap,
      text,
      limit,
      skip,
    });
    expect(inFake).to.have.been.calledWith({ context: contexts });
    expect(withFake).to.have.been.calledWith({
      internalTokenFn,
      externalTokenFn,
      currentToken,
    });
    expect(result).to.equal(views);
  });
  it("should call read with the correct params and optionals omitted", async () => {
    const views = "some-views";
    const withFake = fake.returns({ body: views });
    const inFake = fake.returns({
      with: withFake,
    });
    const getFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      get: getFake,
    });
    replace(deps, "rpc", rpcFake);

    const result = await viewStore({ name }).read();

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, envContext, "view-store"],
    });
    expect(getFake).to.have.been.calledWith();
    expect(inFake).to.have.been.calledWith({});
    expect(withFake).to.have.been.calledWith({});
    expect(result).to.deep.equal({ body: views });
  });
  it("should call read with the correct params onto other host", async () => {
    const views = "some-views";
    const withFake = fake.returns({ body: views });
    const inFake = fake.returns({
      with: withFake,
    });
    const getFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      get: getFake,
    });
    replace(deps, "rpc", rpcFake);

    const otherNetwork = "some-other-network";
    delete process.env.CONTEXT;
    const { body: result } = await viewStore({
      name,
      network: otherNetwork,
    })
      .set({ context: contexts, token: { externalFn: externalTokenFn } })
      .read({ query, sort });

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, "view-store"],
    });
    expect(getFake).to.have.been.calledWith({ query, sort });
    expect(inFake).to.have.been.calledWith({
      context: contexts,
      network: otherNetwork,
      host: "v.some-other-network",
    });
    expect(withFake).to.have.been.calledWith({
      externalTokenFn,
      path: "/some-name",
    });
    expect(result).to.equal(views);
  });
  it("should call stream with the correct params", async () => {
    const views = "some-views";
    const withFake = fake.returns({ body: views });
    const inFake = fake.returns({
      with: withFake,
    });
    const streamFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      stream: streamFake,
    });
    replace(deps, "rpc", rpcFake);

    const fn = "some-fn";
    const parallel = "some-parallel";
    const { body: result } = await viewStore({
      name,
      context,
      region,
      network,
    })
      .set({
        context: contexts,
        currentToken,
        token: {
          internalFn: internalTokenFn,
          externalFn: externalTokenFn,
        },
      })
      .idStream(fn, { query, sort, id, parallel });

    expect(rpcFake).to.have.been.calledWith({
      region,
      operationNameComponents: [name, context, "view-store"],
    });
    expect(streamFake).to.have.been.calledWith(fn, { query, sort, parallel });
    expect(inFake).to.have.been.calledWith({ context: contexts });
    expect(withFake).to.have.been.calledWith({
      path: "/stream-ids",
      internalTokenFn,
      externalTokenFn,
      currentToken,
    });
    expect(result).to.equal(views);
  });
  it("should call stream with the correct params and optionals omitted", async () => {
    const views = "some-views";
    const withFake = fake.returns({ body: views });
    const inFake = fake.returns({
      with: withFake,
    });
    const streamFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      stream: streamFake,
    });
    replace(deps, "rpc", rpcFake);

    const fn = "some-fn";
    const result = await viewStore({ name }).idStream(fn, {
      query,
    });

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, envContext, "view-store"],
    });
    expect(streamFake).to.have.been.calledWith(fn, { query });
    expect(inFake).to.have.been.calledWith({});
    expect(withFake).to.have.been.calledWith({
      path: "/stream-ids",
    });
    expect(result).to.deep.equal({ body: views });
  });
  it("should call stream with the correct params onto other host", async () => {
    const views = "some-views";
    const withFake = fake.returns({ body: views });
    const inFake = fake.returns({
      with: withFake,
    });
    const streamFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      stream: streamFake,
    });
    replace(deps, "rpc", rpcFake);

    const otherRegion = "some-other-region";
    const otherNetwork = "some-other-network";
    const fn = "some-fn";
    delete process.env.CONTEXT;
    const { body: result } = await viewStore({
      name,
      network: otherNetwork,
      region: otherRegion,
    })
      .set({ context: contexts, token: { externalFn: externalTokenFn } })
      .idStream(fn, { query, sort });

    expect(rpcFake).to.have.been.calledWith({
      region: otherRegion,
      operationNameComponents: [name, "view-store"],
    });
    expect(streamFake).to.have.been.calledWith(fn, { query, sort });
    expect(inFake).to.have.been.calledWith({
      context: contexts,
      network: otherNetwork,
      host: "v.some-other-network",
    });
    expect(withFake).to.have.been.calledWith({
      path: "/some-name/stream-ids",
      externalTokenFn,
    });
    expect(result).to.equal(views);
  });
  it("should call update with the correct params", async () => {
    const withFake = fake.returns({});
    const inFake = fake.returns({
      with: withFake,
    });
    const putFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      put: putFake,
    });
    replace(deps, "rpc", rpcFake);

    const update = "some-update";
    const trace = "some-trace";
    const groups = "some-groups";
    const arrayFilters = "some-array-filters";
    const query = "some-query";

    const enqueueFnResult = "some-enqueue-fn-result";
    const enqueueFnFake = fake.returns(enqueueFnResult);
    const enqueueWait = "some-enqueue-wait";
    await viewStore({ name, context })
      .set({
        context: contexts,
        token: {
          internalFn: internalTokenFn,
        },
        enqueue: {
          fn: enqueueFnFake,
          wait: enqueueWait,
        },
      })
      .update({ update, query, id, trace, groups, arrayFilters });

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, context, "view-store"],
    });
    expect(putFake).to.have.been.calledWith(id, {
      update,
      trace,
      groups,
      arrayFilters,
      query,
    });
    expect(inFake).to.have.been.calledWith({ context: contexts });
    expect(withFake).to.have.been.calledWith({
      internalTokenFn,
      enqueueFn: enqueueFnResult,
    });
    expect(enqueueFnFake).to.have.been.calledWith({
      queue: `view-store-${context}-${name}`,
      wait: enqueueWait,
    });
  });
  it("should call update with the correct params and optionals omitted", async () => {
    const withFake = fake.returns({});
    const inFake = fake.returns({
      with: withFake,
    });
    const putFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      put: putFake,
    });
    replace(deps, "rpc", rpcFake);

    const update = "some-update";
    await viewStore({ name }).update({ id, update });

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, envContext, "view-store"],
    });
    expect(putFake).to.have.been.calledWith(id, { update });
    expect(inFake).to.have.been.calledWith({});
    expect(withFake).to.have.been.calledWith();
  });
  it("should call update with the correct params missing context", async () => {
    const withFake = fake.returns({});
    const inFake = fake.returns({
      with: withFake,
    });
    const putFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      put: putFake,
    });
    replace(deps, "rpc", rpcFake);

    const update = "some-update";
    delete process.env.CONTEXT;
    await viewStore({ name }).update({ id, update });

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, "view-store"],
    });
    expect(putFake).to.have.been.calledWith(id, { update });
    expect(inFake).to.have.been.calledWith({});
    expect(withFake).to.have.been.calledWith();
  });
  it("should call delete with the correct params", async () => {
    const withFake = fake();
    const inFake = fake.returns({
      with: withFake,
    });
    const deleteFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      del: deleteFake,
    });
    replace(deps, "rpc", rpcFake);

    await viewStore({ name, context })
      .set({
        context: contexts,
        token: {
          internalFn: internalTokenFn,
        },
      })
      .delete(id, { query });

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, context, "view-store"],
    });
    expect(deleteFake).to.have.been.calledWith(id, {
      query,
    });
    expect(inFake).to.have.been.calledWith({ context: contexts });
    expect(withFake).to.have.been.calledWith({
      internalTokenFn,
    });
  });
  it("should call delete with the correct params with optionals omitted", async () => {
    const withFake = fake.returns({});
    const inFake = fake.returns({
      with: withFake,
    });
    const deleteFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      del: deleteFake,
    });
    replace(deps, "rpc", rpcFake);

    await viewStore({ name }).delete(id);

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, envContext, "view-store"],
    });
    expect(deleteFake).to.have.been.calledWith(id);
    expect(inFake).to.have.been.calledWith({});
    expect(withFake).to.have.been.calledWith();
  });
  it("should call delete with the correct params with no env context", async () => {
    const withFake = fake.returns({});
    const inFake = fake.returns({
      with: withFake,
    });
    const deleteFake = fake.returns({
      in: inFake,
    });
    const rpcFake = fake.returns({
      del: deleteFake,
    });
    replace(deps, "rpc", rpcFake);

    delete process.env.CONTEXT;
    await viewStore({ name }).delete(query);

    expect(rpcFake).to.have.been.calledWith({
      region: envRegion,
      operationNameComponents: [name, "view-store"],
    });
    expect(deleteFake).to.have.been.calledWith(query);
    expect(inFake).to.have.been.calledWith({});
    expect(withFake).to.have.been.calledWith();
  });
});

describe("View delete RPC composition", () => {
  afterEach(restore);

  it("uses the generic RPC delete transport", async () => {
    const { default: rpc } = await import("../../generic/index.js");
    const { default: rpcDeps } = await import("../../generic/deps.js");
    replace(deps, "rpc", rpc);
    replace(rpcDeps, "operationToken", fake.resolves(null));
    const del = fake.resolves({ statusCode: 204 });
    replace(rpcDeps, "del", del);

    await viewStore({ name: "example" }).delete("row", {
      query: { active: true },
    });
    expect(del).to.have.been.calledOnce;
    expect(del.firstCall.args[0]).to.match(/\/row$/);
    expect(del.firstCall.args[1].query).to.deep.equal({
      query: { active: true },
    });
  });

  it("encodes conditional query and context in an authenticated DELETE request", async () => {
    const { default: rpc } = await import("../../generic/index.js");
    const { default: rpcDeps } = await import("../../generic/deps.js");
    const { default: request } = await import("../../../lib/request/index.js");
    const { default: requestDeps } =
      await import("../../../lib/request/deps.js");
    replace(deps, "rpc", rpc);
    replace(rpcDeps, "del", request.del);
    replace(
      rpcDeps,
      "operationToken",
      fake.resolves({ token: "internal-token", type: "Bearer" }),
    );
    const transport = fake.resolves(new Response(null, { status: 204 }));
    replace(requestDeps, "fetch", transport);
    const context = {
      tenant: { root: "A", service: "core", network: "local" },
    };
    await viewStore({ name: "example", context: "tenant" })
      .set({ context, token: { internalFn: () => {} } })
      .delete("row", { query: { active: true } });
    expect(transport).to.have.been.calledOnce;
    const [target, options] = transport.firstCall.args;
    expect(options.method).to.equal("DELETE");
    expect(options.headers.get("authorization")).to.equal(
      "Bearer internal-token",
    );
    const url = new URL(target);
    expect(url.pathname).to.equal("/row");
    expect(url.searchParams.get("query[active]")).to.equal("true");
    expect(url.searchParams.get("context[tenant][root]")).to.equal("A");
    expect(url.searchParams.get("context[tenant][service]")).to.equal("core");
    expect(url.searchParams.get("context[tenant][network]")).to.equal("local");
  });
  it("sends a write's mark in the body and a removal's in the query", async () => {
    const mark = {
      network: "some.network",
      service: "some-service",
      domain: "some-domain",
      root: "some-root",
      number: 4,
    };
    const calls = [];
    const chain = (kind) => (id, data) => {
      calls.push([kind, id, data]);
      return { in: () => ({ with: () => ({}) }) };
    };
    replace(
      deps,
      "rpc",
      fake.returns({ put: chain("put"), del: chain("del") }),
    );
    await viewStore({ name: "example" }).update({
      id: "row",
      update: { a: 1 },
      mark,
    });
    await viewStore({ name: "example" }).delete("row", { mark });
    await viewStore({ name: "example" }).update({
      id: "row",
      update: { a: 1 },
    });
    await viewStore({ name: "example" }).delete("row");
    expect(calls).to.deep.equal([
      ["put", "row", { update: { a: 1 }, mark }],
      ["del", "row", { mark }],
      ["put", "row", { update: { a: 1 } }],
      ["del", "row", {}],
    ]);
  });

  it("asks the view store for a replay's generation, by its own route and as itself", async () => {
    const withFake = fake.resolves({ body: { generation: 8 } });
    const inFake = fake.returns({ with: withFake });
    const postFake = fake.returns({ in: inFake });
    const rpcFake = fake.returns({ post: postFake });
    replace(deps, "rpc", rpcFake);
    const internalTokenFn = "some-internal-token-fn";
    const { body } = await viewStore({ name: "example", context: "tenant" })
      .set({ token: { internalFn: internalTokenFn } })
      .replayGeneration();
    expect(body).to.deep.equal({ generation: 8 });
    expect(rpcFake.firstCall.args[0].operationNameComponents).to.deep.equal([
      "example",
      "tenant",
      "view-store",
    ]);
    expect(postFake).to.have.been.calledOnceWithExactly({});
    expect(inFake).to.have.been.calledOnceWithExactly({});
    expect(withFake).to.have.been.calledOnceWithExactly({
      path: "/replay-generation",
      internalTokenFn,
    });
  });
});
