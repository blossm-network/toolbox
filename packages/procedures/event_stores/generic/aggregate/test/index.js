import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, stub, match } from "sinon";

import deps from "../deps.js";
import aggregate from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

const root = "some-root";
const action = "some-action";
const eventHash = "some-event-hash";
const eventNonce = "some-event-nonce";
const eventTxId = "some-event-txid";

const aRoot = "some-a-root";
const aService = "some-a-service";
const aNetwork = "some-a-network";
const bRoot = "some-b-root";
const bService = "some-b-service";
const bNetwork = "some-b-network";

const snapshotCreated = "some-snapshot-created";
const eventCreated = "some-event-created";

const event = {
  hash: eventHash,
  headers: {
    nonce: eventNonce,
    root,
    number: 1,
    action,
    created: eventCreated,
  },
  tx: {
    id: eventTxId,
  },
  context: {
    a: {
      root: aRoot,
      service: aService,
      network: aNetwork,
    },
    b: {
      root: bRoot,
      service: bService,
      network: bNetwork,
    },
    c: "some-c",
  },
  payload: { b: 2, c: 2 },
};

const handlers = {
  [action]: (state, payload) => {
    return {
      ...state,
      ...payload,
    };
  },
};

const txId = "some-txid";
const snapshotHash = "some-snapshot-hash";

const envDomain = "some-env-domain";
const envService = "some-env-service";
const envNetwork = "some-env-network";

process.env.DOMAIN = envDomain;
process.env.SERVICE = envService;
process.env.NETWORK = envNetwork;

