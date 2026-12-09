import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import yaml from "yaml";

import checkTesting, {
  kinds,
  procedureNames,
} from "../src/testing_contract.js";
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

  it("takes a command step's idempotency value", () => {
    checkTesting({
      procedure: "command",
      testing: { steps: [{ code: 202, idempotency: "once" }] },
    });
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
      {
        procedure: "event-store",
        testing: { handlers: [{ action: "a", examples: [{}] }] },
      },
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
    // A handler is not given the action that was played, so an example that
    // names one would test something else.
    for (const member of ["action", "actions"])
      refuses(
        {
          procedure: "projection",
          testing: {
            handlers: [
              {
                event: { domain: "d", service: "s" },
                examples: [{ [member]: ["a"] }],
              },
            ],
          },
        },
        new RegExp(
          `^testing\\.handlers\\[0\\]\\.examples\\[0\\]\\.${member} is not a known member of a projection's tests`,
        ),
      );
  });

  it("refuses a list of cases that holds none, written empty or blank", () => {
    const step = { code: 202 };
    const event = { domain: "d", service: "s" };
    const handler = (examples) => ({
      procedure: "projection",
      testing: { handlers: [{ event, examples }] },
    });
    for (const none of [[], null])
      for (const [testing, at, procedure = "command"] of [
        [{ steps: none }, "steps"],
        [{ normalize: none }, "normalize"],
        [{ validate: { ok: none } }, "validate.ok"],
        [{ validate: { bad: none } }, "validate.bad"],
        [
          {
            steps: [step],
            dependencies: [{ procedure: "http", host: "h", mocks: none }],
          },
          "dependencies[0].mocks",
        ],
        [
          {
            steps: [step],
            dependencies: [
              {
                procedure: "http",
                host: "h",
                mocks: [{ method: "get", calls: none }],
              },
            ],
          },
          "dependencies[0].mocks[0].calls",
        ],
        [{ steps: none }, "steps", "fact"],
        [{ steps: none }, "steps", "view-composite"],
        [{ steps: none }, "steps", "projection"],
        [{ handlers: none }, "handlers", "projection"],
        [handler(none).testing, "handlers[0].examples", "projection"],
        [
          handler([{ readFact: { calls: none } }]).testing,
          "handlers[0].examples[0].readFact.calls",
          "projection",
        ],
        [
          { examples: [example, example], handlers: none },
          "handlers",
          "event-store",
        ],
        [
          {
            examples: [example, example],
            handlers: [{ action: "a", examples: none }],
          },
          "handlers[0].examples",
          "event-store",
        ],
        [{ examples: [{}, {}], sorts: none }, "sorts", "view-store"],
        [{ examples: none }, "examples", "view-store"],
      ])
        refuses(
          { procedure, testing },
          new RegExp(
            `^testing\\.${at.replace(/[.[\]]/g, "\\$&")} (must hold at least|is missing)`,
          ),
        );
    // Empty says something of these: no dependency, nothing written first,
    // and a view that must then be empty.
    checkTesting({
      procedure: "command",
      testing: { dependencies: [], steps: [{ ...step, pre: [], tokens: [] }] },
    });
    checkTesting({
      procedure: "projection",
      testing: { steps: [{ event, pre: null, result: { values: [] } }] },
    });
    for (const validate of [{ context: {} }, { bad: [{ a: 1 }] }, null])
      refuses(
        { procedure: "command", testing: { steps: [step], validate } },
        "testing.validate.ok is missing.",
      );
    checkTesting({
      procedure: "command",
      testing: { steps: [step], validate: { ok: [{}], bad: [{}] } },
    });
  });

  it("refuses two dependencies of which the build keeps one", () => {
    const command = (...dependencies) => ({
      procedure: "command",
      testing: { steps: [{ code: 202 }], dependencies },
    });
    const get = { method: "get", path: "/a", code: 200 };
    const http = (host, ...mocks) => ({ procedure: "http", host, mocks });
    const gateway = (mocks, service = "s") => ({
      procedure: "command-gateway",
      domain: "d",
      service,
      mocks,
    });
    const store = { procedure: "event-store", domain: "d", service: "s" };
    const kept = (later, earlier) =>
      `testing.dependencies[${later}] is not read: it would be the same local service as testing.dependencies[${earlier}], and the build would keep only one of them.`;
    for (const [dependencies, message] of [
      [[http("h", get), http("other", get), http("h", get)], kept(2, 0)],
      [[gateway([{ command: "c" }]), gateway([{ command: "e" }])], kept(1, 0)],
      [
        [
          { ...store, mocks: [get] },
          { ...store, mocks: [get] },
        ],
        kept(1, 0),
      ],
      [[store, store], kept(1, 0)],
      // The network a procedure comes from is no part of its local service.
      [[store, { ...store, network: "n" }], kept(1, 0)],
      [
        [
          { procedure: "view-store", name: "n", context: "c" },
          { procedure: "view-store", name: "n", context: "c", network: "n" },
        ],
        kept(1, 0),
      ],
      // Nor is where a hyphen falls: both are the service `a-b-c`.
      [
        [
          { procedure: "event-store", domain: "a-b", service: "c" },
          { procedure: "event-store", domain: "a", service: "b-c" },
        ],
        kept(1, 0),
      ],
      [
        [
          { procedure: "command", name: "a", domain: "b", service: "c" },
          { procedure: "event-store", domain: "a-b", service: "c" },
        ],
        kept(1, 0),
      ],
    ])
      refuses(command(...dependencies), message);
    // Each of these is a service of its own.
    checkTesting(
      command(
        http("h", get),
        http("other", get),
        gateway([{ command: "c" }, { command: "e" }]),
        gateway([{ command: "c" }], "other"),
        store,
        { ...store, service: "other" },
        { ...store, domain: "other", mocks: [get] },
        { procedure: "command", name: "n", domain: "d", service: "s" },
        {
          procedure: "fact",
          name: "n",
          domain: "d",
          service: "s",
          mocks: [get],
        },
        { procedure: "view-store", name: "n", context: "c" },
        { procedure: "view-composite", name: "n", context: "c" },
      ),
    );
  });

  it("refuses a mock that an earlier one of its method would answer for", () => {
    const http = (...mocks) => ({
      procedure: "command",
      testing: {
        steps: [{ code: 202 }],
        dependencies: [{ procedure: "http", host: "h", mocks }],
      },
    });
    const get = (path) => ({ method: "get", path, code: 200 });
    const shadowed = (later, earlier) =>
      new RegExp(
        `^testing\\.dependencies\\[0\\]\\.mocks\\[${later}\\] is not read: testing\\.dependencies\\[0\\]\\.mocks\\[${earlier}\\] has the same method .* give one mock \`calls\`\\.$`,
      );
    for (const [mocks, later, earlier = 0] of [
      [[get("/a"), get("/a")], 1],
      [[get("/a"), { ...get("/a"), method: "GET" }], 1],
      [[get("/a"), get("/A")], 1],
      [[get("/a"), get("/a/")], 1],
      // A path also answers what is under it, stated before or after.
      [[get("/a"), get("/a/b")], 1],
      [[get("/a/b"), get("/A")], 1],
      [[get("/x"), get("/a/b/c"), get("/a")], 2, 1],
      // No path is every path's start.
      [[{ method: "get" }, get("")], 1],
      [[get(""), get("/a")], 1],
      // `*` answers everything, so nothing of its method comes after it.
      [[get("*"), get("/a")], 1],
      [[get("*"), get("*")], 1],
      [[get("/a"), get("*"), get("/b")], 2, 1],
    ])
      refuses(http(...mocks), shadowed(later, earlier));
    refuses(
      http(get("*"), get("/a")),
      /`\*` holds every path, so it goes last/,
    );
    // Apart: another method, another path, a name that only starts alike,
    // and `*` after the rest.
    checkTesting(
      http(
        get("/a"),
        { ...get("/a"), method: "post" },
        get("/ab"),
        get("/b/c"),
        get("*"),
      ),
    );
    checkTesting(http(get("*")));
    // A gateway's routes are held apart the same way.
    for (const [procedure, route, rest] of [
      ["command-gateway", "command", { domain: "d", service: "s" }],
      ["view-gateway", "view", { context: "c" }],
      ["fact-gateway", "fact", {}],
    ])
      refuses(
        {
          procedure: "command",
          testing: {
            steps: [{ code: 202 }],
            dependencies: [
              {
                procedure,
                ...rest,
                mocks: [{ [route]: "r" }, { [route]: "R", code: 500 }],
              },
            ],
          },
        },
        shadowed(1, 0),
      );
  });

  it("takes a mock's path only as written, not as a pattern", () => {
    const mocking = (path) => ({
      procedure: "command",
      testing: {
        steps: [{ code: 202 }],
        dependencies: [
          { procedure: "http", host: "h", mocks: [{ method: "get", path }] },
          {
            procedure: "command",
            name: "n",
            domain: "d",
            service: "s",
            mocks: [{ method: "get", path }],
          },
        ],
      },
    });
    for (const path of [
      "api",
      "a/b",
      "/*",
      "/a/*",
      "**",
      "/a/:id",
      "/a?",
      "/a+",
      "/(a)",
      " /a",
      7,
    ])
      refuses(
        mocking(path),
        "testing.dependencies[0].mocks[0].path must be `*`, or start with `/` and hold none of `: * ? + ( )`.",
      );
    for (const path of [
      undefined,
      null,
      "",
      "*",
      "/",
      "/a",
      "/a/b-c_d.e/",
      "/A/1",
    ])
      checkTesting(mocking(path));
  });

  it("refuses a dependency procedure no build can run or stand in for", () => {
    const stating = (dependency) => ({
      procedure: "command",
      testing: { steps: [{ code: 202 }], dependencies: [dependency] },
    });
    const get = { method: "get" };
    for (const procedure of [
      "event-stroe",
      "projection",
      "job",
      "standIn",
      "real",
      "",
      7,
    ])
      for (const mocks of [undefined, [get]])
        refuses(
          stating({
            procedure,
            name: "n",
            domain: "d",
            service: "s",
            ...(mocks && { mocks }),
          }),
          new RegExp(
            `^testing\\.dependencies\\[0\\]\\.procedure is not one a build can run or stand in for: ${JSON.stringify(procedure)}\\. It is one of `,
          ),
        );
    refuses(
      stating({ procedure: null, domain: "d", service: "s" }),
      "testing.dependencies[0].procedure is missing.",
    );
    // The names are the generator's own: each branch of the two files that
    // act on a dependency's procedure, and nothing else.
    const branches = (file) =>
      [
        ...readFileSync(
          join(cliDir, "utils/merge_cli_template/src", file),
          "utf8",
        ).matchAll(/case "([^"]+)":/g),
      ].map(([, name]) => name);
    assert.deepEqual(
      [
        ...new Set([
          ...branches("write_compose/procedure_services.js"),
          ...branches("stand_in.js"),
        ]),
      ].sort(),
      [...procedureNames].sort(),
    );
    for (const procedure of procedureNames)
      try {
        checkTesting(stating({ procedure }));
      } catch ({ message }) {
        assert.doesNotMatch(message, /is not one a build can run/);
      }
  });

  it("refuses a view store's empty that the suite would pass by", () => {
    const store = (empty) => ({
      procedure: "view-store",
      testing: { examples: [{}, {}], empty },
    });
    for (const empty of [null, false, 0, "", []])
      refuses(store(empty), "testing.empty must be a map.");
    checkTesting(store({}));
    checkTesting(store({ body: { anything: [1] } }));
  });

  it("holds each kind of dependency to what the build reads of it", () => {
    const command = (...dependencies) => ({
      procedure: "command",
      testing: { steps: [{ code: 202 }], dependencies },
    });
    const mock = {
      code: 200,
      response: {},
      calls: [{ code: 200, response: {} }],
    };
    // What each is read for.
    checkTesting(
      command(
        {
          procedure: "http",
          host: "h",
          port: 80,
          mocks: [{ method: "get", path: "/", ...mock }],
        },
        {
          procedure: "command-gateway",
          domain: "d",
          service: "s",
          mocks: [{ command: "c", ...mock }],
        },
        {
          procedure: "view-gateway",
          context: "c",
          mocks: [{ view: "v", ...mock }],
        },
        {
          procedure: "fact-gateway",
          domain: "d",
          service: "s",
          network: "n",
          mocks: [{ fact: "f", ...mock }],
        },
        {
          procedure: "command",
          name: "n",
          domain: "d",
          service: "s",
          mocks: [{ method: "post", path: "", ...mock }],
        },
        { procedure: "view-store", name: "n", context: "c", network: "n" },
      ),
    );
    // What each would drop.
    for (const [dependency, at, of] of [
      [
        {
          procedure: "command-gateway",
          domain: "d",
          service: "s",
          mocks: [{ command: "c", path: "/x" }],
        },
        "mocks[0].path",
        "command-gateway",
      ],
      [
        {
          procedure: "command-gateway",
          domain: "d",
          service: "s",
          mocks: [{ command: "c", method: "get" }],
        },
        "mocks[0].method",
        "command-gateway",
      ],
      [
        {
          procedure: "command-gateway",
          domain: "d",
          service: "s",
          network: "n",
          mocks: [{ command: "c" }],
        },
        "network",
        "command-gateway",
      ],
      [
        {
          procedure: "command-gateway",
          domain: "d",
          service: "s",
          host: "h",
          mocks: [{ command: "c" }],
        },
        "host",
        "command-gateway",
      ],
      [
        {
          procedure: "view-gateway",
          context: "c",
          mocks: [{ view: "v", fact: "f" }],
        },
        "mocks[0].fact",
        "view-gateway",
      ],
      [
        {
          procedure: "view-gateway",
          context: "c",
          domain: "d",
          mocks: [{ view: "v" }],
        },
        "domain",
        "view-gateway",
      ],
      [
        { procedure: "fact-gateway", mocks: [{ fact: "f", command: "c" }] },
        "mocks[0].command",
        "fact-gateway",
      ],
      [
        { procedure: "fact-gateway", context: "c", mocks: [{ fact: "f" }] },
        "context",
        "fact-gateway",
      ],
      [
        {
          procedure: "http",
          host: "h",
          domain: "d",
          mocks: [{ method: "get" }],
        },
        "domain",
        "http",
      ],
      [
        {
          procedure: "http",
          host: "h",
          mocks: [{ method: "get", command: "c" }],
        },
        "mocks[0].command",
        "http",
      ],
      [
        {
          procedure: "command",
          name: "n",
          network: "n",
          mocks: [{ method: "get" }],
        },
        "network",
        "command dependency with mocks",
      ],
      [
        {
          procedure: "command",
          name: "n",
          host: "h",
          mocks: [{ method: "get" }],
        },
        "host",
        "command dependency with mocks",
      ],
      [
        {
          procedure: "command",
          name: "n",
          mocks: [{ method: "get", view: "v" }],
        },
        "mocks[0].view",
        "command dependency with mocks",
      ],
      [
        { procedure: "event-store", domain: "d", service: "s", host: "h" },
        "host",
        "event-store",
      ],
      [
        { procedure: "event-store", domain: "d", port: 1 },
        "port",
        "event-store",
      ],
    ])
      refuses(
        command(dependency),
        new RegExp(
          `^testing\\.dependencies\\[0\\]\\.${at.replace(/[.[\]]/g, "\\$&")} is not a known member of a ${of}`,
        ),
      );
    // What each can't be found or answered without.
    for (const [dependency, missing] of [
      [{ domain: "d" }, "procedure"],
      [{ mocks: [{ method: "get" }] }, "procedure"],
      [{ name: "n", domain: "d", mocks: [{ method: "get" }] }, "procedure"],
      [{ procedure: "http", mocks: [{ method: "get" }] }, "host"],
      [{ procedure: "http", host: "h" }, "mocks"],
      [
        { procedure: "http", host: "h", mocks: [{ path: "/" }] },
        "mocks[0].method",
      ],
      [
        {
          procedure: "command-gateway",
          domain: "d",
          service: "s",
          mocks: [{ code: 200 }],
        },
        "mocks[0].command",
      ],
      [
        {
          procedure: "command-gateway",
          service: "s",
          mocks: [{ command: "c" }],
        },
        "domain",
      ],
      [{ procedure: "view-gateway", mocks: [{ view: "v" }] }, "context"],
      [
        { procedure: "view-gateway", context: "c", mocks: [{}] },
        "mocks[0].view",
      ],
      [{ procedure: "fact-gateway", mocks: [{}] }, "mocks[0].fact"],
    ])
      refuses(
        command(dependency),
        `testing.dependencies[0].${missing} is missing.`,
      );
  });

  it("refuses a member that another member's value leaves unread", () => {
    const event = { domain: "d", service: "s" };
    const projection = (step, context) => ({
      procedure: "projection",
      ...(context && { context }),
      testing: { steps: [{ result: { value: {} }, ...step }] },
    });
    for (const member of ["payload", "groupsAdded", "context"])
      refuses(
        projection({ event, [member]: {} }, "c"),
        `testing.steps[0].${member} is not read: the step's event names no action, so no event is written.`,
      );
    const acting = { ...event, action: "a" };
    checkTesting(
      projection(
        { event: acting, payload: {}, groupsAdded: [], context: {} },
        "c",
      ),
    );
    refuses(
      projection({ event: acting, context: {} }),
      "testing.steps[0].context is not read: this projection's view has no context.",
    );
    refuses(
      projection({ event: acting, result: { value: {}, context: {} } }),
      "testing.steps[0].result.context is not read: this projection's view has no context.",
    );
    // A gateway's context goes into a token, which an open route never takes.
    for (const [routes, key] of [
      ["commands", "command-gateway"],
      ["facts", "fact-gateway"],
      ["views", "view-gateway"],
    ]) {
      refuses(
        {
          procedure: key,
          [routes]: [{ name: "r", protection: "none" }],
          testing: { context: {} },
        },
        "testing.context is not read: no route of this gateway is called with a token.",
      );
      for (const route of [
        { name: "r" },
        { name: "r", protection: { c: ["x"] } },
      ])
        checkTesting({
          procedure: key,
          [routes]: [{ name: "open", protection: "none" }, route],
          testing: { context: {} },
        });
    }
    // Only false leaves a command's store out; anything else would be taken
    // for a store that is there.
    refuses(
      {
        procedure: "command",
        testing: { steps: [{ code: 202 }], store: "no" },
      },
      "testing.store must be true or false.",
    );
  });

  it("takes a command step that states an event the command runs on", () => {
    const event = { action: "answer", domain: "challenge", service: "core" };
    const command = (step, events = [{ ...event, actions: ["answer"] }]) => ({
      procedure: "command",
      events: events?.map(({ domain, service, actions }) => ({
        domain,
        service,
        actions,
      })),
      testing: { steps: [{ code: 204, ...step }] },
    });
    checkTesting(
      command({
        pre: [],
        event,
        root: "r",
        payload: { a: 1 },
        context: {},
        claims: {},
      }),
    );
    for (const member of ["action", "domain", "service"])
      refuses(
        command({ event: { ...event, [member]: undefined } }),
        `testing.steps[0].event.${member} is missing.`,
      );
    refuses(
      command({ event: { ...event, id: "answer.challenge.core" } }),
      /^testing\.steps\[0\]\.event\.id is not a known member/,
    );
    // An event the command does not run on has no route to be pushed to.
    for (const events of [
      null,
      [{ ...event, actions: ["issue"] }],
      [{ ...event, domain: "scene", actions: ["answer"] }],
    ])
      refuses(
        command({ event }, events),
        "testing.steps[0].event is not run: the command's events do not hold it, so there is no route to push it to.",
      );
    // What only a request carries or answers.
    for (const member of [
      "options",
      "idempotency",
      "callerHmac",
      "response",
      "tokens",
      "revoke",
    ])
      refuses(
        command({ event, [member]: {} }),
        `testing.steps[0].${member} is not read: the step states an event, and a command run for an event answers only a code.`,
      );
    // The later output assertion is not this member.
    refuses(
      command({ event, events: [] }),
      /^testing\.steps\[0\]\.events is not a known member/,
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
              callerHmac: "1",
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
      {
        procedure: "view-gateway",
        views: [{ name: "v" }],
        testing: { context: {} },
      },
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
      for (const variant of shape.shapes ?? []) names(variant, out);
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
