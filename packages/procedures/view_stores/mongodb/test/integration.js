import assert from "node:assert/strict";
import mongoose from "mongoose";
import server, { __resetStoresForTest } from "../index.js";
import deps from "../deps.js";
import del from "../../generic/delete/index.js";
import put from "../../generic/put/index.js";
import composeUpdate from "../../../../lib/compose_update/index.js";
import { load } from "../../../../cli/blossm/test/load.js";
import marks from "../../test/marks.js";

const uri = process.env.BLOSSM_TEST_MONGODB_URI;
const integration = uri ? describe : describe.skip;

integration("MongoDB view store startup", function () {
  this.timeout(30000);
  const environment = { ...process.env };
  const viewStore = deps.viewStore;
  let connected = false;
  let composition;
  let start;

  before(async () => {
    assert.match(
      uri,
      /^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[A-Za-z0-9_-]+$/,
    );
    process.env.CONTEXT = "tenant";
    for (const key of [
      "MONGODB_PROTOCOL",
      "MONGODB_USER",
      "MONGODB_HOST",
      "MONGODB_DATABASE",
    ])
      delete process.env[key];
    __resetStoresForTest();
    await mongoose.connect(uri, {
      dbName: `blossm_view_startup_${process.pid}_${Date.now()}`,
      serverSelectionTimeoutMS: 5000,
    });
    connected = true;
    deps.viewStore = (options) => {
      composition = options;
    };
    start = () =>
      server({
        schema: {
          value: Number,
          email: String,
          enabled: Boolean,
          optional: String,
          title: String,
          status: String,
          items: [{ id: String, label: String }],
        },
        indexes: [
          [
            { email: 1 },
            { unique: true, partialFilterExpression: { "body.enabled": true } },
          ],
          [{ optional: 1 }, { sparse: true }],
          [{ title: "text" }, { name: "custom-search", weights: { title: 3 } }],
          [{ title: 1 }, { unique: true, sparse: true }],
        ],
        secretFn: async () => undefined,
      });
    await start();
  });

  after(async () => {
    try {
      if (connected) await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
      mongoose.deleteModel(/.*/);
      __resetStoresForTest();
      deps.viewStore = viewStore;
      for (const key of Object.keys(process.env))
        if (!(key in environment)) delete process.env[key];
      Object.assign(process.env, environment);
    }
  });

  describe("marked mutations", () => {
    marks({
      rounds: 40,
      store: () => ({
        ...composition,
        // A row gone and what was kept of it still there.
        lose: (id) => mongoose.model("views").deleteOne({ "headers.id": id }),
      }),
      context: { tenant: { root: "A", service: "core", network: "local" } },
    });

    const row = (id) => ({ "headers.id": id });
    const data = (id, body) => ({
      "headers.id": id,
      "headers.context": {
        root: "A",
        domain: "tenant",
        service: "core",
        network: "local",
      },
      ...body,
    });

    it("keeps what a row took in a collection of its own, and keeps it when the row goes", async () => {
      const id = `marks-${Date.now()}-a`;
      await composition.writeFn({
        query: row(id),
        data: data(id, { "body.value": 1 }),
        mark: { key: "some-key", number: 3, generation: 2 },
      });
      const kept = async () =>
        (
          await mongoose.connection
            .collection("view_marks")
            .findOne({ _id: id })
        )?.marks;
      assert.deepEqual(await kept(), {
        "some-key": { number: 3, generation: 2 },
      });
      const [found] = await composition.findFn({ query: row(id) });
      assert.equal(JSON.stringify(found).includes("some-key"), false);
      assert.deepEqual(
        await composition.removeFn(row(id), {
          mark: { key: "other-key", number: 0, generation: 0 },
        }),
        { deletedCount: 1 },
      );
      assert.deepEqual(await composition.findFn({ query: row(id) }), []);
      assert.deepEqual(await kept(), {
        "some-key": { number: 3, generation: 2 },
        "other-key": { number: 0, generation: 0 },
      });
    });

    it("says a value another row has alone is taken, not that the write was older, and keeps no mark of it", async () => {
      const first = `marks-${Date.now()}-b`;
      const second = `marks-${Date.now()}-c`;
      const title = `only one ${first}`;
      await composition.writeFn({
        query: row(first),
        data: data(first, { "body.title": title }),
        mark: { key: "k", number: 1, generation: 0 },
      });
      await assert.rejects(
        composition.writeFn({
          query: row(second),
          data: data(second, { "body.title": title }),
          mark: { key: "k", number: 9, generation: 0 },
        }),
        (error) => error.code === 11000,
      );
      assert.equal(
        await mongoose.connection
          .collection("view_marks")
          .findOne({ _id: second }),
        null,
      );
      // The refused write's number was not taken, so a lower one still is.
      const written = await composition.writeFn({
        query: row(second),
        data: data(second, { "body.title": `another ${second}` }),
        mark: { key: "k", number: 2, generation: 0 },
      });
      assert.equal(written.body.title, `another ${second}`);
    });
  });

  it("starts with one unique view-ID index and rejects duplicate IDs", async () => {
    assert.equal(typeof composition.writeFn, "function");
    const model = mongoose.model("views");
    const indexes = (await model.collection.indexes()).filter(
      ({ key }) => Object.keys(key).length === 1 && key["headers.id"] === 1,
    );
    assert.equal(indexes.length, 1);
    assert.equal(indexes[0].unique, true);
    const view = {
      headers: {
        id: "same-id",
        context: {
          root: "A",
          domain: "tenant",
          service: "core",
          network: "local",
        },
      },
      body: { value: 1 },
    };
    await model.create(view);
    await assert.rejects(model.create(view), (error) => error.code === 11000);
  });

  it("deletes only the selected tenant's row and rejects unsafe selectors", async () => {
    const model = mongoose.model("views");
    const context = (root) => ({
      root,
      domain: "tenant",
      service: "core",
      network: "local",
    });
    await model.insertMany([
      {
        headers: { id: "tenant-b", context: context("B") },
        body: { value: 2 },
      },
      {
        headers: { id: "tenant-a", context: context("A") },
        body: { value: 2 },
      },
    ]);
    let result;
    const response = {
      status: (code) => {
        assert.equal(code, 200);
        return {
          send: (body) => {
            result = body;
          },
        };
      },
    };
    const handler = del({ removeFn: composition.removeFn });
    const mark = {
      network: "local",
      service: "core",
      domain: "thing",
      root: "some-root",
      number: "1",
      generation: "0",
    };
    // B's row by A: the row named is not A's, and stays.
    await handler(
      {
        params: { id: "tenant-b" },
        query: {
          query: { value: 2 },
          context: { tenant: context("A") },
          mark: { ...mark, root: "another-root" },
        },
      },
      response,
    );
    assert.deepEqual(result, { deletedCount: 0 });
    await handler(
      {
        params: { id: "tenant-a" },
        query: {
          query: { value: 2 },
          context: { tenant: context("A") },
          mark,
        },
      },
      response,
    );
    assert.deepEqual(result, { deletedCount: 1 });
    assert.equal(await model.countDocuments({ "headers.id": "tenant-a" }), 0);
    assert.equal(await model.countDocuments({ "headers.id": "tenant-b" }), 1);
    await assert.rejects(
      handler(
        {
          params: {},
          query: {
            query: { value: 2 },
            context: { tenant: context("B") },
            mark,
          },
        },
        response,
      ),
      (error) => error.statusCode === 400,
    );
    await assert.rejects(
      handler({ params: { id: "tenant-b" }, query: { mark } }, response),
      (error) => error.statusCode === 403,
    );
    await assert.rejects(
      handler(
        {
          params: { id: "tenant-b" },
          query: { context: { tenant: context("B") } },
        },
        response,
      ),
      (error) => error.statusCode === 400,
    );
    assert.equal(await model.countDocuments({ "headers.id": "tenant-b" }), 1);
  });

  it("preserves generated ID guards and element filters through actual Mongo mutations", async () => {
    const model = mongoose.model("views");
    const context = { root: "A", service: "core", network: "local" };
    await model.create({
      headers: { id: "guarded", context: { ...context, domain: "tenant" } },
      body: {
        status: "inactive",
        items: [
          { id: "first", label: "old" },
          { id: "second", label: "old" },
        ],
      },
    });
    let notifications = 0;
    let event = 0;
    const run = async (operation, push = false) => {
      const dispatch = async (handler, request) => {
        let statusCode, body;
        await handler(request, {
          status: (code) => ({
            send: (value) => {
              statusCode = code;
              body = value;
            },
          }),
          sendStatus: (code) => {
            statusCode = code;
          },
        });
        return { statusCode, ...(body && { body }) };
      };
      const projection = await load(
        "blossm/src/projection/deploy/src/index.js",
        {
          projection: (options) => options,
          config: { name: "example", context: "tenant" },
          process: { env: { CONTEXT: "tenant", NODE_ENV: "local" } },
          composeUpdate,
          handlers: { core: { example: () => ({ ...operation, context }) } },
          viewStore: () => ({
            set: ({ context }) => ({
              update: (body) =>
                dispatch(
                  put({
                    writeFn: composition.writeFn,
                    formatFn: ({ body }) => body,
                  }),
                  { params: { id: body.id }, body: { ...body, context } },
                ),
              delete: (id, { query, mark }) =>
                dispatch(del({ removeFn: composition.removeFn }), {
                  params: { id },
                  query: { query, context, mark },
                }),
            }),
          }),
          gcpToken: () => {},
          gcpSecret: {},
          gcpQueue: { enqueue() {} },
          command: () => {
            notifications++;
            throw new Error("No-op must not notify");
          },
          logger: { error() {} },
        },
      );
      await projection.mainFn({
        aggregate: {
          headers: {
            network: "local",
            service: "core",
            domain: "example",
            root: "root",
            // Each run is of a later event, so the row takes each.
            lastEventNumber: ++event,
          },
        },
        generation: 0,
        push,
      });
    };
    await run(
      {
        id: "guarded",
        query: { status: "active" },
        update: { status: "changed" },
      },
      true,
    );
    assert.equal(
      (await model.findOne({ "headers.id": "guarded" }).lean()).body.status,
      "inactive",
    );
    assert.equal(notifications, 0);
    await run(
      {
        id: "missing",
        query: { status: "active" },
        update: { status: "changed" },
      },
      true,
    );
    assert.equal(await model.countDocuments({ "headers.id": "missing" }), 0);
    await run({
      id: "guarded",
      query: { status: "inactive" },
      update: { status: "active" },
    });
    assert.equal(
      (await model.findOne({ "headers.id": "guarded" }).lean()).body.status,
      "active",
    );
    await run({
      id: "guarded",
      query: { status: "active" },
      update: { $set: { "items.$[item].label": "new" } },
      arrayFilters: [{ "item.id": "first" }],
    });
    assert.deepEqual(
      (await model.findOne({ "headers.id": "guarded" }).lean()).body.items.map(
        ({ label }) => label,
      ),
      ["new", "old"],
    );
    await run({ id: "created", update: { status: "created" } });
    assert.equal(await model.countDocuments({ "headers.id": "created" }), 1);
    await run({ id: "guarded", query: { status: "inactive" }, del: true });
    assert.equal(await model.countDocuments({ "headers.id": "guarded" }), 1);
    await run({ id: "guarded", query: { status: "active" }, del: true });
    assert.equal(await model.countDocuments({ "headers.id": "guarded" }), 0);
  });

  it("enforces configured partial uniqueness and retains sparse/text index options", async () => {
    const model = mongoose.model("views");
    const indexes = await model.collection.indexes();
    const email = indexes.find(({ key }) => key["body.email"] === 1);
    assert.equal(email.unique, true);
    assert.deepEqual(email.partialFilterExpression, { "body.enabled": true });
    assert.equal(
      indexes.find(({ key }) => key["body.optional"] === 1).sparse,
      true,
    );
    assert.equal(
      indexes.find(({ name }) => name === "custom-search").weights[
        "body.title"
      ],
      3,
    );
    const title = indexes.filter(({ key }) => key["body.title"] === 1);
    assert.equal(title.length, 1);
    assert.equal(title[0].unique, true);
    assert.equal(title[0].sparse, true);
    const row = (id, enabled, title) => ({
      headers: {
        id,
        context: {
          root: "A",
          domain: "tenant",
          service: "core",
          network: "local",
        },
      },
      body: { email: "same@example.invalid", enabled, title },
    });
    await model.create(row("index-one", true, "alpha"));
    await assert.rejects(
      model.create(row("index-two", true, "beta")),
      (error) => error.code === 11000 && error.keyPattern["body.email"] === 1,
    );
    await model.create(row("index-three", false, "gamma"));
    await model.create(row("index-four", false, "delta"));
    await assert.rejects(
      model.create(row("index-five", false, "alpha")),
      (error) => error.code === 11000 && error.keyPattern["body.title"] === 1,
    );
    assert.equal(
      await model.countDocuments({ $text: { $search: "alpha" } }),
      1,
    );
  });

  // Reads the rows the test above left: alpha (enabled), gamma and delta.
  it("searches by word and by part of a word, alone and beside a query", async () => {
    const ids = async (read) =>
      (await composition.findFn(read)).map((row) => row.headers.id);
    assert.deepEqual(await ids({ query: {}, text: "alpha" }), ["index-one"]);
    // Part of a word matches where a whole word doesn't.
    assert.deepEqual(await ids({ query: {}, text: "gam" }), ["index-three"]);
    assert.deepEqual(
      await ids({ query: { "body.enabled": false }, text: "alpha" }),
      [],
    );
    assert.deepEqual(
      await ids({ query: { "body.enabled": false }, text: "delt" }),
      ["index-four"],
    );
    // A query with alternatives of its own keeps them beside the search.
    assert.deepEqual(
      await ids({
        query: { $or: [{ "body.title": "alpha" }, { "body.title": "gamma" }] },
        text: "gamma",
      }),
      ["index-three"],
    );
    // Whole words come before parts of words, then the asked order.
    assert.deepEqual(
      await ids({ query: {}, text: "a", sort: { "body.title": -1 } }),
      ["index-three", "index-four", "index-one"],
    );
    assert.deepEqual(
      await ids({
        query: {},
        text: "a",
        sort: { "body.title": 1 },
        skip: 1,
        limit: 1,
      }),
      ["index-four"],
    );
    // As a read arrives: within its context, and with chosen fields.
    const context = {
      "headers.context": {
        root: "A",
        domain: "tenant",
        service: "core",
        network: "local",
      },
    };
    assert.deepEqual(await ids({ query: context, text: "gam" }), [
      "index-three",
    ]);
    assert.deepEqual(
      await ids({
        query: { ...context, "headers.context.root": "B" },
        text: "gam",
      }),
      [],
    );
    const [chosen] = await composition.findFn({
      query: context,
      text: "alpha",
      select: { "headers.id": 1 },
    });
    assert.equal(chosen.headers.id, "index-one");
    // An id is looked for whole, never in part.
    assert.deepEqual(
      await ids({ query: {}, text: "2f6a1c1e-8a0b-4c53-9d2e-1b7a5e4c3d21" }),
      [],
    );
    assert.equal(await composition.countFn({ query: {}, text: "gam" }), 1);
    assert.equal(await composition.countFn({ query: {}, text: "a" }), 3);
    const streamed = [];
    await composition.streamFn({
      query: {},
      text: "delt",
      fn: (row) => streamed.push(row.headers.id),
    });
    assert.deepEqual(streamed, ["index-four"]);
  });

  // It drops what the rows of the tests above took. The marked mutations
  // below it in this file run after it, on rows of their own.
  it("makes the marks' collection at start, before it serves, on a database that has none", async () => {
    const collections = async () =>
      (
        await mongoose.connection.db
          .listCollections({ name: "view_marks" })
          .toArray()
      ).length;
    await mongoose.connection.dropCollection("view_marks");
    assert.equal(await collections(), 0);
    mongoose.deleteModel(/.*/);
    __resetStoresForTest();
    let there;
    deps.viewStore = (options) => {
      // What is there when the routes are handed over.
      there = collections();
      composition = options;
    };
    await start();
    assert.equal(await there, 1);

    // The first mutation, and the first replay, make no collection.
    const id = `fresh-${Date.now()}`;
    const written = await composition.writeFn({
      query: { "headers.id": id },
      data: {
        "headers.id": id,
        "headers.context": {
          root: "A",
          domain: "tenant",
          service: "core",
          network: "local",
        },
        "body.value": 1,
      },
      mark: { key: "k", number: 0, generation: 0 },
    });
    assert.equal(written.body.value, 1);
    assert.equal(await composition.generationFn(), 1);
    // Started again where the collection is, it starts.
    mongoose.deleteModel(/.*/);
    __resetStoresForTest();
    await start();
    assert.equal(await composition.generationFn(), 2);
  });
});
