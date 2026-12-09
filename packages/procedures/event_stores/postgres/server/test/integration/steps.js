import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { COMMITTED, DUPLICATE } from "@blossm/event-outcome-consts";
import { replace, restore } from "sinon";
import { connect } from "@blossm/postgres-database";
import prepareStores, { find } from "@blossm/postgres-event-store-storage";
import eventRoute, { run } from "@blossm/command-event";
import commandPost from "@blossm/command-post";
import commandLogger from "@blossm/logger";

import genericDeps from "@blossm/event-store/deps.js";
import eventStore from "../../index.js";
import deps from "../../deps.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

const namespace = `blossm_test_${randomUUID().replaceAll("-", "")}`;
const rules = [
  { id: "finish", action: "add", domain: "counter", service: "test" },
];
const step = {
  consumer: "finish.counter.test",
  rule: "finish",
  operation: "some-source-hash",
  step: "some-step",
};
const event = (root, payload = { amount: 1 }) => ({
  headers: {
    root,
    action: "add",
    domain: "counter",
    service: "test",
    network: "test",
    topic: "add.counter.test",
    version: 0,
    created: new Date().toISOString(),
    idempotency: randomUUID(),
  },
  payload,
  context: { shop: { root: "shop", service: "test", network: "test" } },
});

