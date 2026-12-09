import * as chai from "chai";
import sinonChai from "sinon-chai";
import chaiDatetime from "chai-datetime";
import { restore, replace, fake, match, useFakeTimers } from "sinon";

import deps from "../deps.js";
import { __resetStoresForTest } from "../index.js";

chai.use(sinonChai);
chai.use(chaiDatetime);
const { expect } = chai;

let clock;

const now = new Date();

const schema = { a: 1, b: { c: 2 } };
const indexes = [[{ "some-index": 1 }]];

const protocol = "some-db-protocol";
const name = "some-name";
const context = "some-context";
const user = "some-db-user";
const userPassword = "some-db-user-password";
const host = "some-host";
const database = "some-db";
const password = "some-password";
const query = { a: 1 };
const sort = { b: 2 };
const sort2 = { c: 3 };
const query2 = { d: 4 };
const count = "some-count";

const writeResult = "some-write-result";
// A store as far as a mutation, and the start, use it: the collection of
// marks, a session whose transaction runs what it is given, and a removal.
const fakeStore = () => {
  const session = { withTransaction: (fn) => fn(), endSession: fake() };
  const marks = {
    updateOne: fake.resolves({}),
    findOne: fake.resolves(null),
    findOneAndUpdate: fake.resolves({ generation: 3 }),
  };
  return {
    session,
    marks,
    db: {
      createCollection: fake.resolves(),
      collection: fake.returns(marks),
    },
    startSession: fake.resolves(session),
    deleteOne: fake.resolves({ deletedCount: 2 }),
  };
};
const mark = { key: "some-key", number: 4, generation: 1 };
const data = { c: 1 };
const fnFake = fake();
const parallel = "some-parallel";
const one = "some-one";
const group = "some-group";
const updateKeys = "some-update-keys";
const groupsLookupFn = "some-group-lookup-fn";

process.env.NAME = name;
process.env.MONGODB_PROTOCOL = protocol;
process.env.MONGODB_USER = user;
process.env.MONGODB_USER_PASSWORD = userPassword;
process.env.MONGODB_HOST = host;
process.env.MONGODB_DATABASE = database;

