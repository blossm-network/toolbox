import assert from "node:assert/strict";
import * as chai from "chai";
import { load } from "./load.js";

// Runs the command's generated integration suite against a command that
// answers every request with `body`.
const run = async (step, body, sent = []) => {
  const cases = new Map();
  await load("blossm/src/command/deploy/src/base_test/integration/index.js", {
    chai,
    assertResponse: await load(
      "utils/merge_cli_template/template/base_test/assert_response.js",
      { chai },
    ),
    config: { testing: { steps: [{ code: 202, ...step }] } },
    process: { env: {} },
    console: { log: () => {} },
    describe: (_name, fn) => fn(),
    it: (name, fn) => cases.set(name, fn),
    dateString: () => "now",
    uuid: () => "id",
    request: {
      post: async (_url, request) => {
        sent.push(request.body);
        return { statusCode: 202, body };
      },
    },
  });
  await cases.get("should return successfully")();
};

const answer = {
  context: { session: "s" },
  _tokens: [{ network: "n", type: "access", value: "jwt" }],
  _revoke: [{ network: "n", type: "challenge" }],
};

// The normalize suite throws while it loads when its cases can't run.
const normalize = (config, normalize) =>
  load("blossm/src/command/deploy/src/base_test/unit/normalize.js", {
    chai,
    sinonChai: () => {},
    config,
    normalize,
    describe: (_name, fn) => fn(),
    it: () => {},
  });

describe("Generated command step assertions", () => {
  it("checks tokens and revoke with no response stated", async () => {
    await run({ tokens: [{ type: "access", value: null }] }, answer);
    await run({ revoke: [{ type: "challenge" }] }, answer);
    await assert.rejects(
      run({ tokens: [{ type: "refresh" }] }, answer),
      chai.AssertionError,
    );
    await assert.rejects(
      run({ revoke: [{ type: "session" }] }, answer),
      chai.AssertionError,
    );
  });

  it("fails a step that states tokens or revoke the answer lacks", async () => {
    await assert.rejects(run({ tokens: [] }, { context: {} }), /_tokens/);
    await assert.rejects(run({ revoke: [] }, { context: {} }), /_revoke/);
    await assert.rejects(run({ revoke: [] }, undefined), /_revoke/);
  });

  it("checks each of the three when all are stated", async () => {
    const step = {
      response: { context: { session: "s" } },
      tokens: [{ type: "access" }],
      revoke: [{ type: "challenge" }],
    };
    await run(step, answer);
    for (const wrong of [
      { response: { context: { session: "other" } } },
      { tokens: [{ type: "other" }] },
      { revoke: [{ type: "other" }] },
    ])
      await assert.rejects(
        run({ ...step, ...wrong }, answer),
        chai.AssertionError,
      );
  });

  it("checks nothing of the body when a step states none of them", async () => {
    await run({}, undefined);
  });

  it("sends a step's idempotency as the request's, and none when not stated", async () => {
    const sent = [];
    await run({ idempotency: "once" }, undefined, sent);
    await run({}, undefined, sent);
    assert.deepEqual(
      sent.map(({ headers }) => headers),
      [
        { issued: "now", accepted: "now", id: "id", idempotency: "once" },
        { issued: "now", accepted: "now", id: "id" },
      ],
    );
  });
});

describe("Generated command normalize cases", () => {
  const cases = [{ payload: { a: "A" }, normalized: { a: "a" } }];

  it("fails before any test when cases are declared with no normalize.js", async () => {
    await assert.rejects(
      normalize({ testing: { normalize: cases } }, undefined),
      {
        message:
          "testing.normalize is declared but this command has no normalize.js",
      },
    );
  });

  it("runs every declared case", async () => {
    const seen = [];
    let test;
    await load("blossm/src/command/deploy/src/base_test/unit/normalize.js", {
      chai,
      sinonChai: () => {},
      config: {
        testing: {
          normalize: [
            ...cases,
            { payload: { a: "B" }, normalized: { a: "b" } },
          ],
        },
      },
      normalize: ({ a }) => (seen.push(a), { a: a.toLowerCase() }),
      describe: (_name, fn) => fn(),
      it: (_name, fn) => (test = fn),
    });
    await test();
    assert.deepEqual(seen, ["A", "B"]);
  });

  it("asks nothing of a command that declares no cases", async () => {
    await normalize({ testing: {} }, undefined);
  });
});
