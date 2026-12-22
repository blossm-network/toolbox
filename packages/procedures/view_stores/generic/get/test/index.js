import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, stub } from "sinon";

import get from "../index.js";
import deps from "../deps.js";

chai.use(sinonChai);
const { expect } = chai;

const obj = { a: "some-obj" };
const sort = { a: "1" };

const count = "some-count";
const txId0 = "some-tx-id0";
const txId1 = "some-tx-id1";
const txId2 = "some-tx-id2";
const id = "some-id";
const created = "some-created";
const modified = "some-modified";
const foundContext = "some-found-context";

const envContext = "some-env-context";
const envContextRoot = "some-env-context-root";
const envContextService = "some-env-context-service";
const envContextNetwork = "some-env-context-network";

const envName = "some-env-name";
const envNetwork = "some-env-network";
const coreNetwork = "some-base-network";

const nextUrl = "some-next-url";

const context = {
  [envContext]: {
    root: envContextRoot,
    service: envContextService,
    network: envContextNetwork,
  },
};

process.env.NAME = envName;
process.env.NETWORK = envNetwork;
process.env.CORE_NETWORK = coreNetwork;

describe("View store get", () => {
  it("should preserve null and empty objects and parse markers recursively in query arrays", async () => {
    let received;
    const handler = get({
      findFn: async ({ query }) => {
        received = query;
        return [];
      },
      countFn: async () => 0,
    });
    await handler(
      {
        query: {
          context,
          query: {
            number: { $in: ["#2", "#3"] },
            nested: { $in: { 0: { created: "@2020-12-09T02:50:59.076Z" } } },
            nullable: null,
            object: {},
            array: [],
          },
        },
        params: {},
      },
      { send: () => {} },
    );
    expect(received).to.include.keys("body.nullable");
    expect(received["body.number"]).to.deep.equal({ $in: [2, 3] });
    expect(received["body.nested"]).to.deep.equal({
      $in: [{ created: new Date("2020-12-09T02:50:59.076Z") }],
    });
    expect(received["body.nullable"]).to.equal(null);
    expect(received["body.object"]).to.deep.equal({});
    expect(received["body.array"]).to.deep.equal([]);
  });

  it("should reject unsafe pagination before querying persistence", async () => {
    const findFn = fake.resolves([]);
    const countFn = fake.resolves(0);
    for (const pagination of [
      { limit: "0" },
      { limit: "10001" },
      { limit: null },
      { limit: true },
      { limit: [1] },
      { limit: "-1" },
      { limit: "1.5" },
      { limit: "not-a-number" },
      { skip: "-1" },
      { skip: "9007199254740992" },
    ]) {
      let error;
      try {
        await get({ findFn, countFn })(
          { query: { context, ...pagination }, params: {} },
          { send: () => {} },
        );
      } catch (caught) {
        error = caught;
      }
      expect(error && error.statusCode).to.equal(400);
    }
    expect(findFn).not.to.have.been.called;
    expect(countFn).not.to.have.been.called;
  });

  it("should refuse a query, sort or search outside the shared grammar before persistence", async () => {
    const findFn = fake.resolves([]);
    const countFn = fake.resolves(0);
    for (const [given, options] of [
      [{ query: { $where: "sleep(1000)" } }],
      [{ query: { a: "#1oops" } }],
      [{ query: { a: "#1.5" } }],
      [{ query: { a: "#9007199254740993" } }],
      [{ query: { a: "@not-a-date" } }],
      [{ query: { a: { $near: ["#0", "#0"] } } }],
      [{ sort: { a: "up" } }],
      [{ text: "a".repeat(300) }],
      // What the view's own hook adds is held to the same grammar.
      [{}, { queryFn: () => ({ a: { $bitsAllSet: 1 } }) }],
    ]) {
      let error;
      try {
        await get({ findFn, countFn, ...options })(
          { query: { context, ...given }, params: {} },
          { send: () => {} },
        );
      } catch (caught) {
        error = caught;
      }
      expect(error && error.statusCode).to.equal(400);
    }
    expect(findFn).not.to.have.been.called;
    expect(countFn).not.to.have.been.called;
  });

  it("should keep and/or at the top of a query, with its fields under the body", async () => {
    const findFn = fake.resolves([]);
    await get({ findFn, countFn: fake.resolves(0) })(
      {
        query: {
          context,
          query: { $or: [{ a: "#1" }, { b: { $exists: "false" } }] },
        },
        params: {},
      },
      { send: () => {} },
    );
    expect(findFn.lastCall.args[0].query.$or).to.deep.equal([
      { "body.a": 1 },
      { "body.b": { $exists: false } },
    ]);
  });

  it("should forward accepted pagination bounds and defaults", async () => {
    const findFn = fake.resolves([]);
    const countFn = fake.resolves(0);
    for (const [pagination, limit, skip] of [
      [{}, 51, 0],
      [{ limit: "1", skip: "0" }, 2, 0],
      [{ limit: 10000, skip: 9007199254740991 }, 10001, 9007199254740991],
    ]) {
      await get({ findFn, countFn })(
        { query: { context, ...pagination }, params: {} },
        { send: () => {} },
      );
      expect(findFn.lastCall.args[0]).to.include({ limit, skip });
    }
  });

  beforeEach(() => {
    process.env.CONTEXT = envContext;
  });
  afterEach(() => {
    restore();
  });

  it("should call with the correct params", async () => {
    const results = [];
    const formattedResults = [];

    const formatFake = stub();
    for (let i = 0; i < 51; i++) {
      results.push({
        body: obj,
        headers: { id, created, modified, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      });
      if (i < 50) {
        const formattedResult = { i: "something" };
        formattedResults.push(formattedResult);
        formatFake.onCall(i).returns(formattedResult);
      }
    }
    const findFake = fake.returns(results);
    const countFake = fake.returns(200);

    const query = {
      "some-query-key": { a: "b" },
      "some-other-query-key": "#2",
      "another-query-key": "@2020-12-09T02:50:59.076Z",
      "even-another-query-key": { 0: "some-0", 1: "some-1" },
    };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const req = {
      query: {
        sort,
        context,
        query,
        includeCount: "true",
      },
      params: {
        id,
      },
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };
    await get({ findFn: findFake, countFn: countFake, formatFn: formatFake })(
      req,
      res,
    );
    expect(findFake).to.have.been.calledWith({
      limit: 51,
      skip: 0,
      sort: { "body.a": 1 },
      query: {
        "body.some-query-key": { a: "b" },
        "body.some-other-query-key": 2,
        "body.another-query-key": new Date("2020-12-09T02:50:59.076Z"),
        "body.even-another-query-key": ["some-0", "some-1"],
        "headers.id": id,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.have.been.calledWith({
      query: {
        "body.some-query-key": { a: "b" },
        "body.some-other-query-key": 2,
        "body.another-query-key": new Date("2020-12-09T02:50:59.076Z"),
        "body.even-another-query-key": ["some-0", "some-1"],
        "headers.id": id,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    const expectedNextCursor = deps.viewQuery.encodeCursor({
      sort: { "body.a": 1 },
      values: [obj.a],
      id,
    });
    expect(urlEncodeQueryDataFake).to.have.been.calledWith(
      `https://v.${envContext}.${envNetwork}/${envName}`,
      {
        sort: { a: "1" },
        query,
        cursor: expectedNextCursor,
        limit: 50,
        includeCount: true,
      },
    );
    for (let i = 0; i < 50; i++) {
      expect(formatFake.getCall(i)).to.have.been.calledWith({
        body: results[i].body,
        id: results[i].headers.id,
        created,
        modified,
      });
    }
    expect(sendFake).to.have.been.calledWith({
      content: formattedResults.map((r) => ({
        body: r,
        headers: {
          id,
          context: foundContext,
          trace: [txId0, txId1, txId2],
        },
      })),
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
      next: nextUrl,
      nextCursor: expectedNextCursor,
      count: 200,
    });
  });
  it("should call with the correct params exporting to csv", async () => {
    const results = [];
    const formattedResults = [];

    const formatFake = stub();
    for (let i = 0; i < 50; i++) {
      results.push({
        body: obj,
        headers: { id, created, modified, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      });
      const formattedResult = { i: "something" };
      formattedResults.push(formattedResult);
      formatFake.onCall(i).returns(formattedResult);
    }
    const findFake = fake.returns(results);
    const countFake = fake.returns(200);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const req = {
      query: {
        sort,
        context,
        query,
        download: "csv",
      },
      params: {
        id,
      },
    };

    const writeHeadFake = fake();
    const endFake = fake();
    const res = {
      writeHead: writeHeadFake,
      end: endFake,
    };
    const csvData = { some: "csv-data" };
    const csvField = "some-field";

    const formatCsvFn = fake.returns(csvData);
    const fieldsFn = fake.returns([csvField]);

    const formatCsv = {
      fieldsFn,
      fn: formatCsvFn,
    };

    const csvResult = "some-csv-result";
    const jsonToCsvFake = fake.returns(csvResult);
    replace(deps, "jsonToCsv", jsonToCsvFake);

    await get({
      formatCsv,
      findFn: findFake,
      countFn: countFake,
      formatFn: formatFake,
    })(req, res);

    expect(findFake).to.have.been.calledWith({
      limit: 50,
      skip: 0,
      sort: { "body.a": 1 },
      query: {
        "body.some-query-key": 1,
        "headers.id": id,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.not.have.been.called;
    expect(jsonToCsvFake).to.have.been.calledWith({
      data: results.map((result) => ({
        id: result.headers.id,
        some: "csv-data",
      })),
      fields: ["some-field", "id"],
    });
    expect(fieldsFn).to.have.been.calledWith(results.map((r) => r.body));

    for (let i = 0; i < results.length; i++) {
      expect(formatCsvFn.getCall(i)).to.have.been.calledWith(results[i].body);
    }
    expect(writeHeadFake).to.have.been.calledWith(200, {
      "Content-Type": "text/csv",
      "Content-Disposition": "attachment",
    });
    expect(endFake).to.have.been.calledWith(csvResult);
  });
  it("should call with the correct params with no env context, group as true, text in query, update keys", async () => {
    const results = [];
    const formattedResults = [];

    const formatFake = stub();
    for (let i = 0; i < 51; i++) {
      results.push({
        body: {
          ...obj,
          "some-other-query-key": { a: { b: 2 } },
        },
        headers: { id, created, modified, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      });
      if (i < 50) {
        const formattedResult = { i: "something" };
        formattedResults.push(formattedResult);
        formatFake.onCall(i).returns(formattedResult);
      }
    }
    const findFake = fake.returns(results);
    const countFake = fake.returns(200);

    const query = {
      "some-query-key": 1,
      "another-query-key": 3,
    };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const token = "some-token";
    const text = "some-text";
    const req = {
      query: {
        sort,
        context: {
          ...context,
          principal: {
            root: "some-context-principal-root",
          },
        },
        query: {
          ...query,
          "some-other-query-key.a.b": "something",
        },
        text,
        includeCount: "true",
      },
      headers: { "blossm-token": token },
      params: {
        id,
      },
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };
    delete process.env.CONTEXT;
    const groups = "some-groups";
    const groupsLookupFnFake = fake.returns(groups);
    await get({
      findFn: findFake,
      countFn: countFake,
      formatFn: formatFake,
      group: true,
      groupsLookupFn: groupsLookupFnFake,
      updateKeys: ["some-other-query-key.a.b"],
    })(req, res);

    expect(findFake).to.have.been.calledWith({
      limit: 51,
      skip: 0,
      sort: { "body.a": 1 },
      text,
      query: {
        "body.some-query-key": 1,
        "body.another-query-key": 3,
        "body.some-other-query-key.a.b": "something",
        "headers.id": id,
        "headers.groups": {
          $elemMatch: {
            $in: groups,
          },
        },
      },
    });
    expect(countFake).to.have.been.calledWith({
      text,
      query: {
        "body.some-query-key": 1,
        "body.another-query-key": 3,
        "body.some-other-query-key.a.b": "something",
        "headers.id": id,
        "headers.groups": {
          $elemMatch: {
            $in: groups,
          },
        },
      },
    });
    expect(groupsLookupFnFake).to.have.been.calledWith({
      token,
      context: req.query.context,
    });
    expect(urlEncodeQueryDataFake).to.have.been.calledWith(
      `https://v.${envNetwork}/${envName}`,
      {
        sort: { a: "1" },
        query: {
          ...query,
          "some-other-query-key.a.b": "something",
        },
        text,
        skip: 50,
        limit: 50,
        includeCount: true,
      },
    );
    for (let i = 0; i < 50; i++) {
      expect(formatFake.getCall(i)).to.have.been.calledWith({
        body: results[i].body,
        id: results[i].headers.id,
        created,
        modified,
      });
    }
    expect(sendFake).to.have.been.calledWith({
      content: formattedResults.map((r) => ({
        body: r,
        headers: {
          id,
          context: foundContext,
          trace: [txId0, txId1, txId2],
        },
      })),
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&network=some-env-network&key=2&principal=some-context-principal-root",
      next: nextUrl,
      count: 200,
    });
  });
  it("should call with the correct params with emptyFn", async () => {
    const findFake = fake.returns([]);
    const countFake = fake.returns(200);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const req = {
      query: {
        sort,
        context,
        query,
        includeCount: "true",
      },
      params: {
        id,
      },
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const someEmptyFnResponse = "some-empty-fn-response";
    const emptyFnFake = fake.returns(someEmptyFnResponse);

    await get({
      findFn: findFake,
      countFn: countFake,
      emptyFn: emptyFnFake,
    })(req, res);

    expect(findFake).to.have.been.calledWith({
      limit: 51,
      skip: 0,
      sort: { "body.a": 1 },
      query: {
        "body.some-query-key": 1,
        "headers.id": id,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.have.been.calledWith({
      query: {
        "body.some-query-key": 1,
        "headers.id": id,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(urlEncodeQueryDataFake).to.not.have.been.called;
    expect(emptyFnFake).to.have.been.calledWith(query);
    expect(sendFake).to.have.been.calledWith({
      content: someEmptyFnResponse,
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
      count: 200,
    });
  });
  it("should call with the correct params if limit reached", async () => {
    const row = {
      body: obj,
      headers: { id, created, modified, context: foundContext },
      trace: {
        "some-service": { "some-domain": [txId0] },
        "some-other-service": { "some-other-domain": [txId1] },
        "amother-service": { "another-domain": [txId2] },
      },
    };
    const findFake = fake.returns([row, { ...row, headers: { ...row.headers, id: "next-id" } }]);
    const formattedResult = { formatted: "result " };
    const formatFake = fake.returns(formattedResult);
    const countFake = fake.returns(3);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const skip = "1";
    const limit = "1";

    const req = {
      query: {
        sort,
        context,
        query,
        skip,
        limit,
        includeCount: "true",
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };
    await get({ findFn: findFake, countFn: countFake, formatFn: formatFake })(
      req,
      res,
    );
    expect(findFake).to.have.been.calledWith({
      limit: 2,
      skip: 1,
      sort: { "body.a": 1 },
      query: {
        "body.some-query-key": 1,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.have.been.calledWith({
      query: {
        "body.some-query-key": 1,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    const expectedNextCursor = deps.viewQuery.encodeCursor({
      sort: { "body.a": 1 },
      values: [obj.a],
      id,
    });
    expect(urlEncodeQueryDataFake).to.have.been.calledWith(
      `https://v.${envContext}.${envNetwork}/${envName}`,
      {
        sort: { a: "1" },
        query,
        cursor: expectedNextCursor,
        limit: 1,
        includeCount: true,
      },
    );
    expect(formatFake.getCall(0)).to.have.been.calledWith({
      body: obj,
      id,
      created,
      modified,
    });
    expect(formatFake).to.have.been.calledOnce;
    expect(sendFake).to.have.been.calledWith({
      content: [
        {
          body: formattedResult,
          headers: {
            id,
            context: foundContext,
            trace: [txId0, txId1, txId2],
          },
        },
      ],
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
      next: nextUrl,
      nextCursor: expectedNextCursor,
      count: 3,
    });
  });
  it("should call with the correct params if all objects already retrieved with skip and limit, duplicate txId", async () => {
    const findFake = fake.returns([
      {
        body: obj,
        headers: { id, created, modified, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId0] },
        },
      },
    ]);
    const formattedResult = { some: "result" };
    const formatFake = fake.returns(formattedResult);
    const countFake = fake.returns(1);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const skip = "0";
    const limit = "1";

    const req = {
      query: {
        sort,
        context,
        query,
        skip,
        limit,
        includeCount: "true",
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };
    await get({ findFn: findFake, countFn: countFake, formatFn: formatFake })(
      req,
      res,
    );
    expect(findFake).to.have.been.calledWith({
      limit: 2,
      skip: 0,
      sort: { "body.a": 1 },
      query: {
        "body.some-query-key": 1,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.have.been.calledWith({
      query: {
        "body.some-query-key": 1,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(urlEncodeQueryDataFake).to.not.have.been.called;
    expect(formatFake.getCall(0)).to.have.been.calledWith({
      body: obj,
      id,
      created,
      modified,
    });
    expect(formatFake).to.have.been.calledOnce;
    expect(sendFake).to.have.been.calledWith({
      content: [
        {
          body: formattedResult,
          headers: {
            id,
            context: foundContext,
            trace: [txId0, txId1],
          },
        },
      ],
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
      count: 1,
    });
  });
  it("should call with the correct params with no query and txId in headers", async () => {
    const findFake = fake.returns([
      {
        body: obj,
        headers: {
          id,
          created,
          modified,
          context: foundContext,
        },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      },
    ]);
    const formattedResult = { some: "result" };
    const formatFake = fake.returns(formattedResult);
    const countFake = fake.returns(count);

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const req = {
      query: {
        context,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };
    await get({ findFn: findFake, countFn: countFake, formatFn: formatFake })(
      req,
      res,
    );
    expect(findFake).to.have.been.calledWith({
      limit: 51,
      skip: 0,
      query: {
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.not.have.been.called;
    expect(urlEncodeQueryDataFake).to.not.have.been.called;
    expect(formatFake.getCall(0)).to.have.been.calledWith({
      body: obj,
      id,
      created,
      modified,
    });
    expect(formatFake).to.have.been.calledOnce;
    expect(sendFake).to.have.been.calledWith({
      content: [
        {
          body: formattedResult,
          headers: { trace: [txId0, txId1, txId2], id, context: foundContext },
        },
      ],
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
    });
  });

  it("rejects cursor combined with skip, text/vector, or mismatched sort", async () => {
    const findFake = fake.resolves([]);
    const validCursor = deps.viewQuery.encodeCursor({
      sort: { "body.a": 1 },
      values: [1],
      id: "row-1",
    });

    for (const badQuery of [
      { context, sort, cursor: validCursor, skip: "1" },
      { context, sort, cursor: validCursor, text: "hello" },
      { context, sort, cursor: validCursor, vector: "0.1,0.2" },
      { context, sort: { b: "1" }, cursor: validCursor },
    ]) {
      let caught;
      try {
        await get({ findFn: findFake })(
          { query: badQuery, params: {} },
          { send: fake() },
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).to.exist;
      expect(caught.statusCode).to.equal(400);
    }
    expect(findFake).to.not.have.been.called;
  });

  it("forwards vector and vectorField to findFn", async () => {
    const findFake = fake.resolves([]);
    await get({ findFn: findFake })(
      {
        query: {
          context,
          vector: "[0.25,-0.5,1]",
          vectorField: "embedding",
        },
        params: {},
      },
      { send: fake() },
    );
    expect(findFake.lastCall.args[0]).to.include({
      vectorField: "embedding",
    });
    expect(findFake.lastCall.args[0].vector).to.deep.equal([0.25, -0.5, 1]);
  });
  it("should call with the correct params with no params, one as true", async () => {
    const findFake = fake.returns([
      {
        body: obj,
        headers: { id, created, modified, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      },
    ]);
    const formattedResult = { formatted: "result" };
    const formatFake = fake.returns(formattedResult);
    const countFake = fake.returns(count);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const req = {
      query: {
        sort,
        context,
        query,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const otherQuery = { "some-other-query-key": 1 };
    const otherSort = { "some-other-sort-key": 1 };
    const queryFnFake = fake.returns(otherQuery);
    const sortFnFake = fake.returns(otherSort);
    delete process.env.DOMAIN;
    await get({
      findFn: findFake,
      countFn: countFake,
      one: true,
      queryFn: queryFnFake,
      sortFn: sortFnFake,
      formatFn: formatFake,
    })(req, res);
    expect(queryFnFake).to.have.been.calledWith(query);
    expect(sortFnFake).to.have.been.calledWith(sort);
    expect(findFake).to.have.been.calledWith({
      limit: 1,
      skip: 0,
      sort: { "body.some-other-sort-key": 1 },
      query: {
        "body.some-other-query-key": 1,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.not.have.been.called;
    expect(formatFake).to.have.been.calledWith({
      body: obj,
      id,
      created,
      modified,
    });
    expect(sendFake).to.have.been.calledWith({
      content: {
        body: formattedResult,
        headers: { trace: [txId0, txId1, txId2], id, context: foundContext },
      },
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
    });
  });
  it("should call with the correct params with bootstrap as true", async () => {
    const findFake = fake.returns([
      {
        body: obj,
        headers: { id, created, modified, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      },
    ]);
    const formattedResult = { formatted: "result" };
    const formatFake = fake.returns(formattedResult);
    const countFake = fake.returns(count);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const bootstrapContext = "some-bootstrap-context";
    const bootstrapRoot = "some-bootstrap-root";
    const req = {
      query: {
        sort,
        context: {
          ...context,
          [bootstrapContext]: {
            root: bootstrapRoot,
          },
        },
        query,
        bootstrap: true,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const otherQuery = { "some-other-query-key": 1 };
    const queryFnFake = fake.returns(otherQuery);
    delete process.env.DOMAIN;
    process.env.BOOTSTRAP_CONTEXT = bootstrapContext;
    await get({
      findFn: findFake,
      countFn: countFake,
      queryFn: queryFnFake,
      formatFn: formatFake,
    })(req, res);
    expect(queryFnFake).to.have.been.calledWith(query);
    expect(findFake).to.have.been.calledWith({
      limit: 1,
      skip: 0,
      query: {
        "headers.id": bootstrapRoot,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.not.have.been.called;
    expect(formatFake).to.have.been.calledWith({
      body: obj,
      id,
      created,
      modified,
    });
    expect(sendFake).to.have.been.calledWith({
      content: {
        body: formattedResult,
        headers: { trace: [txId0, txId1, txId2], id, context: foundContext },
      },
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
    });
  });
  it("should call with the correct params with bootstrap as true, ignoring a call to group", async () => {
    const findFake = fake.returns([
      {
        body: obj,
        headers: { id, created, modified, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      },
    ]);
    const formattedResult = { formatted: "result" };
    const formatFake = fake.returns(formattedResult);
    const countFake = fake.returns(count);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const bootstrapContext = "some-bootstrap-context";
    const bootstrapRoot = "some-bootstrap-root";
    const req = {
      query: {
        sort,
        context: {
          ...context,
          [bootstrapContext]: {
            root: bootstrapRoot,
          },
        },
        query,
        bootstrap: true,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const otherQuery = { "some-other-query-key": 1 };
    const queryFnFake = fake.returns(otherQuery);
    delete process.env.DOMAIN;
    process.env.BOOTSTRAP_CONTEXT = bootstrapContext;
    const groupsLookupFnFake = fake();
    await get({
      findFn: findFake,
      countFn: countFake,
      queryFn: queryFnFake,
      formatFn: formatFake,
      groupsLookupFn: groupsLookupFnFake,
      group: true,
    })(req, res);
    expect(groupsLookupFnFake).to.not.have.been.called;
    expect(queryFnFake).to.have.been.calledWith(query);
    expect(findFake).to.have.been.calledWith({
      limit: 1,
      skip: 0,
      query: {
        "headers.id": bootstrapRoot,
        "headers.context": {
          root: envContextRoot,
          domain: "some-env-context",
          service: envContextService,
          network: envContextNetwork,
        },
      },
    });
    expect(countFake).to.not.have.been.called;
    expect(formatFake).to.have.been.calledWith({
      body: obj,
      id,
      created,
      modified,
    });
    expect(sendFake).to.have.been.calledWith({
      content: {
        body: formattedResult,
        headers: { trace: [txId0, txId1, txId2], id, context: foundContext },
      },
      updates:
        "https://f.updates.system.some-base-network/channel?name=some-env-name&context=some-env-context&network=some-env-network",
    });
  });
  it("should throw with bootstrap as true without env variable", async () => {
    const findFake = fake.returns([
      {
        body: obj,
        headers: { id, context: foundContext },
        trace: {
          "some-service": { "some-domain": [txId0] },
          "some-other-service": { "some-other-domain": [txId1] },
          "amother-service": { "another-domain": [txId2] },
        },
      },
    ]);
    const formattedResult = { formatted: "result" };
    const formatFake = fake.returns(formattedResult);
    const countFake = fake.returns(count);

    const query = { "some-query-key": 1 };

    const urlEncodeQueryDataFake = fake.returns(nextUrl);
    replace(deps, "urlEncodeQueryData", urlEncodeQueryDataFake);

    const bootstrapContext = "some-bootstrap-context";
    const bootstrapRoot = "some-bootstrap-root";
    const req = {
      query: {
        sort,
        context: {
          ...context,
          [bootstrapContext]: {
            root: bootstrapRoot,
          },
        },
        query,
        bootstrap: true,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const otherQuery = { "some-other-query-key": 1 };
    const queryFnFake = fake.returns(otherQuery);
    delete process.env.DOMAIN;
    delete process.env.BOOTSTRAP_CONTEXT;

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "forbiddenError", {
      message: messageFake,
    });

    try {
      process.env.BOOTSTRAP_CONTEXT = "something";
      await get({
        findFn: findFake,
        countFn: countFake,
        queryFn: queryFnFake,
        formatFn: formatFake,
      })(req, res);
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "There isn't a context to bootstrap.",
      );
      expect(e).to.equal(error);
    }
  });
  it("should throw correctly if bootstrap forbidden", async () => {
    const findFake = fake.returns([]);
    const countFake = fake.returns(0);

    const req = {
      query: {
        context: {
          [envContext]: {},
        },
        bootstrap: true,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "forbiddenError", {
      message: messageFake,
    });

    try {
      process.env.BOOTSTRAP_CONTEXT = "something";
      await get({ findFn: findFake, countFn: countFake })(req, res);
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "There isn't a context to bootstrap.",
      );
      expect(e).to.equal(error);
    }
  });
  it("should throw correctly if context forbidden", async () => {
    const findFake = fake.returns([]);
    const countFake = fake.returns(0);

    const req = {
      query: {
        context: {},
        bootstrap: true,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "forbiddenError", {
      message: messageFake,
    });

    try {
      process.env.CONTEXT = "something-other-context";
      await get({ findFn: findFake, countFn: countFake })(req, res);
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "This context is forbidden.",
        {
          info: {
            context: {},
          },
        },
      );
      expect(e).to.equal(error);
    }
  });
  it("should throw correctly if cant group", async () => {
    const req = {
      query: {
        context: {
          [envContext]: {},
        },
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "forbiddenError", {
      message: messageFake,
    });

    try {
      await get({ group: true })(req, res);
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(
        "This request is missing a context.",
      );
      expect(e).to.equal(error);
    }
  });
  it("should throw correctly if not found", async () => {
    const findFake = fake.returns([]);
    const countFake = fake.returns(0);

    const req = {
      query: {
        context,
      },
      params: {},
    };

    const sendFake = fake();
    const res = {
      send: sendFake,
    };

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "resourceNotFoundError", {
      message: messageFake,
    });

    try {
      await get({ findFn: findFake, countFn: countFake, one: true })(req, res);
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith("This view wasn't found.");
      expect(e).to.equal(error);
    }
  });
});