let mongodbViewStore;
describe("View store", () => {
  it("should search literal punctuation consistently in find, count and stream", async () => {
    const aggregate = fake.returns({
      cursor: () => ({ eachAsync: async () => {} }),
    });
    const count = fake.resolves(0);
    replace(deps, "db", { store: fake.returns(fakeStore()), aggregate, count });
    const server = fake();
    replace(deps, "viewStore", server);
    replace(deps, "formatSchema", fake.returns({}));
    await mongodbViewStore({
      schema: {},
      indexes: [[{ name: "text" }]],
      secretFn: async () => "test-password",
    });
    const handlers = server.firstCall.args[0];
    const text = "a.*[b](c)+?^$|\\";
    handlers.findFn({ query: {}, text });
    await handlers.countFn({ query: {}, text });
    await handlers.streamFn({ query: {}, text, fn: () => {} });
    for (const call of [...aggregate.getCalls(), ...count.getCalls()]) {
      const { $or } = call.args[0].query;
      expect($or[0]).to.deep.equal({ $text: { $search: text } });
      const pattern = new RegExp($or[1]["body.name"].$regex, "i");
      expect(pattern.test(text)).to.equal(true);
      expect(pattern.test("anything else")).to.equal(false);
      expect($or[1]["body.name"].$regex).to.equal(
        "a\\.\\*\\[b\\]\\(c\\)\\+\\?\\^\\$\\|\\\\",
      );
    }
  });

  it("should preserve custom index options without duplicating partial-word indexes", async () => {
    const store = fake.returns(fakeStore());
    replace(deps, "db", { store });
    replace(deps, "viewStore", fake());
    replace(deps, "formatSchema", fake.returns({}));
    const options = {
      unique: true,
      partialFilterExpression: { "body.enabled": true },
    };
    await mongodbViewStore({
      schema: {},
      indexes: [
        [{ email: 1 }, options],
        [{ title: "text" }, { name: "custom-search", weights: { title: 3 } }],
        [{ title: 1 }, { unique: true, sparse: true }],
        [{ optional: 1 }, { sparse: true }],
        [{ other: 1 }],
      ],
      secretFn: async () => "test-password",
    });
    const built = store.firstCall.args[0].indexes;
    expect(built).to.deep.include([{ "body.email": 1 }, options]);
    expect(built).to.deep.include([{ "body.optional": 1 }, { sparse: true }]);
    expect(built).to.deep.include([
      { "body.title": "text", "headers.id": "text" },
      { name: "custom-search", weights: { "body.title": 3 } },
    ]);
    expect(built.filter(([keys]) => keys["body.title"] === 1)).to.have.length(
      1,
    );
    expect(built).to.deep.include([
      { "body.title": 1 },
      { unique: true, sparse: true },
    ]);
  });

  it("should preserve ID-only creation and disable guarded or positional upserts", async () => {
    const write = fake.resolves(null);
    replace(deps, "db", { store: fake.returns(fakeStore()), write });
    const server = fake();
    replace(deps, "viewStore", server);
    replace(deps, "formatSchema", fake.returns({}));
    await mongodbViewStore({
      schema: {},
      secretFn: async () => "test-password",
    });
    const writeFn = (args) =>
      server.firstCall.args[0].writeFn({ ...args, mark });
    for (const data of [
      { "body.things.$.name": "value" },
      { $set: { "body.things.$.name": "value" } },
      { $set: { "body.things.$[item].name": "value" } },
    ]) {
      await writeFn({ query: { "headers.id": "missing" }, data });
      expect(write.lastCall.args[0].options.upsert).to.equal(false);
    }
    await writeFn({
      query: { "headers.id": "missing", "body.status": "active" },
      data: { "body.status": "inactive" },
    });
    expect(write.lastCall.args[0].options.upsert).to.equal(false);
    // A guard inside a logical operator is a guard all the same.
    for (const query of [
      { "headers.id": "missing", $or: [{ "body.status": "active" }] },
      { "headers.id": "missing", $and: [{ $nor: [{ "body.a": 1 }] }] },
    ]) {
      await writeFn({ query, data: { "body.status": "inactive" } });
      expect(write.lastCall.args[0].options.upsert).to.equal(false);
    }
    await writeFn({
      query: { "headers.id": "new" },
      data: { "body.status": "active" },
    });
    expect(write.lastCall.args[0].options.upsert).to.equal(true);
  });

  const started = async (store) => {
    replace(deps, "db", {
      store: fake.returns(store),
      write: fake.resolves({}),
    });
    const server = fake();
    replace(deps, "viewStore", server);
    replace(deps, "formatSchema", fake.returns({}));
    await mongodbViewStore({ schema: {}, secretFn: async () => "password" });
    return server;
  };

  it("makes the marks' collection, kept by a majority, before any route is served", async () => {
    const store = fakeStore();
    const server = await started(store);
    expect(store.db.createCollection).to.have.been.calledOnceWithExactly(
      "view_marks",
      { writeConcern: { w: "majority" } },
    );
    expect(store.db.createCollection).to.have.been.calledBefore(server);
    // Nothing asked for the collection, or a session, before it was made.
    expect(store.db.collection).not.to.have.been.called;
    expect(store.startSession).not.to.have.been.called;
  });

  it("starts where another instance made the collection first", async () => {
    const store = fakeStore();
    store.db.createCollection = fake.rejects(
      Object.assign(new Error("exists"), { code: 48 }),
    );
    expect(await started(store)).to.have.been.calledOnce;
  });

  it("serves nothing, and keeps no store, when the collection can't be made", async () => {
    const failure = Object.assign(new Error("no majority"), { code: 64 });
    const store = fakeStore();
    store.db.createCollection = fake.rejects(failure);
    const db = { store: fake.returns(store) };
    replace(deps, "db", db);
    const server = fake();
    replace(deps, "viewStore", server);
    replace(deps, "formatSchema", fake.returns({}));
    const start = () =>
      mongodbViewStore({ schema: {}, secretFn: async () => "password" });
    let actual;
    try {
      await start();
    } catch (error) {
      actual = error;
    }
    expect(actual).to.equal(failure);
    expect(server).not.to.have.been.called;
    // The next start makes the store, and the collection, again.
    store.db.createCollection = fake.resolves();
    await start();
    expect(db.store).to.have.been.calledTwice;
    expect(store.db.createCollection).to.have.been.calledOnce;
    expect(server).to.have.been.calledOnce;
  });

  it("takes a mark where the row has none or a lesser one, in the mutation's transaction", async () => {
    const store = fakeStore();
    const { writeFn, removeFn } = (await started(store)).firstCall.args[0];
    const query = { "headers.id": "some-id" };
    await writeFn({ query, data: { "body.a": 1 }, mark });
    const taken = [
      {
        _id: "some-id",
        $or: [
          { "marks.some-key": { $exists: false } },
          { "marks.some-key.number": { $lt: 4 } },
          {
            "marks.some-key.number": 4,
            "marks.some-key.generation": { $lt: 1 },
          },
        ],
      },
      { $set: { "marks.some-key": { number: 4, generation: 1 } } },
      { upsert: true, session: store.session },
    ];
    expect(store.marks.updateOne).to.have.been.calledOnceWithExactly(...taken);
    expect(store.marks.updateOne).to.have.been.calledBefore(deps.db.write);
    expect(deps.db.write.firstCall.args[0].options.session).to.equal(
      store.session,
    );
    expect(store.session.endSession).to.have.been.calledOnce;

    await removeFn(query, { mark });
    expect(store.marks.updateOne.secondCall.args).to.deep.equal(taken);
    expect(store.marks.updateOne.secondCall).to.have.been.calledBefore(
      store.deleteOne.firstCall,
    );
  });

  it("writes and removes nothing for a mark the row does not take", async () => {
    const store = fakeStore();
    // The row has this mark already: no document to change, and the one the
    // statement would make has the id of the one that is there.
    store.marks.updateOne = fake.rejects(
      Object.assign(new Error("duplicate"), { code: 11000 }),
    );
    store.marks.findOne = fake.resolves({
      marks: { "some-key": { number: 4, generation: 1 } },
    });
    const { writeFn, removeFn } = (await started(store)).firstCall.args[0];
    const query = { "headers.id": "some-id" };
    expect(await writeFn({ query, data: { "body.a": 1 }, mark })).to.equal(
      null,
    );
    expect(await removeFn(query, { mark })).to.deep.equal({ deletedCount: 0 });
    expect(deps.db.write).not.to.have.been.called;
    expect(store.deleteOne).not.to.have.been.called;
    expect(store.marks.updateOne).to.have.been.calledTwice;
    expect(store.marks.findOne).to.have.been.calledWith({ _id: "some-id" });
  });

  it("tries again where what refused a mark was another mutation making the row's first", async () => {
    const store = fakeStore();
    let calls = 0;
    store.marks.updateOne = fake(async () => {
      if (!calls++)
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      return {};
    });
    // What the other mutation kept is a lesser mark.
    store.marks.findOne = fake.resolves({
      marks: { "some-key": { number: 4, generation: 0 } },
    });
    const { writeFn } = (await started(store)).firstCall.args[0];
    await writeFn({
      query: { "headers.id": "some-id" },
      data: { "body.a": 1 },
      mark,
    });
    expect(store.marks.updateOne).to.have.been.calledTwice;
    expect(deps.db.write).to.have.been.calledOnce;
  });

  it("fails, and says nothing was older, where every try is refused and no kept mark says why", async () => {
    const store = fakeStore();
    store.marks.updateOne = fake.rejects(
      Object.assign(new Error("duplicate"), { code: 11000 }),
    );
    // Nothing kept: the mutation is still to be made.
    store.marks.findOne = fake.resolves(null);
    const { writeFn, removeFn } = (await started(store)).firstCall.args[0];
    const query = { "headers.id": "some-id" };
    for (const mutate of [
      () => writeFn({ query, data: { "body.a": 1 }, mark }),
      () => removeFn(query, { mark }),
    ]) {
      let actual;
      try {
        await mutate();
      } catch (error) {
        actual = error;
      }
      expect(actual).to.be.an("error");
      expect(actual.message).to.equal("The row's mark could not be taken.");
      // Not one the server answers as the sender's: it is sent again.
      expect(actual.statusCode).to.equal(undefined);
    }
    expect(store.marks.updateOne).to.have.callCount(12);
    expect(deps.db.write).not.to.have.been.called;
    expect(store.deleteOne).not.to.have.been.called;
  });

  it("lets any other failure of the mark, and of the write, through", async () => {
    const store = fakeStore();
    const failure = Object.assign(new Error("down"), { code: 91 });
    store.marks.updateOne = fake.rejects(failure);
    const { writeFn } = (await started(store)).firstCall.args[0];
    const write = () =>
      writeFn({ query: { "headers.id": "some-id" }, data: {}, mark });
    let actual;
    try {
      await write();
    } catch (error) {
      actual = error;
    }
    expect(actual).to.equal(failure);

    // A value another row alone may have: the write's own refusal.
    const taken = Object.assign(new Error("taken"), { code: 11000 });
    store.marks.updateOne = fake.resolves({});
    deps.db.write = fake.rejects(taken);
    try {
      await write();
    } catch (error) {
      actual = error;
    }
    expect(actual).to.equal(taken);
    expect(store.marks.findOne).not.to.have.been.called;
  });

  it("gives a replay the count of replays, added to in one statement and kept by a majority", async () => {
    const store = fakeStore();
    const { generationFn } = (await started(store)).firstCall.args[0];
    expect(await generationFn()).to.equal(3);
    expect(store.marks.findOneAndUpdate).to.have.been.calledOnceWithExactly(
      { _id: { replay: "generation" } },
      { $inc: { generation: 1 } },
      {
        upsert: true,
        returnDocument: "after",
        writeConcern: { w: "majority" },
      },
    );
    expect(store.startSession).not.to.have.been.called;
  });

  it("should keep a query's own $or beside the search, not under it", async () => {
    const aggregate = fake.returns({
      cursor: () => ({ eachAsync: async () => {} }),
    });
    replace(deps, "db", { store: fake.returns(fakeStore()), aggregate });
    const server = fake();
    replace(deps, "viewStore", server);
    replace(deps, "formatSchema", fake.returns({}));
    await mongodbViewStore({
      schema: {},
      secretFn: async () => "test-password",
    });
    const own = { $or: [{ "body.a": 1 }, { "body.b": 2 }] };
    await server.firstCall.args[0].findFn({
      query: own,
      text: "some-text",
      limit: 1,
      skip: 0,
    });
    const { $and } = aggregate.lastCall.args[0].query;
    expect($and[0]).to.deep.equal(own);
    expect($and[1].$or[0]).to.deep.equal({ $text: { $search: "some-text" } });
  });

  beforeEach(async () => {
    __resetStoresForTest();
    mongodbViewStore = (await import("../index.js")).default;
    process.env.NODE_ENV = "some-env";
    process.env.CONTEXT = context;
    clock = useFakeTimers(now.getTime());
  });
  afterEach(() => {
    clock.restore();
    restore();
  });

  it("should call with the correct params", async () => {
    const store = fakeStore();
    const storeFake = fake.returns(store);

    const cursorFake = fake.returns({
      eachAsync: async (fn, options) => {
        const view = { a: 1 };
        await fn(view);
        expect(fnFake).to.have.been.calledWith(view);
        expect(options).to.deep.equal({ parallel });
        return foundObjs;
      },
    });

    const foundObjs = {
      cursor: cursorFake,
    };
    const findFake = fake.returns(foundObjs);
    const countFake = fake.returns(count);
    const writeFake = fake.returns(writeResult);

    const db = {
      store: storeFake,
      find: findFake,
      count: countFake,
      write: writeFake,
    };
    replace(deps, "db", db);

    const secretFake = fake.returns(password);

    const dateString = "some-date";
    const dateStringFake = fake.returns(dateString);
    replace(deps, "dateString", dateStringFake);

    const viewStoreFake = fake();
    replace(deps, "viewStore", viewStoreFake);

    const formattedSchema = { a: 1 };
    const formatSchemaFake = fake.returns(formattedSchema);
    replace(deps, "formatSchema", formatSchemaFake);

    const queryFn = "some-query-fn";
    const formatCsv = "some-format-csv-fn";
    const sortFn = "some-sort-fn";
    const updateFn = "some-update-fn";
    const formatFn = "some-format-fn";
    const emptyFn = "some-empty-fn";

    await mongodbViewStore({
      schema,
      indexes,
      secretFn: secretFake,
      queryFn,
      formatCsv,
      sortFn,
      updateFn,
      formatFn,
      emptyFn,
      one,
      group,
      updateKeys,
      groupsLookupFn,
    });

    expect(formatSchemaFake).to.have.been.calledWith(schema, "$type");
    expect(storeFake).to.have.been.calledWith({
      name: "views",
      schema: {
        body: {
          a: 1,
        },
        headers: {
          _id: false,
          id: {
            $type: String,
            required: true,
            unique: true,
            default: deps.uuid,
          },
          context: {
            $type: {
              root: String,
              domain: String,
              service: String,
              network: String,
              _id: false,
            },
            required: true,
          },
          groups: {
            $type: [
              {
                root: String,
                service: String,
                network: String,
                _id: false,
              },
            ],
            default: undefined,
          },
          created: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
          modified: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
        },
        trace: { $type: Object },
      },
      typeKey: "$type",
      indexes: [
        [
          {
            "headers.context": 1,
          },
        ],
        [
          {
            "headers.groups": 1,
          },
        ],
        [{ "body.some-index": 1 }],
      ],
      connection: {
        protocol,
        user,
        password,
        host,
        database,
        parameters: {
          authSource: "admin",
          retryWrites: true,
          w: "majority",
        },
        autoIndex: true,
      },
    });
    expect(secretFake).to.have.been.calledWith("mongodb-view-store");

    const limit = "some-limit";
    const select = { c: 3 };
    const skip = "some-skip";
    const findFnResult = await viewStoreFake.lastCall.lastArg.findFn({
      limit,
      select,
      skip,
      query,
      sort,
    });

    expect(findFake).to.have.been.calledWith({
      store,
      query,
      limit,
      select,
      skip,
      sort,
      options: {
        lean: true,
      },
    });
    expect(findFnResult).to.equal(foundObjs);

    const countFnResult = await viewStoreFake.lastCall.lastArg.countFn({
      query,
    });

    expect(countFake).to.have.been.calledWith({
      store,
      query,
    });

    expect(countFnResult).to.equal(count);

    const steamFnResult = await viewStoreFake.lastCall.lastArg.streamFn({
      query: query2,
      sort: sort2,
      parallel,
      fn: fnFake,
    });

    expect(findFake).to.have.been.calledWith({
      store,
      query: query2,
      sort: sort2,
      options: {
        lean: true,
      },
    });
    expect(steamFnResult).to.equal(foundObjs);

    const arrayFilters = "some-array-filters";
    const writeFnResult = await viewStoreFake.lastCall.lastArg.writeFn({
      mark,
      query,
      data,
      arrayFilters,
    });
    expect(writeFake).to.have.been.calledWith({
      store,
      query,
      update: {
        $set: data,
      },
      options: {
        lean: true,
        omitUndefined: true,
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
        session: store.session,
        arrayFilters,
      },
    });
    expect(writeFnResult).to.equal(writeResult);

    const removeFnResult = await viewStoreFake.lastCall.lastArg.removeFn(
      query,
      {
        mark,
      },
    );
    expect(store.deleteOne).to.have.been.calledWith(query, {
      session: store.session,
    });
    expect(removeFnResult).to.deep.equal({ deletedCount: 2 });

    expect(viewStoreFake).to.have.been.calledWith({
      streamFn: match(
        (fn) => expect(fn({ query, sort, parallel, fn: fnFake })).to.exist,
      ),
      findFn: match((fn) => expect(fn({ query, sort })).to.exist),
      countFn: match((fn) => expect(fn({ query })).to.exist),
      writeFn: match((fn) => expect(fn({ query, data, mark })).to.exist),
      removeFn: match((fn) => expect(fn(query, { mark })).to.exist),
      generationFn: match.func,
      groupsLookupFn,
      queryFn,
      formatCsv,
      sortFn,
      updateFn,
      formatFn,
      emptyFn,
      one,
      group,
      updateKeys,
    });

    await mongodbViewStore({ schema });
    expect(storeFake).to.have.been.calledOnce;
  });
  it("should call with the correct params without domain and in local env, and with text and text index", async () => {
    const store = fakeStore();
    const storeFake = fake.returns(store);

    const cursorFake = fake.returns({
      eachAsync: async (fn, options) => {
        const view = { a: 1 };
        await fn(view);
        expect(fnFake).to.have.been.calledWith(view);
        expect(options).to.deep.equal({ parallel });
        return foundObjs;
      },
    });

    const foundObjs = {
      cursor: cursorFake,
    };
    const aggregateFake = fake.returns(foundObjs);
    const countFake = fake.returns(count);
    const writeFake = fake.returns(writeResult);

    const db = {
      store: storeFake,
      aggregate: aggregateFake,
      count: countFake,
      write: writeFake,
    };
    replace(deps, "db", db);

    const secretFake = fake.returns(password);

    const dateString = "some-date";
    const dateStringFake = fake.returns(dateString);
    replace(deps, "dateString", dateStringFake);

    const viewStoreFake = fake();
    replace(deps, "viewStore", viewStoreFake);

    const queryFn = "some-query-fn";
    const sortFn = "some-sort-fn";
    const updateFn = "some-update-fn";
    const formatFn = "some-format-fn";
    const emptyFn = "some-empty-fn";

    const formattedSchema = { a: 1 };
    const formatSchemaFake = fake.returns(formattedSchema);
    replace(deps, "formatSchema", formatSchemaFake);

    process.env.NODE_ENV = "local";
    await mongodbViewStore({
      schema,
      indexes: [
        ...indexes,
        [
          { some: "text", "some.id": "text", "some-other": "text" },
          { weights: { some: 10, "some-other": 5 } },
        ],
      ],
      secretFn: secretFake,
      queryFn,
      sortFn,
      updateFn,
      formatFn,
      emptyFn,
    });

    expect(formatSchemaFake).to.have.been.calledWith(schema, "$type");
    expect(storeFake).to.have.been.calledWith({
      name: "views",
      schema: {
        body: {
          a: 1,
        },
        headers: {
          _id: false,
          id: {
            $type: String,
            required: true,
            unique: true,
            default: deps.uuid,
          },
          context: {
            $type: {
              root: String,
              domain: String,
              service: String,
              network: String,
              _id: false,
            },
            required: true,
          },
          groups: {
            $type: [
              {
                root: String,
                service: String,
                network: String,
                _id: false,
              },
            ],
            default: undefined,
          },
          created: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
          modified: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
        },
        trace: { $type: Object },
      },
      typeKey: "$type",
      indexes: [
        [
          {
            "headers.context": 1,
          },
        ],
        [
          {
            "headers.groups": 1,
          },
        ],
        [{ "body.some-index": 1 }],
        [{ "body.some": 1 }],
        [{ "body.some-other": 1 }],
        [
          {
            "body.some": "text",
            "body.some-other": "text",
            "body.some.id": "text",
            "headers.id": "text",
          },
          {
            name: "text-search",
            weights: { "body.some": 10, "body.some-other": 5 },
          },
        ],
      ],
      connection: {
        protocol,
        user,
        password: userPassword,
        host,
        database,
        parameters: {
          authSource: "admin",
          retryWrites: true,
          w: "majority",
        },
        autoIndex: true,
      },
    });

    const text = "some-text";
    const limit = 100;
    const skip = 23;
    const findFnResult = await viewStoreFake.lastCall.lastArg.findFn({
      query,
      text,
      limit,
      skip,
    });

    expect(aggregateFake).to.have.been.calledWith({
      store,
      query: {
        ...query,
        $or: [
          {
            $text: { $search: text },
          },
          {
            "body.some": {
              $regex: "some-text",
              $options: "i",
            },
          },
          {
            "body.some-other": {
              $regex: "some-text",
              $options: "i",
            },
          },
        ],
      },
      select: {
        score: { $meta: "textScore" },
        body: 1,
        headers: 1,
        trace: 1,
      },
      sort: { score: { $meta: "textScore" } },
      limit,
      skip,
    });
    expect(findFnResult).to.equal(foundObjs);

    const countFnResult = await viewStoreFake.lastCall.lastArg.countFn({
      query,
      text,
    });

    expect(countFake).to.have.been.calledWith({
      store,
      query: {
        ...query,
        $or: [
          {
            $text: { $search: text },
          },
          {
            "body.some": {
              $regex: "some-text",
              $options: "i",
            },
          },
          {
            "body.some-other": {
              $regex: "some-text",
              $options: "i",
            },
          },
        ],
      },
    });
    expect(countFnResult).to.equal(count);

    const steamFnResult = await viewStoreFake.lastCall.lastArg.streamFn({
      text,
      query: query2,
      sort: sort2,
      parallel,
      fn: fnFake,
    });

    expect(aggregateFake).to.have.been.calledWith({
      store,
      query: {
        ...query2,
        $or: [
          {
            $text: { $search: text },
          },
          {
            "body.some": {
              $regex: "some-text",
              $options: "i",
            },
          },
          {
            "body.some-other": {
              $regex: "some-text",
              $options: "i",
            },
          },
        ],
      },
      select: {
        score: { $meta: "textScore" },
        body: 1,
        headers: 1,
        trace: 1,
      },
      sort: { c: 3, score: { $meta: "textScore" } },
    });
    expect(steamFnResult).to.equal(foundObjs);

    const writeFnResult = await viewStoreFake.lastCall.lastArg.writeFn({
      mark,
      query,
      data,
    });
    expect(writeFake).to.have.been.calledWith({
      store,
      query,
      update: {
        $set: data,
      },
      options: {
        lean: true,
        omitUndefined: true,
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
        session: store.session,
      },
    });
    expect(writeFnResult).to.equal(writeResult);

    const removeFnResult = await viewStoreFake.lastCall.lastArg.removeFn(
      query,
      {
        mark,
      },
    );
    expect(store.deleteOne).to.have.been.calledWith(query, {
      session: store.session,
    });
    expect(removeFnResult).to.deep.equal({ deletedCount: 2 });

    await mongodbViewStore();
    expect(storeFake).to.have.been.calledOnce;
  });
  it("should call with uuid text", async () => {
    const store = fakeStore();
    const storeFake = fake.returns(store);

    const cursorFake = fake.returns({
      eachAsync: async (fn, options) => {
        const view = { a: 1 };
        await fn(view);
        expect(fnFake).to.have.been.calledWith(view);
        expect(options).to.deep.equal({ parallel });
        return foundObjs;
      },
    });

    const foundObjs = {
      cursor: cursorFake,
    };
    const aggregateFake = fake.returns(foundObjs);
    const countFake = fake.returns(count);
    const writeFake = fake.returns(writeResult);

    const db = {
      store: storeFake,
      aggregate: aggregateFake,
      count: countFake,
      write: writeFake,
    };
    replace(deps, "db", db);

    const secretFake = fake.returns(password);

    const dateString = "some-date";
    const dateStringFake = fake.returns(dateString);
    replace(deps, "dateString", dateStringFake);

    const viewStoreFake = fake();
    replace(deps, "viewStore", viewStoreFake);

    const queryFn = "some-query-fn";
    const sortFn = "some-sort-fn";
    const updateFn = "some-update-fn";
    const formatFn = "some-format-fn";
    const emptyFn = "some-empty-fn";

    const formattedSchema = { a: 1 };
    const formatSchemaFake = fake.returns(formattedSchema);
    replace(deps, "formatSchema", formatSchemaFake);

    process.env.NODE_ENV = "local";
    await mongodbViewStore({
      schema,
      indexes: [
        ...indexes,
        [{ some: "text", "some.id": "text" }, { weights: { some: 10 } }],
      ],
      secretFn: secretFake,
      queryFn,
      sortFn,
      updateFn,
      formatFn,
      emptyFn,
    });

    expect(formatSchemaFake).to.have.been.calledWith(schema, "$type");
    expect(storeFake).to.have.been.calledWith({
      name: "views",
      schema: {
        body: {
          a: 1,
        },
        headers: {
          _id: false,
          id: {
            $type: String,
            required: true,
            unique: true,
            default: deps.uuid,
          },
          context: {
            $type: {
              root: String,
              domain: String,
              service: String,
              network: String,
              _id: false,
            },
            required: true,
          },
          groups: {
            $type: [
              {
                root: String,
                service: String,
                network: String,
                _id: false,
              },
            ],
            default: undefined,
          },
          created: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
          modified: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
        },
        trace: { $type: Object },
      },
      typeKey: "$type",
      indexes: [
        [
          {
            "headers.context": 1,
          },
        ],
        [
          {
            "headers.groups": 1,
          },
        ],
        [{ "body.some-index": 1 }],
        [{ "body.some": 1 }],
        [
          { "body.some": "text", "body.some.id": "text", "headers.id": "text" },
          { name: "text-search", weights: { "body.some": 10 } },
        ],
      ],
      connection: {
        protocol,
        user,
        password: userPassword,
        host,
        database,
        parameters: {
          authSource: "admin",
          retryWrites: true,
          w: "majority",
        },
        autoIndex: true,
      },
    });

    const text = "945c24c3-ae66-4759-a1c7-1079bac8eb5e";
    const findFnResult = await viewStoreFake.lastCall.lastArg.findFn({
      query,
      text,
    });

    expect(aggregateFake).to.have.been.calledWith({
      store,
      query: {
        ...query,
        $or: [
          {
            $text: { $search: '"945c24c3-ae66-4759-a1c7-1079bac8eb5e"' },
          },
        ],
      },
      select: {
        score: { $meta: "textScore" },
        body: 1,
        headers: 1,
        trace: 1,
      },
      sort: { score: { $meta: "textScore" } },
    });
    expect(findFnResult).to.equal(foundObjs);

    const countFnResult = await viewStoreFake.lastCall.lastArg.countFn({
      query,
      text,
    });

    expect(countFake).to.have.been.calledWith({
      store,
      query: {
        ...query,
        $or: [
          {
            $text: { $search: '"945c24c3-ae66-4759-a1c7-1079bac8eb5e"' },
          },
        ],
      },
    });
    expect(countFnResult).to.equal(count);

    const steamFnResult = await viewStoreFake.lastCall.lastArg.streamFn({
      text,
      query: query2,
      sort: sort2,
      parallel,
      fn: fnFake,
    });

    expect(aggregateFake).to.have.been.calledWith({
      store,
      query: {
        ...query2,
        $or: [
          {
            $text: { $search: '"945c24c3-ae66-4759-a1c7-1079bac8eb5e"' },
          },
        ],
      },
      select: {
        score: { $meta: "textScore" },
        body: 1,
        headers: 1,
        trace: 1,
      },
      sort: { c: 3, score: { $meta: "textScore" } },
    });
    expect(steamFnResult).to.equal(foundObjs);

    const writeFnResult = await viewStoreFake.lastCall.lastArg.writeFn({
      mark,
      query,
      data: {
        ...data,
        "some.$.key": "something",
      },
    });
    expect(writeFake).to.have.been.calledWith({
      store,
      query,
      update: {
        $set: {
          ...data,
          "some.$.key": "something",
        },
      },
      options: {
        lean: true,
        omitUndefined: true,
        upsert: false,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
        session: store.session,
      },
    });
    expect(writeFnResult).to.equal(writeResult);

    const removeFnResult = await viewStoreFake.lastCall.lastArg.removeFn(
      query,
      {
        mark,
      },
    );
    expect(store.deleteOne).to.have.been.calledWith(query, {
      session: store.session,
    });
    expect(removeFnResult).to.deep.equal({ deletedCount: 2 });

    await mongodbViewStore();
    expect(storeFake).to.have.been.calledOnce;
  });
  it("should call with the correct params with no root's in nested objs, with sorts", async () => {
    const store = fakeStore();
    const storeFake = fake.returns(store);

    const cursorFake = fake.returns({
      eachAsync: async (fn, options) => {
        const view = { a: 1 };
        await fn(view);
        expect(fnFake).to.have.been.calledWith(view);
        expect(options).to.deep.equal({ parallel });
        return foundObjs;
      },
    });

    const foundObjs = {
      cursor: cursorFake,
    };
    const findFake = fake.returns(foundObjs);
    const countFake = fake.returns(count);
    const writeFake = fake.returns(writeResult);

    const db = {
      store: storeFake,
      find: findFake,
      count: countFake,
      write: writeFake,
    };
    replace(deps, "db", db);

    const secretFake = fake.returns(password);

    const dateString = "some-date";
    const dateStringFake = fake.returns(dateString);
    replace(deps, "dateString", dateStringFake);

    const viewStoreFake = fake();
    replace(deps, "viewStore", viewStoreFake);

    const queryFn = "some-query-fn";
    const sortFn = "some-sort-fn";
    const updateFn = "some-update-fn";
    const formatFn = "some-format-fn";
    const emptyFn = "some-empty-fn";

    const formattedSchema = { c: 3 };
    const formatSchemaFake = fake.returns(formattedSchema);
    replace(deps, "formatSchema", formatSchemaFake);

    const schema = {
      a: 1,
      b: { c: 2 },
      d: { type: String },
      e: { type: [{ type: { type: String } }] },
      f: [{ g: 1 }],
    };

    const indexes = [[{ "some-index": 1 }]];
    const sorts = [
      { "some-index": 1 },
      { "some-other-index": 1, "another-index": -1 },
    ];

    await mongodbViewStore({
      schema,
      indexes,
      sorts,
      secretFn: secretFake,
      queryFn,
      sortFn,
      updateFn,
      formatFn,
      emptyFn,
    });

    expect(formatSchemaFake).to.have.been.calledWith(schema, "$type");
    expect(storeFake).to.have.been.calledWith({
      name: "views",
      schema: {
        body: { c: 3 },
        headers: {
          _id: false,
          id: {
            $type: String,
            required: true,
            unique: true,
            default: deps.uuid,
          },
          context: {
            $type: {
              root: String,
              domain: String,
              service: String,
              network: String,
              _id: false,
            },
            required: true,
          },
          groups: {
            $type: [
              {
                root: String,
                service: String,
                network: String,
                _id: false,
              },
            ],
            default: undefined,
          },
          created: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
          modified: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
        },
        trace: { $type: Object },
      },
      typeKey: "$type",
      indexes: [
        [
          {
            "headers.context": 1,
          },
        ],
        [
          {
            "headers.context": 1,
            "body.some-index": 1,
          },
        ],
        [
          {
            "headers.context": 1,
            "body.some-other-index": 1,
            "body.another-index": -1,
          },
        ],
        [
          {
            "headers.groups": 1,
          },
        ],
        [{ "body.some-index": 1 }],
        [
          {
            "body.some-index": 1,
            "body.some-other-index": 1,
            "body.another-index": -1,
          },
        ],
      ],
      connection: {
        protocol,
        user,
        password,
        host,
        database,
        parameters: {
          authSource: "admin",
          retryWrites: true,
          w: "majority",
        },
        autoIndex: true,
      },
    });
  });
  it("should call with the correct params without fns, one, group, or upsert. With text and select. No env context", async () => {
    const store = fakeStore();
    const storeFake = fake.returns(store);

    const cursorFake = fake.returns({
      eachAsync: async (fn, options) => {
        const view = { a: 1 };
        await fn(view);
        expect(fnFake).to.have.been.calledWith(view);
        expect(options).to.deep.equal({ parallel });
        return foundObjs;
      },
    });

    const foundObjs = {
      cursor: cursorFake,
    };
    const aggregateFake = fake.returns(foundObjs);
    const countFake = fake.returns(count);
    const writeFake = fake.returns(writeResult);

    const db = {
      store: storeFake,
      aggregate: aggregateFake,
      count: countFake,
      write: writeFake,
    };
    replace(deps, "db", db);

    const secretFake = fake.returns(password);

    const dateString = "some-date";
    const dateStringFake = fake.returns(dateString);
    replace(deps, "dateString", dateStringFake);

    const viewStoreFake = fake();
    replace(deps, "viewStore", viewStoreFake);

    const formattedSchema = { b: 2 };
    const formatSchemaFake = fake.returns(formattedSchema);
    replace(deps, "formatSchema", formatSchemaFake);

    delete process.env.CONTEXT;
    await mongodbViewStore({
      schema,
      indexes: [...indexes, [{ some: "text" }]],
      secretFn: secretFake,
      groupsLookupFn,
    });

    expect(formatSchemaFake).to.have.been.calledWith(schema, "$type");
    expect(storeFake).to.have.been.calledWith({
      name: "views",
      schema: {
        body: { b: 2 },
        headers: {
          _id: false,
          id: {
            $type: String,
            required: true,
            unique: true,
            default: deps.uuid,
          },
          context: {
            $type: {
              root: String,
              domain: String,
              service: String,
              network: String,
              _id: false,
            },
            required: true,
          },
          groups: {
            $type: [
              {
                root: String,
                service: String,
                network: String,
                _id: false,
              },
            ],
            default: undefined,
          },
          created: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
          modified: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
        },
        trace: { $type: Object },
      },
      typeKey: "$type",
      indexes: [
        [
          {
            "headers.groups": 1,
          },
        ],
        [{ "body.some-index": 1 }],
        [{ "body.some": 1 }],
        [
          { "body.some": "text", "headers.id": "text" },
          { name: "text-search" },
        ],
      ],
      connection: {
        protocol,
        user,
        password,
        host,
        database,
        parameters: {
          authSource: "admin",
          retryWrites: true,
          w: "majority",
        },
        autoIndex: true,
      },
    });
    expect(secretFake).to.have.been.calledWith("mongodb-view-store");

    const text = "some-text";
    const select = { some: "select" };
    const findFnResult = await viewStoreFake.lastCall.lastArg.findFn({
      query,
      text,
      select,
    });

    expect(aggregateFake).to.have.been.calledWith({
      store,
      query: {
        ...query,
        $or: [
          {
            $text: { $search: text },
          },
          {
            "body.some": {
              $regex: "some-text",
              $options: "i",
            },
          },
        ],
      },
      select: {
        some: "select",
        "body.some": 1,
        score: { $meta: "textScore" },
      },
      sort: {
        score: { $meta: "textScore" },
      },
    });
    expect(findFnResult).to.equal(foundObjs);

    const countFnResult = await viewStoreFake.lastCall.lastArg.countFn({
      query,
      text,
    });

    expect(countFake).to.have.been.calledWith({
      store,
      query: {
        ...query,
        $or: [
          {
            $text: { $search: text },
          },
          {
            "body.some": {
              $regex: "some-text",
              $options: "i",
            },
          },
        ],
      },
    });
    expect(countFnResult).to.equal(count);

    const steamFnResult = await viewStoreFake.lastCall.lastArg.streamFn({
      text,
      query: query2,
      sort: sort2,
      select,
      parallel,
      fn: fnFake,
    });

    expect(aggregateFake).to.have.been.calledWith({
      store,
      query: {
        ...query2,
        $or: [
          {
            $text: { $search: text },
          },
          {
            "body.some": { $regex: "some-text", $options: "i" },
          },
        ],
      },
      select: {
        some: "select",
        "body.some": 1,
        score: { $meta: "textScore" },
      },
      sort: { c: 3, score: { $meta: "textScore" } },
    });
    expect(steamFnResult).to.equal(foundObjs);

    const writeFnResult = await viewStoreFake.lastCall.lastArg.writeFn({
      mark,
      query,
      data,
    });
    expect(writeFake).to.have.been.calledWith({
      store,
      query,
      update: {
        $set: data,
      },
      options: {
        lean: true,
        omitUndefined: true,
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
        session: store.session,
      },
    });
    expect(writeFnResult).to.equal(writeResult);

    const removeFnResult = await viewStoreFake.lastCall.lastArg.removeFn(
      query,
      {
        mark,
      },
    );
    expect(store.deleteOne).to.have.been.calledWith(query, {
      session: store.session,
    });
    expect(removeFnResult).to.deep.equal({ deletedCount: 2 });

    expect(viewStoreFake).to.have.been.calledWith({
      streamFn: match(
        (fn) =>
          expect(fn({ query, text, sort, parallel, fn: fnFake })).to.exist,
      ),
      findFn: match((fn) => expect(fn({ query, text, sort })).to.exist),
      countFn: match((fn) => expect(fn({ query, sort })).to.exist),
      writeFn: match((fn) => expect(fn({ query, data, mark })).to.exist),
      removeFn: match((fn) => expect(fn(query, { mark })).to.exist),
      generationFn: match.func,
      groupsLookupFn,
    });
    await mongodbViewStore();
    expect(storeFake).to.have.been.calledOnce;
  });
  it("should call with the correct params with mongo style", async () => {
    const store = fakeStore();
    const storeFake = fake.returns(store);

    const cursorFake = fake.returns({
      eachAsync: async (fn, options) => {
        const view = { a: 1 };
        await fn(view);
        expect(fnFake).to.have.been.calledWith(view);
        expect(options).to.deep.equal({ parallel });
        return foundObjs;
      },
    });

    const foundObjs = {
      cursor: cursorFake,
    };
    const findFake = fake.returns(foundObjs);
    const countFake = fake.returns(count);
    const writeFake = fake.returns(writeResult);

    const db = {
      store: storeFake,
      find: findFake,
      count: countFake,
      write: writeFake,
    };
    replace(deps, "db", db);

    const secretFake = fake.returns(password);

    const dateString = "some-date";
    const dateStringFake = fake.returns(dateString);
    replace(deps, "dateString", dateStringFake);

    const viewStoreFake = fake();
    replace(deps, "viewStore", viewStoreFake);

    const formattedSchema = { a: 1 };
    const formatSchemaFake = fake.returns(formattedSchema);
    replace(deps, "formatSchema", formatSchemaFake);

    await mongodbViewStore({ schema, indexes, secretFn: secretFake });

    expect(formatSchemaFake).to.have.been.calledWith(schema, "$type");
    expect(storeFake).to.have.been.calledWith({
      name: "views",
      schema: {
        body: { a: 1 },
        headers: {
          _id: false,
          id: {
            $type: String,
            required: true,
            unique: true,
            default: deps.uuid,
          },
          context: {
            $type: {
              root: String,
              domain: String,
              service: String,
              network: String,
              _id: false,
            },
            required: true,
          },
          groups: {
            $type: [
              {
                root: String,
                service: String,
                network: String,
                _id: false,
              },
            ],
            default: undefined,
          },
          created: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
          modified: {
            $type: Date,
            required: true,
            default: match((fn) => {
              const date = fn();
              return date == dateString;
            }),
          },
        },
        trace: { $type: Object },
      },
      typeKey: "$type",
      indexes: [
        [
          {
            "headers.context": 1,
          },
        ],
        [
          {
            "headers.groups": 1,
          },
        ],
        [{ "body.some-index": 1 }],
      ],
      connection: {
        protocol,
        user,
        password,
        host,
        database,
        parameters: {
          authSource: "admin",
          retryWrites: true,
          w: "majority",
        },
        autoIndex: true,
      },
    });
    expect(secretFake).to.have.been.calledWith("mongodb-view-store");

    const findFnResult = await viewStoreFake.lastCall.lastArg.findFn({
      query,
      sort,
    });

    expect(findFake).to.have.been.calledWith({
      store,
      query,
      sort,
      options: {
        lean: true,
      },
    });
    expect(findFnResult).to.equal(foundObjs);

    const countFnResult = await viewStoreFake.lastCall.lastArg.countFn({
      query,
    });

    expect(countFake).to.have.been.calledWith({
      store,
      query,
    });
    expect(countFnResult).to.equal(count);

    const steamFnResult = await viewStoreFake.lastCall.lastArg.streamFn({
      query,
      sort,
      parallel,
      fn: fnFake,
    });

    expect(findFake).to.have.been.calledWith({
      store,
      query,
      sort,
      options: {
        lean: true,
      },
    });
    expect(steamFnResult).to.equal(foundObjs);

    const mongoKey = "$some-mongo-key";
    const plainKey = "some-plain-key";
    const writeFnResult = await viewStoreFake.lastCall.lastArg.writeFn({
      mark,
      query,
      data: {
        [mongoKey]: { a: 3 },
        [plainKey]: 5,
        $set: { k: 9 },
      },
    });
    expect(writeFake).to.have.been.calledWith({
      store,
      query,
      update: {
        $set: {
          [plainKey]: 5,
          k: 9,
        },
        [mongoKey]: { a: 3 },
      },
      options: {
        lean: true,
        omitUndefined: true,
        upsert: true,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
        session: store.session,
      },
    });
    expect(writeFnResult).to.equal(writeResult);

    const removeFnResult = await viewStoreFake.lastCall.lastArg.removeFn(
      query,
      {
        mark,
      },
    );
    expect(store.deleteOne).to.have.been.calledWith(query, {
      session: store.session,
    });
    expect(removeFnResult).to.deep.equal({ deletedCount: 2 });

    await mongodbViewStore();
    expect(storeFake).to.have.been.calledOnce;
  });
});
