import assert from "node:assert/strict";
import * as chai from "chai";
import { hasOptions } from "@blossm/format-mongodb-schema";
import { load } from "./load.js";

const types = { String: "string", Boolean: "boolean", Number: "number" };

// Whether a value fits what is declared for it, as a store reads the
// declaration: a member that is not declared is dropped, not refused.
const fits = (value, declared) =>
  typeof declared == "string"
    ? typeof value == types[declared]
    : hasOptions(declared)
      ? fits(value, declared.type)
      : value !== null &&
        typeof value == "object" &&
        Object.entries(value).every(
          ([key, member]) => !(key in declared) || fits(member, declared[key]),
        );

// Runs one test of the event store's generated integration suite against a
// store held in memory. `handlers` make an aggregate's state from its events,
// and a payload that does not fit `schema` is refused.
const run = async (name, { examples, handlers, schema = {}, indexes }) => {
  const cases = new Map();
  const roots = new Map();
  const posted = [];
  const state = (events) =>
    events.reduce((state, e) => handlers[e.action](state, e.payload), {});
  const aggregate = (root) => ({
    headers: { root, lastEventNumber: roots.get(root).length - 1 },
    state: state(roots.get(root)),
  });
  const json = (value, statusCode = 200) => ({
    statusCode,
    body: JSON.stringify(value),
  });
  const block = {
    hash: "h",
    headers: { pHash: "h", number: 1, key: "" },
    signature: "",
  };
  let ids = 0;
  await load(
    "blossm/src/event_store/deploy/src/base_test/integration/index.js",
    {
      chai,
      chaiDatetime: () => {},
      sinonChai: () => {},
      crypto: { verify: () => true },
      hash: () => ({ create: () => "h" }),
      hasOptions,
      dateString: () => "now",
      uuid: () => `id-${ids++}`,
      config: {
        domain: "d",
        service: "s",
        schema,
        indexes,
        testing: { examples },
      },
      topics: {},
      expectations: { invalidPayloadStatus: 400 },
      process: { env: { MAIN_CONTAINER_NAME: "store" } },
      describe: (_name, fn) => fn(),
      before: () => {},
      after: () => {},
      it: (name, fn) => cases.set(name, fn),
      request: {
        post: async (url, { body } = {}) => {
          if (url.endsWith("/create-block")) return json(block);
          for (const { event } of body.eventData) {
            const { root, action } = event.headers;
            posted.push(event);
            if (!fits(event.payload, schema)) return json({}, 400);
            roots.set(root, [
              ...(roots.get(root) ?? []),
              { action, payload: event.payload },
            ]);
          }
          return { statusCode: 204 };
        },
        get: async (url, { query } = {}) => {
          const [, count, root] =
            new URL(url).pathname.match(/(\/count)?\/([^/]+)$/) ?? [];
          if (count) return json({ count: roots.get(root)?.length ?? 0 });
          if (root) return json(aggregate(root));
          const [{ key, value }] = JSON.parse(query.pairs);
          // Newest first, so the root under test is not the first found.
          return json(
            [...roots.keys()]
              .reverse()
              .map(aggregate)
              .filter((found) => found.state[key] === value),
          );
        },
        stream: async (url, fn, options) => {
          const [first, , third] = [...roots.keys()];
          const send = (value) => fn(Buffer.from(JSON.stringify(value)));
          if (url.endsWith("/roots")) return send({ root: first });
          if (!options) return send(aggregate(first));
          for (const root of [first, third])
            send({ headers: { root, lastEventNumber: 0 } });
        },
      },
    },
  );
  await cases.get(name)();
  return posted;
};

// The second handler leaves a state that is not its payload.
const handlers = {
  issue: (state, payload) => ({ ...state, ...payload }),
  fail: (state) => ({ ...state, attempts: (state.attempts ?? 0) + 1 }),
};
const issue = { action: "issue", payload: { issued: true } };
const fail = (attempts) => ({
  action: "fail",
  payload: { attemptId: `attempt-${attempts}` },
  ...(attempts && { result: { issued: true, attempts } }),
});
const schema = { note: "String", issued: "Boolean", attemptId: "String" };

describe("Generated event store examples", () => {
  it("holds the first two examples against result where one is stated", async () => {
    const store = { handlers, schema, indexes: ["issued"] };
    await run("should return successfully", {
      ...store,
      examples: [issue, fail(1)],
    });
    // The state is not the payload, and nothing says what it is.
    await assert.rejects(
      run("should return successfully", {
        ...store,
        examples: [issue, fail()],
      }),
      /state\.attemptId/,
    );
    // The state read back and the one found by the index are both held to it.
    await assert.rejects(
      run("should return successfully", {
        ...store,
        examples: [issue, { ...fail(1), result: { attempts: 2 } }],
      }),
      /state\.attempts/,
    );
    // Other roots hold the indexed value too, with only the second example
    // applied. The one both were applied to is the one held to the result.
    await run("should return successfully", {
      schema,
      handlers: {
        ...handlers,
        fail: (state, payload) => ({ ...handlers.fail(state), ...payload }),
      },
      indexes: ["attemptId"],
      examples: [
        issue,
        { ...fail(1), result: { ...fail(1).result, ...fail(1).payload } },
      ],
    });
  });

  it("applies every example in order to one root", async () => {
    const name = "should apply every example in order";
    const posted = await run(name, {
      handlers,
      schema,
      examples: [issue, fail(1), fail(2)],
    });
    assert.deepEqual(
      posted.map((event) => event.payload),
      [issue.payload, fail(1).payload, fail(2).payload],
    );
    assert.equal(new Set(posted.map((event) => event.headers.root)).size, 1);
    // A third example is run, not only kept for its values.
    await assert.rejects(
      run(name, {
        handlers,
        schema,
        examples: [issue, fail(1), { ...fail(2), result: { attempts: 3 } }],
      }),
      /state\.attempts/,
    );
    await assert.rejects(
      run(name, {
        handlers: { ...handlers, fail: undefined },
        schema,
        examples: [issue, fail(1)],
      }),
    );
  });

  it("sends a wrong value for every schema field, held by an example or not", async () => {
    const posted = await run("should return an error if incorrect params", {
      handlers,
      schema,
      examples: [issue, fail(1)],
    });
    assert.deepEqual(
      posted.map(({ headers, payload }) => [headers.action, payload]),
      [
        // No example holds `note`, so the first is used.
        ["issue", { issued: true, note: { a: 1 } }],
        ["issue", { issued: "some-string" }],
        ["fail", { attemptId: { a: 1 } }],
      ],
    );
  });

  // A map with a child called `type` is not a field with options: each of its
  // children is sent wrong, then the map itself. A field with options is sent
  // wrong whole.
  it("sends a nested map's children wrong, one called type too", async () => {
    const schema = {
      device: { ip: "String", type: { type: "String" } },
      label: { type: "String", required: false },
    };
    const posted = await run("should return an error if incorrect params", {
      handlers,
      schema,
      examples: [
        { action: "issue", payload: { device: { ip: "i", type: "t" } } },
        issue,
      ],
    });
    assert.deepEqual(
      posted.map(({ payload }) => payload),
      [
        { device: { ip: { a: 1 }, type: "t" } },
        { device: { ip: "i", type: { a: 1 } } },
        { device: "bad-object" },
        { device: { ip: "i", type: "t" }, label: { a: 1 } },
      ],
    );
  });
});
