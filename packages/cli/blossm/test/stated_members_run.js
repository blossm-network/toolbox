import assert from "node:assert/strict";
import * as chai from "chai";
import createPublication from "@blossm/event-store-create-publication";
import { load } from "./load.js";

// Each member below is taken by the testing contract. These run the generated
// suite that reads it, at its own path, and show a wrong answer fails.
const matcher = () =>
  load("utils/merge_cli_template/template/base_test/assert_response.js", {
    chai,
  });

const suite = async (kind, deps) => {
  const cases = new Map();
  await load(`blossm/src/${kind}/deploy/src/base_test/integration/index.js`, {
    chai,
    checkResponse: await matcher(),
    process: { env: {} },
    console: { log: () => {} },
    describe: (_name, fn) => fn(),
    it: (name, fn) => cases.set(name, fn),
    ...deps,
  });
  await cases.get("should return successfully")();
};

// A fact or a view composite that answers every read with `answer`.
const read = (kind, step, answer) =>
  suite(kind, {
    config: { testing: { steps: [step] } },
    request: { get: async () => answer },
  });

// A projection whose view store then reads back `content`.
const project = async (result, content) =>
  suite("projection", {
    config: {
      name: "v",
      testing: { steps: [{ event: { domain: "d", service: "s" }, result }] },
    },
    dateString: () => "now",
    push: await load("utils/merge_cli_template/template/base_test/pubsub.js", {
      createPublication,
    }),
    request: {
      // What is pushed is a notice as the event store publishes it.
      post: async (_url, { body }) => {
        assert.deepEqual(
          JSON.parse(Buffer.from(body.message.data, "base64").toString()),
          { domain: "d", service: "s", timestamp: "now" },
        );
        return { statusCode: 204 };
      },
    },
    viewStore: () => ({
      set: () => ({ read: async () => ({ body: { content } }) }),
    }),
  });

// A projection handler that returns what it was given.
const handled = async (example) => {
  let test;
  await load("blossm/src/projection/deploy/src/base_test/unit/handlers.js", {
    chai,
    sinonChai: () => {},
    restore: () => {},
    afterEach: () => {},
    config: {
      testing: {
        handlers: [
          { event: { service: "s", domain: "d" }, examples: [example] },
        ],
      },
    },
    handlers: { s: { d: (given) => given } },
    describe: (_name, fn) => fn(),
    it: (_name, fn) => (test = fn),
  });
  await test();
};

describe("Stated testing members are run where they are written", () => {
  it("projection handler: gives an id or replay flag that is falsy, and never an action", async () => {
    const state = { a: 1 };
    await handled({ state, id: 0, result: { state, id: 0 } });
    await handled({ state, action: "chirp", result: { state } });
    await handled({
      state,
      replayFlag: false,
      result: { state, replayFlag: false },
    });
    await assert.rejects(
      handled({ state, id: 0, result: { state } }),
      chai.AssertionError,
    );
  });

  for (const kind of ["fact", "view_composite"]) {
    const body = JSON.stringify({ found: true });
    it(`${kind}: holds a step to its code beside a response`, async () => {
      const step = { code: 404, response: { found: true } };
      await read(kind, step, { statusCode: 404, body });
      await assert.rejects(
        read(kind, step, { statusCode: 200, body }),
        chai.AssertionError,
      );
      // The response is still checked beside a code.
      await assert.rejects(
        read(kind, step, {
          statusCode: 404,
          body: JSON.stringify({ found: false }),
        }),
        chai.AssertionError,
      );
    });
    it(`${kind}: expects 200 of a step that states no code`, async () => {
      await read(
        kind,
        { response: { found: true } },
        { statusCode: 200, body },
      );
      await assert.rejects(
        read(kind, { response: { found: true } }, { statusCode: 404, body }),
        chai.AssertionError,
      );
      await assert.rejects(
        read(kind, {}, { statusCode: 500 }),
        chai.AssertionError,
      );
    });
  }

  it("projection: checks a value that is false, zero or blank", async () => {
    await project({ value: false }, false);
    await assert.rejects(project({ value: false }, true), chai.AssertionError);
    await project({ value: 0 }, 0);
    await assert.rejects(project({ value: 0 }, 1), chai.AssertionError);
    await project({ value: null }, { any: 1 });
    await assert.rejects(
      project({ value: null }, undefined),
      chai.AssertionError,
    );
    await assert.rejects(
      project({ value: { a: 1 } }, { a: 2 }),
      chai.AssertionError,
    );
  });

  it("projection: checks values, an empty list too", async () => {
    await project({ values: [] }, []);
    await assert.rejects(project({ values: [] }, [{}]), chai.AssertionError);
    await project({ values: [{ a: 1 }] }, [{ a: 1, b: 2 }]);
    await assert.rejects(
      project({ values: [{ a: 1 }] }, [{ a: 2 }]),
      chai.AssertionError,
    );
  });
});