// Real PostgreSQL, the real generic event-store routes, and the real command
// runner calling those routes as its event store. HTTP is the only thing left
// out.
describe("Postgres event store steps and events run from them", function () {
  this.timeout(20000);
  let database;
  let stores;
  let routes;
  let failPublish;
  let onPublish;
  let previousEnv;
  let recover;

  const call = async (route, req = {}) => {
    let body;
    await routes[route](
      { params: {}, query: {}, body: {}, ...req },
      {
        send: (sent) => (body = sent),
        sendStatus: (status) => (body = status),
      },
    );
    return body;
  };
  const commit = (eventData, overrides = {}) =>
    call("POST /steps", {
      body: {
        ...step,
        eventData,
        tx: { id: randomUUID(), path: [] },
        ...overrides,
      },
    });
  const read = (overrides = {}) =>
    call("GET /steps", { query: { ...step, ...overrides } });
  const post = (eventData, body = {}) =>
    call("POST /", {
      body: { eventData, tx: { id: randomUUID(), path: [] }, ...body },
    });
  const rows = () =>
    find({
      store: stores.eventStore,
      sort: { "headers.created": 1 },
      limit: 1000,
    });
  const numbered = (length) => Array.from({ length }, (_, index) => index);
  const numbersOf = async (root) =>
    (
      await find({
        store: stores.eventStore,
        query: { "headers.root": root },
        sort: { "headers.number": 1 },
        limit: null,
      })
    ).map(({ headers }) => headers.number);
  const status = async (fn) => {
    try {
      await fn();
    } catch (error) {
      return error.statusCode;
    }
    assert.fail("Expected the call to fail.");
  };

  // The command side, wired to the routes above as a deployed command is
  // wired to its event store over RPC.
  const runner = (mainFn) => {
    const counts = { main: 0 };
    const options = {
      rules,
      mainFn: async (input) => {
        counts.main++;
        return mainFn(input);
      },
      readStepFn: async ({ domain, service, ...query }) =>
        (await call("GET /steps", { query })).events,
      commitStepFn: ({ domain, service, context, claims, ...body }) =>
        call("POST /steps", { body }),
      aggregateFn: () => () => {},
      queryAggregatesFn: () => () => {},
      readFactFn: () => () => {},
      streamFactFn: () => () => {},
      countFn: () => () => {},
      commandFn: () => () => {},
    };
    const runFn = run(options);
    const push = async (notice) => {
      let answered;
      await eventRoute({
        rules,
        eventFn: ({ hash }) => call("GET /events/:hash?", { params: { hash } }),
        runFn,
      })(
        {
          params: { rule: "finish" },
          body: {
            message: {
              data: Buffer.from(JSON.stringify(notice)).toString("base64"),
            },
          },
        },
        { sendStatus: (code) => (answered = code) },
      );
      return answered;
    };
    return { runFn, push, counts, options };
  };

  // An ordinary command request: it stores an "add" event, finishes the work
  // for it in the same request, and answers from the stored completion.
  // `stored` gets the source event's published notice once that event is
  // committed, before that work starts.
  const command = (stored) => {
    const notices = [];
    onPublish = async (notice) => notices.push(notice);
    // Any request's write may be the one that publishes this notice.
    const noticeOf = async (root) => {
      for (;;) {
        const notice = notices.find((sent) => sent.root == root);
        if (notice) return notice;
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
    };
    const counts = { event: 0 };
    const { runFn, push, options } = runner((input) => {
      if (input.operation) {
        counts.event++;
        return threeSteps(input);
      }
      return {
        events: [
          { action: "add", root: input.payload.root, payload: { amount: 1 } },
        ],
        afterCommit: { rule: "finish", event: 0 },
        thenFn: ({ outcomes, completion }) => ({
          response: {
            source: outcomes[0].stored.hash,
            completion: completion.hash,
          },
        }),
      };
    });
    const issue = async (root) => {
      const sent = {};
      await commandPost({
        ...options,
        runEventFn: runFn,
        eventFn: ({ hash }) => call("GET /events/:hash?", { params: { hash } }),
        addFn: async ({ eventData, tx, returnOutcomes, returnEvents }) => {
          const body = await call("POST /", {
            body: { eventData, tx, returnOutcomes, returnEvents },
          });
          await stored(await noticeOf(eventData[0].event.headers.root));
          return { delivery: "completed", body };
        },
      })(
        { body: { payload: { root }, headers: { idempotency: randomUUID() } } },
        {
          set: () => ({
            status: (statusCode) => ({
              send: (body) => Object.assign(sent, { statusCode, body }),
            }),
            sendStatus: (statusCode) => Object.assign(sent, { statusCode }),
          }),
        },
      );
      return sent;
    };
    return { issue, push, counts };
  };

  // Three writes with a pause between them, so that runs interleave.
  const threeSteps = async ({ operation, logEventsFn }) => {
    const { root } = operation.source.headers;
    for (const name of ["first", "second"]) {
      await logEventsFn([{ action: "note", root: `${root}-${name}` }], {
        step: name,
      });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return { events: [{ action: "note", root: `${root}-done` }] };
  };

  before(async () => {
    previousEnv = { ...process.env };
    Object.assign(process.env, {
      NAME: "finish",
      PROCEDURE: "command",
      HOST: "test.host",
      OPERATION_HASH: "finish-hash",
      DOMAIN: "counter",
      SERVICE: "test",
      NETWORK: "test",
      NODE_ENV: "test",
    });
    replace(deps.db, "connect", (config) => (database = connect(config)));
    routes = {};
    const server = {
      get: (handler, { path } = {}) => (
        (routes[`GET ${path}`] = handler),
        server
      ),
      post: (handler, { path = "/" } = {}) => (
        (routes[`POST ${path}`] = handler),
        server
      ),
      listen() {},
    };
    replace(genericDeps, "server", () => server);
    const compose = deps.eventStore;
    replace(deps, "eventStore", async (options) => {
      await compose(options);
      recover = options.publishPendingFn;
    });
    await eventStore({
      // Wide enough for 32 writers to each hold a connection at once.
      connection: { connectionString: process.env.TEST_POSTGRES_URL, max: 32 },
      namespace,
      // The rule runs for "add". What the command writes is "note", or each
      // of its own events would start the work again.
      handlers: {
        add: (state, payload) => ({ ...state, ...payload }),
        note: (state, payload) => ({ ...state, ...payload }),
      },
      publishFn: async (data) => {
        if (failPublish) throw new Error("publication unavailable");
        if (onPublish) await onPublish(data);
      },
      encryptFn: async (message) => message,
      signFn: async (hash) => `signed:${hash}`,
      blockPublisherPublicKeyFn: async () => Buffer.from("test-key"),
      isPublic: true,
    });
    restore();
    stores = await prepareStores({ database, namespace });
    replace(commandLogger, "error", () => {});
  });

  beforeEach(async () => {
    await database.query(
      `TRUNCATE ${Object.values(stores)
        .map(({ table }) => table)
        .join(", ")}`,
    );
    failPublish = false;
    onPublish = undefined;
  });

  after(async () => {
    restore();
    if (database && !database.ended) {
      await database.query(`DROP SCHEMA IF EXISTS "${namespace}" CASCADE`);
      await database.end();
    }
    for (const key of [
      "NAME",
      "PROCEDURE",
      "HOST",
      "OPERATION_HASH",
      "DOMAIN",
      "SERVICE",
      "NETWORK",
      "NODE_ENV",
    ])
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
  });

  it("commits a step once and answers the same stored events to an identical retry", async () => {
    const eventData = () => [
      { event: event("a", { amount: 1 }), number: 0 },
      { event: event("b", { amount: 2 }) },
    ];
    const first = await commit(eventData());
    assert.equal(first.outcome, COMMITTED);
    assert.deepEqual(
      first.events.map(({ headers }) => [headers.root, headers.number]),
      [
        ["a", 0],
        ["b", 0],
      ],
    );
    // Stored, and exactly what the store reads back.
    assert.deepEqual((await read()).events, first.events);
    assert.deepEqual(
      (await rows()).map(({ hash }) => hash).sort(),
      first.events.map(({ hash }) => hash).sort(),
    );

    // Made at a later time, by another transaction, with other caller keys.
    const again = await commit(eventData());
    assert.equal(again.outcome, DUPLICATE);
    assert.deepEqual(again.events, first.events);
    assert.equal((await rows()).length, 2);
    assert.equal((await find({ store: stores.countsStore })).length, 2);
  });

  it("answers the stored events to an identical retry of a step with a null payload", async () => {
    const eventData = () => [{ event: { ...event("nothing"), payload: null } }];
    const first = await commit(eventData());
    assert.equal(first.outcome, COMMITTED);
    assert.equal(first.events[0].payload, null);

    const retry = await commit(eventData());
    assert.equal(retry.outcome, DUPLICATE);
    assert.equal(retry.events[0].hash, first.events[0].hash);
    assert.equal((await rows()).length, 1);

    // Null is not empty: that is a different step.
    assert.equal(
      await status(() => commit([{ event: event("nothing", {}) }])),
      409,
    );
    assert.equal((await rows()).length, 1);
  });

  it("refuses a step's key reused for something else, and writes nothing", async () => {
    await commit([{ event: event("a", { amount: 1 }), number: 0 }]);
    for (const eventData of [
      [{ event: event("a", { amount: 2 }), number: 0 }],
      [{ event: event("other", { amount: 1 }), number: 0 }],
      [{ event: event("a", { amount: 1 }), number: 1 }],
      [{ event: { ...event("a", { amount: 1 }), context: {} }, number: 0 }],
      [
        { event: event("a", { amount: 1 }), number: 0 },
        { event: event("a", { amount: 1 }) },
      ],
    ])
      assert.equal(await status(() => commit(eventData)), 409);
    assert.equal((await rows()).length, 1);
    assert.deepEqual(
      (await find({ store: stores.countsStore })).map(({ value }) => value),
      [1],
    );
  });

  for (const numbered of [true, false])
    it(`lets concurrent writers of one step produce one event set (${
      numbered ? "numbered" : "unnumbered"
    })`, async () => {
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          commit([
            { event: event("raced"), ...(numbered && { number: 0 }) },
            { event: event("raced", { amount: 2 }) },
          ]),
        ),
      );
      assert.equal(
        results.filter(({ outcome }) => outcome == COMMITTED).length,
        1,
      );
      const [winner] = results;
      for (const result of results)
        assert.deepEqual(result.events, winner.events);
      assert.equal((await rows()).length, 2);
      // The losers' reserved numbers were rolled back with their writes.
      assert.deepEqual(
        (await find({ store: stores.countsStore })).map(({ value }) => value),
        [2],
      );
      assert.equal((await find({ store: stores.publicationsStore })).length, 0);
    });

  it("never refuses a step read while another writer commits it", async () => {
    // Writers start a little apart, so that some read the step while one
    // commits it.
    for (let round = 0; round < 40; round++) {
      const name = { step: `overlapped-${round}` };
      const results = await Promise.all(
        Array.from({ length: 10 }, async () => {
          await new Promise((resolve) =>
            setTimeout(resolve, Math.random() * 6),
          );
          return commit(
            [
              { event: event(`overlapped-${round}`) },
              { event: event(`overlapped-${round}`, { amount: 2 }) },
              { event: event(`overlapped-${round}`, { amount: 3 }) },
            ],
            name,
          );
        }),
      );
      for (const { events } of results)
        assert.deepEqual(events, results[0].events);
    }
    assert.equal((await rows()).length, 120);
  });

  for (const numbered of [true, false])
    it(`answers concurrent identical posts with one stored event set (${
      numbered ? "numbered" : "unnumbered"
    })`, async () => {
      const first = event("posted");
      const second = event("posted", { amount: 2 });
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          post(
            [
              { event: first, ...(numbered && { number: 0 }) },
              { event: second },
            ],
            { returnEvents: true },
          ),
        ),
      );
      assert.equal(
        results.filter(({ outcomes }) => outcomes[0] == COMMITTED).length,
        1,
      );
      const stored = await rows();
      assert.equal(stored.length, 2);
      for (const { outcomes, events } of results) {
        assert.ok(
          outcomes.every((outcome) => outcome == outcomes[0]),
          "one request's events are all committed or all duplicates",
        );
        assert.deepEqual(
          events.map(({ hash }) => hash).sort(),
          stored.map(({ hash }) => hash).sort(),
        );
      }
      // The losers' reserved numbers were rolled back with their writes.
      assert.deepEqual(
        (await find({ store: stores.countsStore })).map(({ value }) => value),
        [2],
      );
    });

  it("lets one of 32 concurrent posts of other events take a number and refuses the rest", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 32 }, () =>
        post([{ event: event("contested"), number: 0 }]),
      ),
    );
    assert.equal(
      results.filter(({ status }) => status == "fulfilled").length,
      1,
    );
    // Every loser gets the store's own refusal: no serialization failure,
    // deadlock or pool timeout reaches a caller.
    assert.deepEqual(
      results
        .filter(({ status }) => status == "rejected")
        .map(({ reason }) => [
          reason.statusCode,
          reason.message,
          reason.publicInfo,
        ]),
      Array.from({ length: 31 }, () => [
        412,
        "Event number incorrect.",
        { expected: 0, actual: 1 },
      ]),
    );
    assert.deepEqual(
      (await rows()).map(({ headers }) => headers.number),
      [0],
    );
    // The losers' reserved numbers were rolled back with their writes.
    assert.deepEqual(
      (await find({ store: stores.countsStore })).map(({ value }) => value),
      [1],
    );
  });

  it("lands 32 concurrent writers on 0 to 31 when each retries a refusal at the next number, refused by nothing but a 412", async () => {
    const refusals = [];
    const landed = await Promise.all(
      Array.from({ length: 32 }, async () => {
        // Bounded, so a store that never lets a writer land fails the test.
        for (let number = 0; number < 32; number++)
          try {
            await post([{ event: event("climbed"), number }]);
            return number;
          } catch (error) {
            // Only the store's own refusal is retried; anything else fails.
            if (error.statusCode != 412) throw error;
            refusals.push(error.publicInfo);
          }
        assert.fail("A writer never landed.");
      }),
    );
    assert.deepEqual(
      landed.toSorted((a, b) => a - b),
      numbered(32),
    );
    assert.deepEqual(await numbersOf("climbed"), numbered(32));
    assert.deepEqual(
      (await find({ store: stores.countsStore })).map(({ value }) => value),
      [32],
    );
    // Every writer but the first was refused at least once, and each refusal
    // names the number the store would have given instead.
    assert.ok(refusals.length >= 31);
    for (const { expected, actual } of refusals) assert.ok(actual > expected);
  });

  it("lands 32 concurrent unnumbered posts to one root on 0 to 31", async () => {
    await Promise.all(
      Array.from({ length: 32 }, () => post([{ event: event("queued") }])),
    );
    assert.deepEqual(await numbersOf("queued"), numbered(32));
    assert.deepEqual(
      (await find({ store: stores.countsStore })).map(({ value }) => value),
      [32],
    );
  });

  it("saves every one of many concurrent two-root posts whole, whichever root each names first", async () => {
    const rounds = 20;
    const writers = 16;
    for (let round = 0; round < rounds; round++) {
      // Any deadlock, serialization failure or timeout rejects here.
      const results = await Promise.all(
        Array.from({ length: writers }, (_, writer) =>
          post(
            (writer % 2 ? ["a", "b", "a"] : ["b", "a", "b"]).map((root) => ({
              event: event(root),
            })),
            { returnEvents: true },
          ),
        ),
      );
      const stored = new Set((await rows()).map(({ hash }) => hash));
      for (const { outcomes, events } of results) {
        assert.deepEqual(outcomes, [COMMITTED, COMMITTED, COMMITTED]);
        assert.ok(events.every(({ hash }) => stored.has(hash)));
      }
    }
    // Three events a post, three of every two posts to each root.
    const each = (rounds * writers * 3) / 2;
    assert.deepEqual(await numbersOf("a"), numbered(each));
    assert.deepEqual(await numbersOf("b"), numbered(each));
    assert.deepEqual(
      Object.fromEntries(
        (await find({ store: stores.countsStore })).map(({ root, value }) => [
          root,
          value,
        ]),
      ),
      { a: each, b: each },
    );
  });

  it("appends and commits steps at read committed, and creates blocks at repeatable read", async () => {
    // The isolation in effect in each transaction a route begins.
    const levels = [];
    const clients = new Set();
    const watch = (client) => {
      if (clients.has(client)) return;
      clients.add(client);
      const query = client.query.bind(client);
      client.query = async (...args) => {
        const result = await query(...args);
        if (/^BEGIN/.test(args[0]))
          levels.push(
            (await query("SHOW transaction_isolation")).rows[0]
              .transaction_isolation,
          );
        return result;
      };
    };
    database.on("acquire", watch);
    const begun = async (fn) => {
      levels.length = 0;
      await fn();
      return [...levels];
    };
    try {
      assert.deepEqual(await begun(() => post([{ event: event("level") }])), [
        "read committed",
      ]);
      assert.deepEqual(await begun(() => commit([{ event: event("level") }])), [
        "read committed",
      ]);
      const block = await begun(() => call("POST /create-block"));
      assert.ok(block.length);
      assert.deepEqual(
        block,
        block.map(() => "repeatable read"),
      );
    } finally {
      database.removeListener("acquire", watch);
      for (const client of clients) delete client.query;
    }
  });

  it("answers the stored events to a retry after the first answer was lost", async () => {
    const eventData = () => [{ event: event("lost"), number: 0 }];
    // The write commits, then the response never reaches the caller.
    await assert.rejects(
      routes["POST /steps"](
        { body: { ...step, eventData: eventData(), tx: { path: [] } } },
        {
          send: () => {
            throw new Error("connection reset");
          },
        },
      ),
      /connection reset/,
    );
    const [stored] = await rows();
    const retry = await commit(eventData());
    assert.equal(retry.outcome, DUPLICATE);
    assert.deepEqual(retry.events, [stored]);
    assert.equal((await rows()).length, 1);
  });

  it("answers a post's retry after the first answer was lost as a duplicate, by its key alone", async () => {
    const source = event("lost-post");
    const eventData = [{ event: source, number: 0 }];
    // The write commits, then the response never reaches the caller.
    await assert.rejects(
      routes["POST /"](
        { body: { eventData, tx: { path: [] }, returnEvents: true } },
        {
          send: () => {
            throw new Error("connection reset");
          },
        },
      ),
      /connection reset/,
    );
    const [stored] = await rows();
    const duplicate = { outcomes: [DUPLICATE], events: [stored] };
    // The number it asked for is taken, by itself: a duplicate, not a 412.
    assert.deepEqual(await post(eventData, { returnEvents: true }), duplicate);
    // A post is known by its key alone. Other content under the same key is
    // answered with the stored event and not written; only a step compares
    // content and refuses with a 409.
    assert.deepEqual(
      await post([{ event: { ...source, payload: { amount: 9 } } }], {
        returnEvents: true,
      }),
      duplicate,
    );
    assert.deepEqual(await rows(), [stored]);
    assert.deepEqual(
      (await find({ store: stores.countsStore })).map(({ value }) => value),
      [1],
    );
  });

  it("answers a commit's exact events even when publishing them then fails", async () => {
    failPublish = true;
    const source = event("source");
    const { outcomes, events } = await post([{ event: source }], {
      returnEvents: true,
    });
    assert.deepEqual(outcomes, [COMMITTED]);
    const [stored] = await rows();
    assert.deepEqual(events, [stored]);
    assert.equal(typeof stored.hash, "string");
    assert.equal(stored.headers.number, 0);
    // Its notice is still owed.
    assert.equal((await find({ store: stores.publicationsStore })).length, 1);

    // A duplicate answers the same stored event.
    const again = await post([{ event: source }], { returnEvents: true });
    assert.deepEqual(again.outcomes, [DUPLICATE]);
    assert.deepEqual(again.events, [stored]);

    // A step fails the same way: committed and answered, notice still owed.
    const stepped = await commit([{ event: event("stepped"), number: 0 }]);
    assert.equal(stepped.outcome, COMMITTED);
    assert.equal((await find({ store: stores.publicationsStore })).length, 2);
  });

  it("reads one event exactly, by hash or by root and number, whatever came after", async () => {
    const { events } = await post(
      [
        { event: event("exact", { amount: 1 }) },
        { event: event("exact", { amount: 5 }) },
      ],
      { returnEvents: true },
    );
    const [first, second] = events;
    assert.deepEqual(
      await call("GET /events/:hash?", { params: { hash: first.hash } }),
      first,
    );
    assert.deepEqual(
      await call("GET /events/:hash?", {
        query: { root: "exact", number: "1" },
      }),
      second,
    );
    for (const req of [
      { params: { hash: "missing" } },
      { query: { root: "exact", number: "2" } },
    ])
      assert.equal(await status(() => call("GET /events/:hash?", req)), 404);
  });

  it("runs racing deliveries of one event through several steps to one completion", async () => {
    const {
      events: [source],
    } = await post([{ event: event("order") }], { returnEvents: true });
    const { runFn, counts } = runner(threeSteps);

    // The request that saved the event and redeliveries of its notice, at once.
    const completions = await Promise.all(
      Array.from({ length: 6 }, () => runFn({ rule: "finish", event: source })),
    );
    for (const completion of completions)
      assert.equal(completion.hash, completions[0].hash);
    assert.deepEqual((await rows()).map(({ headers }) => headers.root).sort(), [
      "order",
      "order-done",
      "order-first",
      "order-second",
    ]);
    assert.deepEqual(
      (await find({ store: stores.countsStore })).map(({ value }) => value),
      [1, 1, 1, 1],
    );

    // Finished: a later delivery answers the stored completion and runs nothing.
    const before = counts.main;
    const later = await runFn({ rule: "finish", event: source });
    assert.equal(later.hash, completions[0].hash);
    assert.equal(counts.main, before);
    assert.equal((await rows()).length, 4);
  });

  it("races a request's own completion against its notice's push delivery to one effect", async () => {
    // Twelve requests, each racing the route its saved event's notice reaches.
    const roots = Array.from({ length: 12 }, (_, index) => `raced-${index}`);
    const pushes = [];
    const { issue, push } = command((notice) => {
      // The source event is committed and its notice is out: Pub/Sub delivers
      // it, twice, while the request goes on to finish inline.
      pushes.push(push(notice), push(notice));
    });
    const answers = await Promise.all(roots.map((root) => issue(root)));
    assert.equal(pushes.length, 24);
    assert.deepEqual([...new Set(await Promise.all(pushes))], [204]);

    const stored = await rows();
    assert.equal(stored.length, 48);
    for (const [index, root] of roots.entries()) {
      const mine = stored.filter(
        ({ headers }) =>
          headers.root.startsWith(`${root}-`) || headers.root == root,
      );
      assert.deepEqual(mine.map(({ headers }) => headers.root).sort(), [
        root,
        `${root}-done`,
        `${root}-first`,
        `${root}-second`,
      ]);
      // The caller was answered from the one stored completion.
      assert.equal(answers[index].statusCode, 202);
      assert.equal(
        answers[index].body.completion,
        mine.find(({ headers }) => headers.root == `${root}-done`).hash,
      );
      assert.equal(
        answers[index].body.source,
        mine.find(({ headers }) => headers.root == root).hash,
      );
    }
    assert.deepEqual(
      [
        ...new Set(
          (await find({ store: stores.countsStore, limit: 1000 })).map(
            ({ value }) => value,
          ),
        ),
      ],
      [1],
    );
  });

  it("answers a request from the completion its notice's push delivery stored first", async () => {
    let pushed;
    const { issue, push, counts } = command(async (notice) => {
      // Push delivery finishes the whole work before the request gets to it.
      pushed = await push(notice);
      assert.equal(counts.event, 1);
      assert.equal((await rows()).length, 4);
    });
    const sent = await issue("beaten");
    assert.equal(pushed, 204);
    // The request ran none of the work, and answered the winner's event.
    assert.equal(counts.event, 1);
    const stored = await rows();
    assert.equal(stored.length, 4);
    assert.equal(sent.statusCode, 202);
    assert.equal(
      sent.body.completion,
      stored.find(({ headers }) => headers.root == "beaten-done").hash,
    );
    assert.equal(
      sent.body.source,
      stored.find(({ headers }) => headers.root == "beaten").hash,
    );
  });

  it("recovers a source commit whose notice was never published into one effect", async () => {
    // The source event and its outbox row commit; publishing fails, as when
    // the process stops there.
    failPublish = true;
    await post([{ event: event("recovered") }]);
    assert.equal((await rows()).length, 1);

    // A restart drains the outbox to Pub/Sub, which pushes the notice to the
    // command's event route, and then once more.
    failPublish = false;
    const { push, counts } = runner(threeSteps);
    const notices = [];
    onPublish = async (notice) => notices.push(notice);
    await recover();
    assert.equal(notices.length, 1);
    assert.equal((await find({ store: stores.publicationsStore })).length, 0);
    assert.equal(await push(notices[0]), 204);
    assert.equal(await push(notices[0]), 204);
    assert.equal(counts.main, 1);
    assert.deepEqual((await rows()).map(({ headers }) => headers.root).sort(), [
      "recovered",
      "recovered-done",
      "recovered-first",
      "recovered-second",
    ]);
  });

  it("resumes after stopping between steps, without repeating the step it finished", async () => {
    const {
      events: [source],
    } = await post([{ event: event("resumed") }], { returnEvents: true });
    let stop = true;
    const { runFn, push } = runner(async (input) => {
      await input.logEventsFn([{ action: "note", root: "resumed-first" }], {
        step: "first",
      });
      if (stop) throw new Error("process stopped");
      return { events: [{ action: "note", root: "resumed-done" }] };
    });
    const notice = {
      hash: source.hash,
      root: "resumed",
      action: "add",
      domain: "counter",
      service: "test",
      network: "test",
    };
    // Not acknowledged, so it will be sent again.
    assert.equal(await push(notice), 503);
    assert.deepEqual((await rows()).map(({ headers }) => headers.root).sort(), [
      "resumed",
      "resumed-first",
    ]);
    stop = false;
    assert.equal(await push(notice), 204);
    const completion = await runFn({ rule: "finish", event: source });
    assert.equal(completion.headers.root, "resumed-done");
    assert.deepEqual((await rows()).map(({ headers }) => headers.root).sort(), [
      "resumed",
      "resumed-done",
      "resumed-first",
    ]);
  });

  it("refuses for good a rerun that would write something else, with no second effect", async () => {
    const {
      events: [source],
    } = await post([{ event: event("changed") }], { returnEvents: true });
    let attempt = 0;
    const { push } = runner(async (input) => {
      // Not derived from the source event: differs on each run.
      await input.logEventsFn(
        [
          {
            action: "note",
            root: "changed-step",
            payload: { attempt: ++attempt },
          },
        ],
        { step: "first" },
      );
      throw new Error("process stopped");
    });
    const notice = {
      hash: source.hash,
      root: "changed",
      action: "add",
      domain: "counter",
      service: "test",
      network: "test",
    };
    assert.equal(await push(notice), 503);
    assert.equal(await status(() => push(notice)), 409);
    const stored = await rows();
    assert.equal(stored.length, 2);
    assert.deepEqual(
      stored.find(({ headers }) => headers.root == "changed-step").payload,
      { attempt: 1 },
    );
  });

  it("refuses a notice whose event was never stored", async () => {
    const { push, counts } = runner(threeSteps);
    assert.equal(
      await status(() =>
        push({
          hash: "never-stored",
          root: "nowhere",
          action: "add",
          domain: "counter",
          service: "test",
          network: "test",
        }),
      ),
      400,
    );
    assert.equal(counts.main, 0);
    assert.equal((await rows()).length, 0);
  });
});