describe("Mongodb event store aggregate", () => {
  afterEach(() => {
    restore();
  });
  it("should call with the correct params", async () => {
    const findOneResult = {
      hash: snapshotHash,
      headers: {
        root,
        lastEventNumber: 6,
        number: 23,
        nonce: "some-nonce",
        created: snapshotCreated,
      },
      state: { a: 1, b: 1 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        c: "some-c",
      },
      txIds: [txId],
    };
    const eventStreamFnFake = stub().yieldsTo("fn", event);
    const findOneSnapshotFnFake = fake.returns({
      ...findOneResult,
      txIds: [eventTxId],
    });

    const result = await aggregate({
      handlers,
      eventStreamFn: eventStreamFnFake,
      findOneSnapshotFn: findOneSnapshotFnFake,
    })(root);

    expect(eventStreamFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
        "headers.number": { $gt: 6 },
      },
      sort: {
        "headers.number": 1,
      },
      fn: match(() => true),
    });
    expect(findOneSnapshotFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.lastEventNumber": -1,
        "headers.committed": -1,
      },
      select: {
        events: 0,
      },
    });
    expect(result).to.deep.equal({
      headers: {
        root,
        snapshotHash,
        domain: envDomain,
        service: envService,
        network: envNetwork,
        lastEventNumber: 1,
        number: 23,
        nonce: "some-nonce",
        timestamp: eventCreated,
      },
      state: { a: 1, b: 2, c: 2 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        b: {
          root: bRoot,
          service: bService,
          network: bNetwork,
        },
        c: "some-c",
      },
      groups: [],
      txIds: [eventTxId],
    });
  });
  it("should call with the correct params with group adding", async () => {
    const findOneResult = {
      hash: snapshotHash,
      headers: {
        root,
        lastEventNumber: 6,
        number: 23,
        nonce: "some-nonce",
        created: snapshotCreated,
      },
      state: { a: 1, b: 1 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        c: "some-c",
      },
      txIds: [txId],
    };
    const eventStreamFnFake = stub().yieldsTo("fn", {
      ...event,
      groupsAdded: ["some-added-group"],
    });
    const findOneSnapshotFnFake = fake.returns({
      ...findOneResult,
      groups: ["some-group"],
    });

    const result = await aggregate({
      handlers,
      eventStreamFn: eventStreamFnFake,
      findOneSnapshotFn: findOneSnapshotFnFake,
    })(root);

    expect(eventStreamFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
        "headers.number": { $gt: 6 },
      },
      sort: {
        "headers.number": 1,
      },
      fn: match(() => true),
    });
    expect(findOneSnapshotFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.lastEventNumber": -1,
        "headers.committed": -1,
      },
      select: {
        events: 0,
      },
    });
    expect(result).to.deep.equal({
      headers: {
        root,
        snapshotHash,
        domain: envDomain,
        service: envService,
        network: envNetwork,
        lastEventNumber: 1,
        number: 23,
        nonce: "some-nonce",
        timestamp: eventCreated,
      },
      state: { a: 1, b: 2, c: 2 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        b: {
          root: bRoot,
          service: bService,
          network: bNetwork,
        },
        c: "some-c",
      },
      groups: ["some-group", "some-added-group"],
      txIds: [eventTxId, txId],
    });
  });
  it("should call with the correct params with group removing and ignored context", async () => {
    const findOneResult = {
      hash: snapshotHash,
      headers: {
        root,
        lastEventNumber: 6,
        number: 23,
        nonce: "some-nonce",
        created: snapshotCreated,
      },
      state: { a: 1, b: 1 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        c: "some-c",
      },
      txIds: [txId],
    };
    const eventStreamFnFake = stub().yieldsTo("fn", {
      ...event,
      groupsRemoved: [
        {
          root: "some-removed-group-root",
          service: "some-removed-group-service",
          network: "some-removed-group-network",
        },
      ],
      context: {
        a: {
          root: "some-root",
          service: "some-service",
          network: "some-network",
        },
        b: {
          root: bRoot,
          service: bService,
          network: bNetwork,
        },
        c: "some-wrong-c",
      },
    });
    const findOneSnapshotFnFake = fake.returns({
      ...findOneResult,
      groups: [
        {
          root: "some-group-root",
          service: "some-group-service",
          network: "some-group-network",
        },
        {
          root: "some-removed-group-root",
          service: "some-removed-group-service",
          network: "some-removed-group-network",
        },
      ],
    });

    const result = await aggregate({
      handlers,
      eventStreamFn: eventStreamFnFake,
      findOneSnapshotFn: findOneSnapshotFnFake,
    })(root);

    expect(eventStreamFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
        "headers.number": { $gt: 6 },
      },
      sort: {
        "headers.number": 1,
      },
      fn: match(() => true),
    });
    expect(findOneSnapshotFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.lastEventNumber": -1,
        "headers.committed": -1,
      },
      select: {
        events: 0,
      },
    });
    expect(result).to.deep.equal({
      headers: {
        root,
        snapshotHash,
        domain: envDomain,
        service: envService,
        network: envNetwork,
        lastEventNumber: 1,
        number: 23,
        nonce: "some-nonce",
        timestamp: eventCreated,
      },
      state: { a: 1, b: 2, c: 2 },
      context: {
        a: false,
        b: {
          root: bRoot,
          service: bService,
          network: bNetwork,
        },
        c: false,
      },
      groups: [
        {
          root: "some-group-root",
          service: "some-group-service",
          network: "some-group-network",
        },
      ],
      txIds: [eventTxId, txId],
    });
  });
  it("should call with the correct params if includeEvents and theres a timestamp and eventLimit ", async () => {
    const findOneResult = {
      hash: snapshotHash,
      headers: {
        root,
        lastEventNumber: 6,
        number: 23,
        nonce: "some-nonce",
        created: snapshotCreated,
      },
      state: { a: 1, b: 1 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        c: "some-c",
      },
      txIds: [txId],
    };
    const eventStreamFnFake = stub().yieldsTo("fn", event);
    const findOneSnapshotFnFake = fake.returns(findOneResult);

    const timestamp = "some-timestamp";
    const eventLimit = "some-event-limit";

    const result = await aggregate({
      handlers,
      eventStreamFn: eventStreamFnFake,
      findOneSnapshotFn: findOneSnapshotFnFake,
    })(root, { includeEvents: true, eventLimit, timestamp });

    expect(eventStreamFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
        "headers.number": { $gt: 6 },
        "headers.committed": { $lte: timestamp },
      },
      sort: {
        "headers.number": 1,
      },
      limit: eventLimit,
      fn: match(() => true),
    });
    expect(findOneSnapshotFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
        "headers.committed": { $lte: timestamp },
      },
      sort: {
        "headers.lastEventNumber": -1,
        "headers.committed": -1,
      },
      select: {
        events: 0,
      },
    });
    expect(result).to.deep.equal({
      headers: {
        root,
        snapshotHash,
        domain: envDomain,
        service: envService,
        network: envNetwork,
        lastEventNumber: 1,
        number: 23,
        nonce: "some-nonce",
        timestamp: eventCreated,
      },
      state: { a: 1, b: 2, c: 2 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        b: {
          root: bRoot,
          service: bService,
          network: bNetwork,
        },
        c: "some-c",
      },
      events: [event],
      groups: [],
      txIds: [eventTxId, txId],
    });
  });
  it("should call with the correct params with no events", async () => {
    const findOneResult = {
      hash: snapshotHash,
      headers: {
        root,
        lastEventNumber: 6,
        number: 23,
        nonce: "some-nonce",
        created: snapshotCreated,
      },
      state: { a: 1, b: 1 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        c: "some-c",
      },
      txIds: [txId],
    };
    const eventStreamFnFake = fake();
    const findOneSnapshotFnFake = fake.returns(findOneResult);

    const result = await aggregate({
      handlers,
      eventStreamFn: eventStreamFnFake,
      findOneSnapshotFn: findOneSnapshotFnFake,
    })(root);

    expect(eventStreamFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
        "headers.number": { $gt: 6 },
      },
      sort: {
        "headers.number": 1,
      },
      fn: match(() => true),
    });
    expect(findOneSnapshotFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.lastEventNumber": -1,
        "headers.committed": -1,
      },
      select: {
        events: 0,
      },
    });
    expect(result).to.deep.equal({
      headers: {
        lastEventNumber: 6,
        number: 23,
        nonce: "some-nonce",
        domain: envDomain,
        service: envService,
        network: envNetwork,
        root,
        snapshotHash,
        timestamp: snapshotCreated,
      },
      state: { a: 1, b: 1 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        c: "some-c",
      },
      groups: [],
      txIds: [txId],
    });
  });
  it("should call with the correct params with no snapshot found", async () => {
    const eventStreamFnFake = stub().yieldsTo("fn", event);
    const findOneSnapshotFnFake = fake();

    const result = await aggregate({
      handlers,
      eventStreamFn: eventStreamFnFake,
      findOneSnapshotFn: findOneSnapshotFnFake,
    })(root);

    expect(eventStreamFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.number": 1,
      },
      fn: match(() => true),
    });
    expect(findOneSnapshotFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.lastEventNumber": -1,
        "headers.committed": -1,
      },
      select: {
        events: 0,
      },
    });
    expect(result).to.deep.equal({
      headers: {
        root,
        lastEventNumber: 1,
        domain: envDomain,
        service: envService,
        network: envNetwork,
        timestamp: eventCreated,
      },
      state: { b: 2, c: 2 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        b: {
          root: bRoot,
          service: bService,
          network: bNetwork,
        },
        c: "some-c",
      },
      groups: [],
      txIds: [eventTxId],
    });
  });
  it("should call with the correct params with no snapshot or events found", async () => {
    const eventStreamFnFake = fake();
    const findOneSnapshotFnFake = fake();

    const result = await aggregate({
      handlers,
      eventStreamFn: eventStreamFnFake,
      findOneSnapshotFn: findOneSnapshotFnFake,
    })(root);

    expect(eventStreamFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.number": 1,
      },
      fn: match(() => true),
    });
    expect(findOneSnapshotFnFake).to.have.been.calledWith({
      query: {
        "headers.root": root,
      },
      sort: {
        "headers.lastEventNumber": -1,
        "headers.committed": -1,
      },
      select: {
        events: 0,
      },
    });
    expect(result).to.be.undefined;
  });
  it("should throw if a handler isn't specified", async () => {
    const findOneResult = {
      hash: snapshotHash,
      headers: {
        root,
        lastEventNumber: 6,
        number: 23,
        created: snapshotCreated,
      },
      state: { a: 1, b: 1 },
      context: {
        a: {
          root: aRoot,
          service: aService,
          network: aNetwork,
        },
        c: "some-c",
      },
      txIds: [txId],
    };
    const eventStreamFnFake = stub().yieldsTo("fn", event);
    const findOneSnapshotFnFake = fake.returns(findOneResult);

    const error = new Error();
    const messageFake = fake.returns(error);
    replace(deps, "badRequestError", {
      message: messageFake,
    });
    try {
      await aggregate({
        handlers: {},
        eventStreamFn: eventStreamFnFake,
        findOneSnapshotFn: findOneSnapshotFnFake,
      })(root);

      //shouldn't get called
      expect(1).to.equal(2);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "Event handler not specified.",
        {
          info: {
            action,
          },
        },
      );
      expect(e).to.equal(error);
    }
  });
  const identity = { root: "a", service: "s", network: "n" };
  const transitions = [
    [[null, identity], false],
    [[identity, null], false],
    [[null, null], null],
    [["scalar", null], false],
    [[null, "scalar"], false],
    [["scalar", "scalar"], "scalar"],
    [["scalar", "other"], false],
    [[identity, { ...identity }], identity],
    [[identity, { ...identity, service: "other" }], false],
    [[identity, { ...identity, network: "other" }], false],
    [[identity, { ...identity, root: "b" }, identity], false],
    [[identity, null, identity], false],
  ];
  for (const mode of ["events", "snapshot"])
    for (const [values, expected] of transitions) {
      it(`replays context values ${JSON.stringify(values)} from ${mode} without losing conflict semantics`, async () => {
        const result = await aggregate({
          findOneSnapshotFn: async () =>
            mode === "snapshot"
              ? {
                  hash: "snapshot",
                  headers: {
                    root: "root",
                    nonce: "root_0",
                    number: 0,
                    lastEventNumber: 0,
                    created: "2026-10-22",
                  },
                  state: {},
                  context: { value: values[0] },
                  groups: [],
                  txIds: [],
                }
              : undefined,
          eventStreamFn: async ({ query, fn }) => {
            const after = query["headers.number"]?.$gt ?? -1;
            for (const [number, value] of values.entries())
              if (number > after)
                await fn({
                  headers: { action: "set", number, created: "2026-10-22" },
                  payload: {},
                  context: { value },
                  tx: {},
                });
          },
          handlers: { set: () => ({}) },
        })("root");
        expect(result.context.value).to.deep.equal(expected);
      });
    }

  it("does not mutate snapshot.context or aggregate.events[0].context during replay", async () => {
    const firstEventContext = { a: "one", shared: "v1" };
    const secondEventContext = { b: "two", shared: "v2" };
    const eventResult = await aggregate({
      findOneSnapshotFn: async () => undefined,
      eventStreamFn: async ({ fn }) => {
        await fn({
          headers: { action: "set", number: 0, created: "2026-10-22" },
          payload: {},
          context: firstEventContext,
          tx: {},
        });
        await fn({
          headers: { action: "set", number: 1, created: "2026-10-22" },
          payload: {},
          context: secondEventContext,
          tx: {},
        });
      },
      handlers: { set: () => ({ ok: true }) },
    })("root", { includeEvents: true });

    expect(eventResult.context).to.deep.equal({
      a: "one",
      b: "two",
      shared: false,
    });
    expect(firstEventContext).to.deep.equal({ a: "one", shared: "v1" });
    expect(eventResult.events[0].context).to.deep.equal({
      a: "one",
      shared: "v1",
    });

    const snapshotContext = { a: "one", shared: "v1" };
    const snapshotResult = await aggregate({
      findOneSnapshotFn: async () => ({
        hash: "snapshot",
        headers: {
          root: "root",
          nonce: "root_0",
          number: 0,
          lastEventNumber: 0,
          created: "2026-10-22",
        },
        state: { ok: true },
        context: snapshotContext,
        groups: [],
        txIds: [],
      }),
      eventStreamFn: async ({ fn }) => {
        await fn({
          headers: { action: "set", number: 1, created: "2026-10-22" },
          payload: {},
          context: secondEventContext,
          tx: {},
        });
      },
      handlers: { set: () => ({ ok: true }) },
    })("root");

    expect(snapshotResult.context).to.deep.equal({
      a: "one",
      b: "two",
      shared: false,
    });
    expect(snapshotContext).to.deep.equal({ a: "one", shared: "v1" });
  });
  it("preserves falsy aggregate states (0, false, empty string, null) across replay and return", async () => {
    for (const initial of [0, false, "", null]) {
      const seenStates = [];
      const result = await aggregate({
        findOneSnapshotFn: async () => undefined,
        eventStreamFn: async ({ fn }) => {
          await fn({
            headers: { action: "set", number: 0, created: "2026-12-21" },
            payload: initial,
            context: {},
            tx: {},
          });
          await fn({
            headers: { action: "check", number: 1, created: "2026-12-21" },
            payload: initial,
            context: {},
            tx: {},
          });
        },
        handlers: {
          set: (prev, payload) => {
            seenStates.push(prev);
            return payload;
          },
          check: (prev, payload) => {
            seenStates.push(prev);
            return payload;
          },
        },
      })("root");

      expect(seenStates).to.deep.equal([{}, initial]);
      expect(result).to.be.an("object");
      expect(result.state).to.equal(initial);
      expect(result.headers.lastEventNumber).to.equal(1);
    }
  });

  it("applies event upcasters before handlers and ignores snapshots with stale schemaVersion", async () => {
    const seenPayloads = [];
    const result = await aggregate({
      schemaVersion: 2,
      upcasters: {
        create: (payload) => ({ ...payload, migrated: true }),
      },
      findOneSnapshotFn: async () => ({
        hash: "old-snap",
        headers: {
          root: "root",
          nonce: "root_0",
          number: 0,
          lastEventNumber: 0,
          schemaVersion: 1,
          created: "2026-12-20",
        },
        state: { stale: true },
        context: {},
        groups: [],
        txIds: [],
      }),
      eventStreamFn: async ({ fn }) => {
        await fn({
          headers: { action: "create", number: 0, created: "2026-12-20" },
          payload: { name: "ada" },
          context: {},
          tx: {},
        });
      },
      handlers: {
        create: (_prev, payload) => {
          seenPayloads.push(payload);
          return payload;
        },
      },
    })("root");

    expect(seenPayloads).to.deep.equal([{ name: "ada", migrated: true }]);
    expect(result.state).to.deep.equal({ name: "ada", migrated: true });
    expect(result.headers.lastEventNumber).to.equal(0);
  });
});
