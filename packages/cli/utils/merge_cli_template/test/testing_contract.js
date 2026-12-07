import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import yaml from "yaml";

import checkTesting, { kinds } from "../src/testing_contract.js";
import { cliDir } from "../../../blossm/test/load.js";

const example = { action: "start", payload: { device: "a" } };
const refuses = (config, message) =>
  assert.throws(() => checkTesting(config), { message });

describe("What a testing block may hold", () => {
  it("refuses a member nothing runs, naming where it is", () => {
    refuses(
      { procedure: "command", testing: { banana: true } },
      /^testing\.banana is not a known member of a command's tests/,
    );
    refuses(
      {
        procedure: "command",
        testing: { steps: [{ code: 200 }, { code: 200, banana: 1 }] },
      },
      /^testing\.steps\[1\]\.banana is not a known member/,
    );
    refuses(
      {
        procedure: "command",
        testing: { steps: [{ code: 200, pre: [{ action: "a", when: 1 }] }] },
      },
      /^testing\.steps\[0\]\.pre\[0\]\.when is not a known member/,
    );
    refuses(
      {
        procedure: "fact",
        testing: { dependencies: [{ mocks: [{ calls: [{ wait: 1 }] }] }] },
      },
      /^testing\.dependencies\[0\]\.mocks\[0\]\.calls\[0\]\.wait /,
    );
  });

  it("refuses a member another kind of procedure runs", () => {
    refuses(
      { procedure: "fact", testing: { normalize: [] } },
      "testing.normalize is not run for a fact.",
    );
    refuses(
      { procedure: "command-gateway", testing: { steps: [] } },
      "testing.steps is not run for a command-gateway.",
    );
    refuses(
      { procedure: "view-store", testing: { dependencies: [] } },
      "testing.dependencies is not run for a view-store.",
    );
    refuses(
      {
        procedure: "event-store",
        testing: { examples: [example, example], validate: {} },
      },
      "testing.validate is not run for a event-store.",
    );
  });

  it("refuses what later work will run until something runs it", () => {
    for (const member of ["events", "repeat", "concurrent"])
      refuses(
        {
          procedure: "command",
          testing: { steps: [{ code: 202, [member]: [] }] },
        },
        new RegExp(`^testing\\.steps\\[0\\]\\.${member} is not a known member`),
      );
    refuses(
      { procedure: "command-gateway", testing: { routes: {} } },
      /^testing\.routes is not a known member/,
    );
    refuses(
      {
        procedure: "event-store",
        testing: { examples: [example, example], repeat: {} },
      },
      /^testing\.repeat is not a known member/,
    );
  });

  it("says what to write for a name the build does not read", () => {
    refuses(
      {
        procedure: "command",
        testing: { steps: [{ code: 202, revokeKeys: [] }] },
      },
      "testing.steps[0].revokeKeys is not read: the command answers with `revoke`; write `revoke`.",
    );
    for (const member of ["topics", "payloads"])
      refuses(
        { procedure: "command-gateway", testing: { [member]: [] } },
        `testing.${member} is not read: the build writes it.`,
      );
  });

  it("refuses a wrong shape and a missing required member", () => {
    refuses(
      { procedure: "command", testing: { steps: { code: 200 } } },
      "testing.steps must be a list.",
    );
    refuses(
      { procedure: "command", testing: { steps: ["one"] } },
      "testing.steps[0] must be a map.",
    );
    refuses(
      { procedure: "command", testing: { steps: [{ payload: {} }] } },
      "testing.steps[0].code is missing.",
    );
    refuses(
      { procedure: "event-store", testing: { examples: [example] } },
      "testing.examples must hold at least 2 entries.",
    );
    refuses(
      { procedure: "event-store", testing: { handlers: [] } },
      "testing.examples is missing.",
    );
    refuses(
      { procedure: "event-store" },
      "testing.examples is missing for this event-store.",
    );
  });

  it("refuses two members of which a suite reads only one", () => {
    const step = (result) => ({
      procedure: "projection",
      testing: { steps: [{ event: {}, result }] },
    });
    refuses(
      step({ value: {}, values: [] }),
      "testing.steps[0].result must hold one of value and values.",
    );
    refuses(
      step({ query: {} }),
      "testing.steps[0].result must hold one of value and values.",
    );
    refuses(
      { procedure: "projection", testing: { steps: [{ event: {} }] } },
      "testing.steps[0].result is missing.",
    );
    // A falsy or blank value is still the one that is written.
    for (const value of [false, 0, null]) checkTesting(step({ value }));
    refuses(
      {
        procedure: "projection",
        testing: {
          handlers: [{ examples: [{ action: "a", actions: ["a", "b"] }] }],
        },
      },
      "testing.handlers[0].examples[0] must hold no more than one of action and actions.",
    );
  });

  it("refuses a view store query where the suite reads by id", () => {
    const store = (...examples) => ({
      procedure: "view-store",
      testing: { examples },
    });
    const queried = { update: {}, get: {}, query: {} };
    for (const [examples, at] of [
      [[queried, {}], 0],
      [[{}, queried], 1],
    ])
      refuses(
        store(...examples),
        new RegExp(
          `^testing\\.examples\\[${at}\\]\\.query is not a known member`,
        ),
      );
    checkTesting(store({}, {}, queried));
  });

  it("takes every member each kind runs, with anything inside a payload", () => {
    const pre = [
      { action: "a", domain: "d", service: "s", root: "r", payload: { x: 1 } },
    ];
    const dependencies = [
      { procedure: "event-store", domain: "d", service: "s" },
      {
        procedure: "http",
        host: "example.com",
        mocks: [{ method: "get", path: "/", code: 200, response: { any: 1 } }],
      },
    ];
    for (const config of [
      {
        procedure: "command",
        testing: {
          dependencies,
          store: false,
          validate: { ok: [{ a: 1 }], bad: [{ a: {} }], context: { c: 1 } },
          normalize: [{ payload: { a: 1 }, normalized: { a: 1 } }],
          steps: [
            {
              pre,
              root: "r",
              options: {},
              context: {},
              ip: "1",
              payload: { anything: { goes: [1] } },
              claims: {},
              code: 202,
              response: { context: null },
              tokens: [{ type: "access", value: null }],
              revoke: [{ type: "challenge" }],
            },
          ],
        },
      },
      {
        procedure: "fact",
        testing: {
          dependencies,
          steps: [{ pre, root: "r", context: {}, query: {}, response: [] }],
        },
      },
      {
        procedure: "event-store",
        testing: {
          dependencies,
          examples: [example, { ...example, result: { device: "a" } }],
          handlers: [
            { action: "start", examples: [{ state: {}, payload: {} }] },
          ],
        },
      },
      {
        procedure: "projection",
        testing: {
          handlers: [
            {
              event: { domain: "d", service: "s" },
              examples: [
                {
                  state: {},
                  id: "i",
                  actions: ["a"],
                  readFact: { calls: [{ params: {}, returns: {} }] },
                  result: {},
                },
              ],
            },
          ],
          steps: [
            {
              pre,
              root: "r",
              event: { action: "a", domain: "d", service: "s" },
              payload: {},
              groupsAdded: [],
              result: { query: {}, values: [] },
            },
          ],
        },
      },
      {
        procedure: "view-store",
        testing: {
          examples: [
            { update: {}, get: {} },
            { update: {}, get: {} },
            { update: {}, get: {}, query: {} },
          ],
          empty: {},
          sorts: [{ index: 0, order: [0] }],
        },
      },
      { procedure: "view-gateway", testing: { context: {} } },
      { procedure: "fact-gateway" },
      { procedure: "job", testing: { dependencies } },
      // A kind this does not know is left to the rest of the build.
      { procedure: "something-else", testing: { banana: true } },
    ])
      checkTesting(config);
  });

  it("takes the testing block of every blossm.yaml this package ships", () => {
    const found = readdirSync(join(cliDir, "blossm/src"), {
      recursive: true,
    }).filter((file) => file.endsWith("blossm.yaml"));
    assert.ok(found.length > 5);
    for (const file of found)
      checkTesting(
        yaml.parse(readFileSync(join(cliDir, "blossm/src", file), "utf8")),
      );
  });

  // A supplement only: it catches a member whose name no consumer mentions at
  // all, and proves nothing about where or when one is read. The suites'
  // own tests in blossm/test run each member at its path.
  it("supplement: lists no member whose name its consumers never mention", () => {
    const names = (shape, out = new Set()) => {
      for (const [name, member] of Object.entries(shape.members ?? {})) {
        out.add(name);
        names(member.item ?? member, out);
      }
      return out;
    };
    for (const [kind, { consumers, shape }] of Object.entries(kinds)) {
      const source = consumers
        .map((file) => readFileSync(join(cliDir, file), "utf8"))
        .join("\n");
      for (const name of names(shape))
        assert.match(
          source,
          new RegExp(`\\b${name}\\b`),
          `${kind}: nothing reads ${name}`,
        );
    }
  });
});
