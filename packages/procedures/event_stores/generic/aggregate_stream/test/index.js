import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, stub, match } from "sinon";
import { PassThrough } from "node:stream";
import { finished } from "node:stream/promises";

import deps from "../deps.js";
import aggregateStream from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

const findOneSnapshotFn = "some-find-one-snapshot-fn";
const eventStreamFn = "some-event-stream-fn";

const handlers = "some-handlers";
const root = "some-root";
const timestamp = "some-timestamp";

const aggregateState = "some-aggragate-state";
const aggregateHeaders = "some-aggragate-headers";
const aggregateTxIds = "some-aggragate-txids";
const aggregateContext = "some-aggragate-context";

describe("Event store aggregate stream", () => {
  afterEach(() => {
    restore();
  });
  it("finishes an empty Node stream with real aggregation for an absent root", async () => {
    const res = new PassThrough();
    const chunks = [];
    res.on("data", (chunk) => chunks.push(chunk));
    try {
      await aggregateStream({
        findOneSnapshotFn: async () => undefined,
        eventStreamFn: async () => {},
        handlers: {},
      })({ query: { root: "missing" } }, res);
      expect(res.writableEnded).to.equal(true);
      await finished(res);
      expect(res.readableEnded).to.equal(true);
      expect(chunks).to.deep.equal([]);
    } finally {
      res.destroy();
    }
  });
  it("ends the response without writing when a requested root does not exist", async () => {
    replace(deps, "aggregate", fake.returns(fake.resolves(undefined)));
    const res = { write: fake(), end: fake() };
    await aggregateStream({ findOneSnapshotFn, eventStreamFn, handlers })(
      { query: { root: "missing" } },
      res,
    );
    expect(res.write).to.not.have.been.called;
    expect(res.end).to.have.been.calledOnce;
  });
  it("should call with the correct params", async () => {
    const streamResult = "stream-result";
    const rootStreamFake = stub()
      .yieldsTo("fn", { root })
      .returns(streamResult);

    const aggregate = {
      state: aggregateState,
      headers: aggregateHeaders,
      txIds: aggregateTxIds,
      context: aggregateContext,
    };
    const aggregateFake = fake.returns(aggregate);
    const aggregateOuterFake = fake.returns(aggregateFake);
    replace(deps, "aggregate", aggregateOuterFake);

    const stringifyResult = "some-stringify-fake";
    const stringifyFake = fake.returns(stringifyResult);
    replace(JSON, "stringify", stringifyFake);

    const parallel = 4;
    const updatedOnOrAfter = "some-updated-on-or-after";
    const params = { root };

    const req = {
      query: {
        timestamp,
        parallel,
        updatedOnOrAfter,
      },
      params,
    };

    const endFake = fake();
    const writeFake = fake();
    const res = {
      end: endFake,
      write: writeFake,
    };
    await aggregateStream({
      rootStreamFn: rootStreamFake,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
    })(req, res);

    expect(rootStreamFake).to.have.been.calledWith({
      parallel,
      updatedOnOrAfter,
      fn: match(() => true),
    });
    expect(aggregateFake).to.have.been.calledWith(root, {
      timestamp,
    });
    expect(writeFake).to.have.been.calledWith(stringifyResult);
    expect(stringifyFake).to.have.been.calledWith({
      state: aggregateState,
      headers: aggregateHeaders,
      txIds: aggregateTxIds,
      context: aggregateContext,
    });
    expect(endFake).to.have.been.calledOnce;
  });
  it("should call with the correct params with query root", async () => {
    const streamResult = "stream-result";
    const rootStreamFake = stub()
      .yieldsTo("fn", { root })
      .returns(streamResult);

    const aggregate = {
      state: aggregateState,
      headers: aggregateHeaders,
      txIds: aggregateTxIds,
      context: aggregateContext,
    };
    const aggregateFake = fake.returns(aggregate);
    const aggregateOuterFake = fake.returns(aggregateFake);
    replace(deps, "aggregate", aggregateOuterFake);

    const stringifyResult = "some-stringify-fake";
    const stringifyFake = fake.returns(stringifyResult);
    replace(JSON, "stringify", stringifyFake);

    const parallel = 4;
    const updatedOnOrAfter = "some-updated-on-or-after";
    const params = { root };

    const queryRoot = "some-query-root";
    const req = {
      query: {
        timestamp,
        parallel,
        updatedOnOrAfter,
        root: queryRoot,
      },
      params,
    };

    const endFake = fake();
    const writeFake = fake();
    const res = {
      end: endFake,
      write: writeFake,
    };
    await aggregateStream({
      rootStreamFn: rootStreamFake,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
    })(req, res);

    expect(rootStreamFake).to.not.have.been.called;
    expect(aggregateFake).to.have.been.calledWith(queryRoot, {
      timestamp,
    });
    expect(writeFake).to.have.been.calledWith(stringifyResult);
    expect(stringifyFake).to.have.been.calledWith({
      state: aggregateState,
      headers: aggregateHeaders,
      txIds: aggregateTxIds,
      context: aggregateContext,
    });
    expect(endFake).to.have.been.calledOnce;
  });
  it("should call with the correct params with optionals missing", async () => {
    const streamResult = "stream-result";
    const rootStreamFake = stub()
      .yieldsTo("fn", { root })
      .returns(streamResult);

    const aggregate = {
      state: aggregateState,
      headers: aggregateHeaders,
      txIds: aggregateTxIds,
      context: aggregateContext,
    };
    const aggregateFake = fake.returns(aggregate);
    const aggregateOuterFake = fake.returns(aggregateFake);
    replace(deps, "aggregate", aggregateOuterFake);

    const stringifyResult = "some-stringify-fake";
    const stringifyFake = fake.returns(stringifyResult);
    replace(JSON, "stringify", stringifyFake);

    const params = { root };

    const req = {
      query: {},
      params,
    };

    const endFake = fake();
    const writeFake = fake();
    const res = {
      end: endFake,
      write: writeFake,
    };
    await aggregateStream({
      rootStreamFn: rootStreamFake,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
    })(req, res);

    expect(rootStreamFake).to.have.been.calledWith({
      fn: match(() => true),
    });
    expect(aggregateFake).to.have.been.calledWith(root, {});
    expect(writeFake).to.have.been.calledWith(stringifyResult);
    expect(stringifyFake).to.have.been.calledWith({
      state: aggregateState,
      headers: aggregateHeaders,
      txIds: aggregateTxIds,
      context: aggregateContext,
    });
    expect(endFake).to.have.been.calledOnce;
  });
  it("clamps parallel to [1..100] and aborts cleanly on client close", async () => {
    const EventEmitter = (await import("node:events")).EventEmitter;
    const res = new EventEmitter();
    res.writableEnded = false;
    res.destroyed = false;
    res.write = fake.returns(true);
    res.end = fake(() => {
      res.writableEnded = true;
    });

    let seenSignal;
    let seenParallel;
    const rootStreamFn = async ({ parallel, signal, fn }) => {
      seenParallel = parallel;
      seenSignal = signal;
      res.emit("close");
      await fn({ root: "should-not-run" });
    };
    const aggregateFake = fake();
    replace(deps, "aggregate", fake.returns(aggregateFake));

    await aggregateStream({
      rootStreamFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
    })({ query: { parallel: "9999" }, params: {} }, res);

    expect(seenParallel).to.equal(100);
    expect(seenSignal.aborted).to.equal(true);
    expect(aggregateFake).to.not.have.been.called;
  });
});
