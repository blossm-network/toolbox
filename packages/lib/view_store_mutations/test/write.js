import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, fake, useFakeTimers } from "sinon";

import { write as marked, formatView, plan } from "../index.js";
import deps from "../deps.js";

chai.use(sinonChai);
const { expect } = chai;

let clock;

// Every write has a mark. These tests are of the rest of a write, so each is
// sent with this one and the store is shown the write without it:
// test/mark.js is of the mark.
const write =
  ({ writeFn, ...options }) =>
  ({ id, body }) =>
    marked({ ...options, writeFn: ({ mark: _, ...rest }) => writeFn(rest) })({
      id,
      body: {
        ...body,
        mark: {
          network: "some-network",
          service: "some-service",
          domain: "some-domain",
          root: "some-root",
          number: 1,
          generation: 0,
        },
      },
    });

const now = new Date();

const writeResultBody = "some-write-result-body";
const writeResultId = "some-write-result-id";
const writeResultContext = "some-write-result-context";
const writeResultGroups = "some-write-result-groups";
const writeResultCreated = "some-write-result-created";
const writeResultModified = "some-write-result-modified";

const trace1 = "some-trace";
const trace2 = "some-other-trace";
const writeResult = {
  body: writeResultBody,
  headers: {
    id: writeResultId,
    context: writeResultContext,
    groups: writeResultGroups,
    created: writeResultCreated,
    modified: writeResultModified,
  },
  trace: {
    "some-service": {
      "some-domain": [trace1],
    },
    "some-other-service": {
      "some-other-domain": [trace2],
    },
    "another-service": {
      "another-domain": [trace1],
    },
  },
};
const formattedWriteResult = { a: "some-formatted-write-result" };
const envContext = "some-env-context";
const envContextRoot = "some-env-context-root";
const envContextService = "some-env-context-service";
const envContextNetwork = "some-env-context-network";
const envNetwork = "some-env-network";
const envName = "some-env-name";

const context = {
  [envContext]: {
    root: envContextRoot,
    service: envContextService,
    network: envContextNetwork,
  },
};

const id = "some-id";

const traceService = "some-trace-service";
const traceDomain = "some-trace-domain";
const traceTxIds = "some-trace-tx-ids";
const upsert = "some-upsert";

const body = {
  upsert,
  trace: {
    service: traceService,
    domain: traceDomain,
    txIds: traceTxIds,
  },
  update: {
    a: 1,
  },
  context,
};

process.env.NAME = envName;
process.env.NETWORK = envNetwork;

describe("Shared view write", () => {
  beforeEach(() => {
    clock = useFakeTimers(now.getTime());
    process.env.CONTEXT = envContext;
  });
  afterEach(() => {
    clock.restore();
    restore();
  });

  it("should call with the correct params", async () => {
    const writeFake = fake.returns(writeResult);
    const formatFake = fake.returns(formattedWriteResult);

    const req = {
      body,
      params: {
        id,
      },
    };

    const result = await write({ writeFn: writeFake, formatFn: formatFake })({
      id: req.params.id,
      body: req.body,
    });

    expect(writeFake).to.have.been.calledWith({
      query: {
        "headers.id": id,
      },
      data: {
        "body.a": 1,
        "headers.id": id,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
        [`trace.${traceService}.${traceDomain}`]: traceTxIds,
        "headers.modified": deps.dateString(),
        $setOnInsert: { "headers.created": deps.dateString() },
      },
    });
    expect(formatFake).to.have.been.calledWith({
      body: writeResultBody,
      id: writeResultId,
      created: writeResultCreated,
      modified: writeResultModified,
    });
    expect(result).to.deep.equal({
      view: {
        body: formattedWriteResult,
        headers: {
          id: writeResultId,
          context: writeResultContext,
          trace: [trace1, trace2],
          groups: writeResultGroups,
          created: writeResultCreated,
          modified: writeResultModified,
        },
      },
    });
  });

  it("should call with the correct params with custom fn no context, with updateKey, $ update, and array filters", async () => {
    const writeFake = fake.returns({
      ...writeResult,
      body: { g: { m: [{ n: 10 }, { n: 11 }] } },
    });
    const formatFake = fake.returns(formattedWriteResult);

    const arrayFilters = [{ "some-element.id": "some-id" }];

    const req = {
      body: {
        trace: {
          service: traceService,
          domain: traceDomain,
          txIds: traceTxIds,
        },
        update: {
          a: 1,
        },
        arrayFilters,
      },
      params: {
        id,
      },
    };

    const fnFake = fake.returns({
      c: 3,
      d: 4,
      e: 5,
      $push: {
        f: 7,
      },
    });
    const result = await write({
      writeFn: writeFake,
      updateFn: fnFake,
      formatFn: formatFake,
      updateKeys: ["g.m.n"],
    })({ id: req.params.id, body: req.body });

    expect(writeFake).to.have.been.calledWith({
      query: {
        "headers.id": id,
      },
      data: {
        "body.c": 3,
        "body.d": 4,
        "body.e": 5,
        $push: {
          "body.f": 7,
        },
        "headers.id": id,
        "headers.modified": deps.dateString(),
        $setOnInsert: { "headers.created": deps.dateString() },
        [`trace.${traceService}.${traceDomain}`]: traceTxIds,
      },
      arrayFilters,
    });
    expect(fnFake).to.have.been.calledWith({ a: 1 });
    expect(formatFake).to.have.been.calledWith({
      body: { g: { m: [{ n: 10 }, { n: 11 }] } },
      id: writeResultId,
      created: writeResultCreated,
      modified: writeResultModified,
    });
    expect(result).to.deep.equal({
      view: {
        body: formattedWriteResult,
        headers: {
          id: writeResultId,
          context: writeResultContext,
          trace: [trace1, trace2],
          groups: writeResultGroups,
          created: writeResultCreated,
          modified: writeResultModified,
        },
      },
      keys: [10, 11],
    });
  });
  it("should call with the correct params with groups and no env context", async () => {
    const writeFake = fake.returns({
      ...writeResult,
      body: { g: 10 },
    });
    const formatFake = fake.returns(formattedWriteResult);

    const group1Root = "some-group1-root";
    const group1Service = "some-group1-service";
    const group1Network = "some-group1-network";

    const group2Root = "some-group2-root";
    const group2Service = "some-group2-service";
    const group2Network = "some-group2-network";

    const req = {
      body: {
        ...body,
        groups: [
          {
            root: group1Root,
            service: group1Service,
            network: group1Network,
            bogus: "yep",
          },
          {
            root: group2Root,
            service: group2Service,
            network: group2Network,
          },
        ],
      },
      params: {
        id,
      },
    };

    delete process.env.CONTEXT;
    const result = await write({
      writeFn: writeFake,
      formatFn: formatFake,
      updateKeys: ["g"],
    })({ id: req.params.id, body: req.body });

    expect(writeFake).to.have.been.calledWith({
      query: {
        "headers.id": id,
      },
      data: {
        "body.a": 1,
        "headers.id": id,
        "headers.modified": deps.dateString(),
        $setOnInsert: { "headers.created": deps.dateString() },
        "headers.groups": [
          {
            root: group1Root,
            service: group1Service,
            network: group1Network,
          },
          {
            root: group2Root,
            service: group2Service,
            network: group2Network,
          },
        ],
        [`trace.${traceService}.${traceDomain}`]: traceTxIds,
      },
    });
    expect(formatFake).to.have.been.calledWith({
      body: { g: 10 },
      id: writeResultId,
      created: writeResultCreated,
      modified: writeResultModified,
    });
    expect(result).to.deep.equal({
      view: {
        body: formattedWriteResult,
        headers: {
          id: writeResultId,
          context: writeResultContext,
          trace: [trace1, trace2],
          groups: writeResultGroups,
          created: writeResultCreated,
          modified: writeResultModified,
        },
      },
      keys: [10],
    });
  });
  it("should keep both ends of a rename inside the body, and hold a write's query to the shared grammar", async () => {
    const writeFn = fake.resolves(null);
    await write({ writeFn, formatFn: fake() })({
      id,
      body: {
        update: { $rename: { old: "new", "a.b": "a.c" } },
        query: { $or: [{ n: 1 }, { n: 2 }] },
      },
    });
    const { data, query } = writeFn.lastCall.args[0];
    expect(data.$rename).to.deep.equal({
      "body.old": "body.new",
      "body.a.b": "body.a.c",
    });
    expect(query).to.deep.equal({
      "headers.id": id,
      $or: [{ "body.n": 1 }, { "body.n": 2 }],
    });

    let error;
    try {
      await write({ writeFn, formatFn: fake() })({
        id,
        body: { update: {}, query: { $where: "true" } },
      });
    } catch (caught) {
      error = caught;
    }
    expect(error.statusCode).to.equal(400);

    error = undefined;
    try {
      await write({ writeFn, formatFn: fake() })({
        id,
        body: { update: {}, arrayFilters: [{ e: { $where: "true" } }] },
      });
    } catch (caught) {
      error = caught;
    }
    expect(error.statusCode).to.equal(400);
    expect(writeFn).to.have.been.calledOnce;
  });
  it("should call with the correct params with no write result", async () => {
    const writeFake = fake();
    const formatFake = fake.returns(formattedWriteResult);

    const req = {
      body,
      params: {
        id,
      },
    };

    const result = await write({ writeFn: writeFake, formatFn: formatFake })({
      id: req.params.id,
      body: req.body,
    });

    expect(writeFake).to.have.been.calledWith({
      query: {
        "headers.id": id,
      },
      data: {
        "body.a": 1,
        "headers.id": id,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
        [`trace.${traceService}.${traceDomain}`]: traceTxIds,
        "headers.modified": deps.dateString(),
        $setOnInsert: { "headers.created": deps.dateString() },
      },
    });
    expect(formatFake).to.not.have.been.called;
    expect(result).to.equal(undefined);
  });
  it("preserves original conditions and independent element filters", async () => {
    const writeFn = fake.resolves(writeResult);
    const result = await write({
      writeFn,
      formatFn: () => formattedWriteResult,
    })({
      id,
      body: {
        ...body,
        query: { guard: 1 },
        arrayFilters: [{ "item.id": "a" }],
        update: { "items.$[item].value": 2 },
      },
    });
    expect(writeFn.firstCall.args[0].query).to.deep.equal({
      "headers.id": id,
      "body.guard": 1,
    });
    expect(writeFn.firstCall.args[0].arrayFilters).to.deep.equal([
      { "item.id": "a" },
    ]);
    expect(result.view.body).to.deep.equal(formattedWriteResult);
  });
  for (const phase of ["update", "write", "format"])
    it(`propagates the original ${phase} failure`, async () => {
      const failure = new Error(phase);
      const options = {
        writeFn:
          phase === "write"
            ? fake.rejects(failure)
            : fake.resolves(writeResult),
        updateFn: (update) => {
          if (phase === "update") throw failure;
          return update;
        },
        formatFn: fake(() => {
          if (phase === "format") throw failure;
          return formattedWriteResult;
        }),
      };
      let actual;
      try {
        await write(options)({ id, body });
      } catch (error) {
        actual = error;
      }
      expect(actual).to.equal(failure);
      if (phase === "update") expect(options.writeFn).not.to.have.been.called;
      if (phase !== "format") expect(options.formatFn).not.to.have.been.called;
    });
  it("formats a persisted mutation result without writing it again", () => {
    const formatFn = fake.returns(formattedWriteResult);
    const result = formatView({ formatFn }, writeResult);
    expect(result.view.body).to.deep.equal(formattedWriteResult);
    expect(result.view.headers.trace).to.deep.equal([trace1, trace2]);
    expect(result.view.headers.groups).to.equal(writeResultGroups);
    expect(formatFn.firstCall.args[0]).to.deep.equal({
      body: writeResultBody,
      id: writeResultId,
      created: writeResultCreated,
      modified: writeResultModified,
    });
  });
});

describe("Shared view write plan", () => {
  it("sets a bare field, keeps operators, and makes a row only for an unguarded, unpositioned write", () => {
    expect(
      plan({
        query: { "headers.id": "some-id" },
        data: { "body.a": 1, $inc: { "body.b": 2 }, "body.c": 3 },
      }),
    ).to.deep.equal({
      update: { $set: { "body.a": 1, "body.c": 3 }, $inc: { "body.b": 2 } },
      upsert: true,
    });
    for (const [query, data] of [
      [{ "headers.id": "i" }, { "body.things.$.name": "v" }],
      [{ "headers.id": "i" }, { $set: { "body.things.$[e].name": "v" } }],
      [{ "headers.id": "i", "body.status": "active" }, { "body.a": 1 }],
      [{ "headers.id": "i", $or: [{ "body.a": 1 }] }, { "body.a": 2 }],
      [{ "headers.id": "i", $and: [{ $nor: [{ "body.a": 1 }] }] }, {}],
    ])
      expect(plan({ query, data }).upsert).to.equal(false);
  });
});
