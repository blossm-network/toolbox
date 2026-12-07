// What a procedure's `testing` block may hold, by kind of procedure. This is
// the one home for it: a member is here only because the build of that kind
// reads it, and `consumers` names where. Anything else is refused before the
// build writes a file, so a case can't be written that runs nothing.
//
// A shape is `any` (not looked into), `flag` (true or false), `record` (a
// map whose members are not looked into), `list(shape)`,
// `map(members)` or `choose(pick, shapes)`, which takes the shape `pick`
// gives for the value at hand.
//
// A list of cases states how many it must hold (`min`): written empty or
// blank it would run nothing. A list can give its first entries a shape of
// their own (`first: [count, shape]`).
//
// A map can name members that are required, and sets of which exactly one
// (`oneOf`) or no more than one (`atMostOneOf`) must be there: a suite that reads one of two members would
// pass the other by.

import standIn from "./stand_in.js";
import { identity } from "./real_over_stand_in.js";

export const any = { any: true };
export const flag = { flag: true };
export const record = { record: true };
export const list = (item, { min = 0, first = [0] } = {}) => ({
  item,
  min,
  first,
});
export const map = (
  members,
  { required = [], oneOf = [], atMostOneOf = [] } = {},
) => ({ members, required, oneOf, atMostOneOf });
export const choose = (pick, shapes) => ({ pick, shapes });

// An event written to a store before a step runs.
const preEvent = map({
  action: any,
  domain: any,
  service: any,
  root: any,
  payload: any,
  groupsAdded: any,
});

// What a stand-in answers: with `code` and `response`, or call by call.
const answer = {
  code: any,
  response: any,
  calls: list(map({ code: any, response: any }), { min: 1 }),
};
const mocks = (route) =>
  list(
    map({ ...route, ...answer }, { required: Object.keys(route).slice(0, 1) }),
    {
      min: 1,
    },
  );
const httpMocks = mocks({ method: any, path: any });

// A procedure the build starts beside this one, or a stand-in for one. What
// the build reads of a dependency depends on its `procedure`, so each has a
// shape of its own: a member another one reads would be dropped.
const dependency = {
  // Any host, answered by the stated mocks.
  http: map(
    { procedure: any, host: any, port: any, mocks: httpMocks },
    { required: ["host", "mocks"] },
  ),
  // A gateway of the core network. Its host is made from what names it, and
  // each mock's path from the route it stands in for.
  "command-gateway": map(
    {
      procedure: any,
      domain: any,
      service: any,
      mocks: mocks({ command: any }),
    },
    { required: ["domain", "service", "mocks"] },
  ),
  "view-gateway": map(
    { procedure: any, context: any, mocks: mocks({ view: any }) },
    { required: ["context", "mocks"] },
  ),
  "fact-gateway": map(
    {
      procedure: any,
      domain: any,
      service: any,
      network: any,
      mocks: mocks({ fact: any }),
    },
    { required: ["mocks"] },
  ),
  // A stand-in for a procedure of this network, at the host the procedure
  // would have. Its network is not part of that host.
  standIn: map(
    {
      procedure: any,
      name: any,
      domain: any,
      service: any,
      context: any,
      mocks: httpMocks,
    },
    { required: ["procedure"] },
  ),
  // The procedure itself, found by all that names it.
  real: map(
    {
      procedure: any,
      name: any,
      domain: any,
      service: any,
      context: any,
      network: any,
    },
    { required: ["procedure"] },
  ),
};
const dependencies = list(
  choose(
    (value) =>
      ["http", "command-gateway", "view-gateway", "fact-gateway"].includes(
        value.procedure,
      )
        ? dependency[value.procedure]
        : dependency["mocks" in value ? "standIn" : "real"],
    Object.values(dependency),
  ),
);

// Each dependency has a host or an identity of its own, and each of its
// mocks a route of its own. Of two that share one, the build would keep one
// and say nothing: the later service replaces the earlier, a stand-in gives
// way to the procedure it stands in for, and the first mock of a route
// answers every call to it. `./stand_in.js` gives the host and routes.
const distinct = (dependencies) => {
  const seen = new Map();
  const claim = (key, at, clash) => {
    if (seen.has(key)) throw new Error(clash(seen.get(key)));
    seen.set(key, at);
  };
  dependencies.forEach((stated, i) => {
    const at = `testing.dependencies[${i}]`;
    const { host, mocks } = standIn(stated, {
      localNetwork: "local",
      localCoreNetwork: "core",
    });
    if (!mocks) {
      seen.set(`real ${identity(stated)}`, at);
      claim(
        `procedure ${identity(stated)}|${stated.network ?? ""}`,
        at,
        (other) => `${at} is the same procedure as ${other}.`,
      );
    } else {
      claim(
        `host ${host}`,
        at,
        (other) =>
          `${at} is not read: it stands in at the same host as ${other}, and the build would keep only one of them.`,
      );
      mocks.forEach((mock, j) =>
        claim(
          `route ${host} ${mock.method.toLowerCase()} ${mock.path ?? ""}`,
          `${at}.mocks[${j}]`,
          (other) =>
            `${at}.mocks[${j}] is not read: ${other} answers the same route first. For one answer after another, give one mock \`calls\`.`,
        ),
      );
    }
  });
  // Looked for last, so the procedure may be stated before or after.
  dependencies.forEach((stated, i) => {
    if (stated.procedure == "http" || !stated.mocks) return;
    const real = seen.get(`real ${identity(stated)}`);
    if (real)
      throw new Error(
        `testing.dependencies[${i}] is not read: ${real} runs the procedure it stands in for.`,
      );
  });
};

const GENERATOR = [
  "utils/merge_cli_template/index.js",
  "utils/merge_cli_template/src/stand_in.js",
  "utils/merge_cli_template/src/write_compose/procedure_services.js",
  "utils/merge_cli_template/src/resolve_transient_info.js",
  "utils/merge_cli_template/src/direct_callees.js",
  "utils/merge_cli_template/template/http_dependency/index.js",
];
const base = (kind, ...files) =>
  files.map((file) => `blossm/src/${kind}/deploy/src/base_test/${file}`);

// A gateway's `topics` and `payloads` are written by the build, not by hand.
const gateway = (kind) => ({
  consumers: [
    ...base(kind, "integration/index.js"),
    "utils/get_token/index.js",
  ],
  shape: map({ context: any }),
  // The context goes into the token a route is called with.
  also: (config) => {
    const routes = config.commands ?? config.facts ?? config.views ?? [];
    if (
      "context" in config.testing &&
      !routes.some(
        ({ protection = "strict" }) =>
          protection == "strict" || typeof protection == "object",
      )
    )
      throw new Error(
        "testing.context is not read: no route of this gateway is called with a token.",
      );
  },
});

export const kinds = {
  command: {
    consumers: [
      ...base(
        "command",
        "integration/index.js",
        "unit/normalize.js",
        "unit/validate.js",
      ),
      ...GENERATOR,
    ],
    shape: map({
      dependencies,
      // Only `false` changes anything: it leaves the command's store out.
      store: flag,
      validate: map(
        {
          // The first is also what a bad payload is made from.
          ok: list(any, { min: 1 }),
          bad: list(any, { min: 1 }),
          context: any,
        },
        { required: ["ok"] },
      ),
      normalize: list(map({ payload: any, normalized: any }), { min: 1 }),
      steps: list(
        map(
          {
            pre: list(preEvent),
            root: any,
            options: any,
            context: any,
            ip: any,
            payload: any,
            claims: any,
            code: any,
            response: any,
            tokens: any,
            revoke: any,
          },
          { required: ["code"] },
        ),
        { min: 1 },
      ),
    }),
  },
  fact: {
    consumers: [...base("fact", "integration/index.js"), ...GENERATOR],
    shape: map({
      dependencies,
      steps: list(
        map({
          pre: list(preEvent),
          root: any,
          context: any,
          query: any,
          claims: any,
          code: any,
          response: any,
        }),
        { min: 1 },
      ),
    }),
  },
  "event-store": {
    consumers: [
      ...base("event_store", "integration/index.js", "unit/handlers.js"),
      ...GENERATOR,
    ],
    shape: map(
      {
        dependencies,
        // Two, since the suite also writes the second over the first.
        examples: list(map({ action: any, payload: any, result: any }), {
          min: 2,
        }),
        handlers: list(
          map(
            {
              action: any,
              examples: list(map({ state: any, payload: any, result: any }), {
                min: 1,
              }),
            },
            { required: ["action", "examples"] },
          ),
          { min: 1 },
        ),
      },
      { required: ["examples"] },
    ),
  },
  projection: {
    consumers: [
      ...base("projection", "integration/index.js", "unit/handlers.js"),
      ...GENERATOR,
    ],
    shape: map({
      dependencies,
      handlers: list(
        map(
          {
            event: map({ domain: any, service: any }),
            examples: list(
              map(
                {
                  state: any,
                  id: any,
                  action: any,
                  // Each is run, so none would run nothing.
                  actions: list(any, { min: 1 }),
                  replayFlag: any,
                  readFact: map(
                    {
                      calls: list(map({ params: any, returns: any }), {
                        min: 1,
                      }),
                    },
                    { required: ["calls"] },
                  ),
                  result: any,
                },
                { atMostOneOf: [["action", "actions"]] },
              ),
              { min: 1 },
            ),
          },
          { required: ["event", "examples"] },
        ),
        { min: 1 },
      ),
      steps: list(
        map(
          {
            pre: list(preEvent),
            root: any,
            event: map({ action: any, domain: any, service: any }),
            payload: any,
            context: any,
            groupsAdded: any,
            result: map(
              { context: any, query: any, value: any, values: any },
              { oneOf: [["value", "values"]] },
            ),
          },
          { required: ["event", "result"] },
        ),
        { min: 1 },
      ),
    }),
    also: (config) =>
      config.testing.steps?.forEach((step, i) => {
        const at = `testing.steps[${i}]`;
        // The step's event is only written when it names an action.
        if (step.event.action == undefined)
          for (const member of ["payload", "groupsAdded", "context"])
            if (member in step)
              throw new Error(
                `${at}.${member} is not read: the step's event names no action, so no event is written.`,
              );
        // A context is only given to a view that has one.
        if (!config.context)
          for (const [member, holder] of [
            ["context", step],
            ["result.context", step.result],
          ])
            if ("context" in holder)
              throw new Error(
                `${at}.${member} is not read: this projection's view has no context.`,
              );
      }),
  },
  "view-store": {
    consumers: base("view_store", "integration/index.js"),
    shape: map({
      // The first two are read by their id, so a query there would do nothing.
      examples: list(map({ update: any, get: any, query: any }), {
        min: 2,
        first: [2, map({ update: any, get: any })],
      }),
      // What a store with nothing written reads as. The read is made when
      // this is there, so it has to be.
      empty: record,
      sorts: list(map({ index: any, order: any }), { min: 1 }),
    }),
  },
  "view-composite": {
    consumers: [
      ...base("view_composite", "integration/index.js"),
      ...GENERATOR,
    ],
    shape: map({
      dependencies,
      steps: list(
        map({
          pre: list(
            map({
              name: any,
              domain: any,
              service: any,
              context: any,
              root: any,
              view: any,
            }),
          ),
          root: any,
          context: any,
          query: any,
          code: any,
          response: any,
        }),
        { min: 1 },
      ),
    }),
  },
  "command-gateway": gateway("command_gateway"),
  "fact-gateway": gateway("fact_gateway"),
  "view-gateway": gateway("view_gateway"),
  // A job has no base suite. The build starts its dependencies for the
  // job's own tests.
  job: { consumers: GENERATOR, shape: map({ dependencies }) },
};

// What to write instead of a member that is refused.
const INSTEAD = {
  revokeKeys: "the command answers with `revoke`; write `revoke`",
  topics: "the build writes it",
  payloads: "the build writes it",
};

const sets = (shape) => [
  [shape.oneOf, "one", (found) => found == 1],
  [shape.atMostOneOf, "no more than one", (found) => found <= 1],
];

const check = (value, shape, at, kind, what = `a ${kind}'s tests`) => {
  if (shape.any) return;
  if (shape.flag) {
    if (typeof value != "boolean")
      throw new Error(`${at} must be true or false.`);
    return;
  }
  if (shape.record) {
    if (value === null || typeof value != "object" || Array.isArray(value))
      throw new Error(`${at} must be a map.`);
    return;
  }
  if (shape.item) {
    // Written blank, a list holds nothing.
    value ??= [];
    if (!Array.isArray(value)) throw new Error(`${at} must be a list.`);
    if (value.length < shape.min)
      throw new Error(
        `${at} must hold at least ${shape.min} ${shape.min == 1 ? "entry" : "entries"}.`,
      );
    const [count, first] = shape.first;
    value.forEach((entry, i) =>
      check(entry, i < count ? first : shape.item, `${at}[${i}]`, kind, what),
    );
    return;
  }
  // Written blank, a map holds nothing.
  value ??= {};
  if (typeof value != "object" || Array.isArray(value))
    throw new Error(`${at} must be a map.`);
  if (shape.pick) {
    shape = shape.pick(value);
    what = value.procedure
      ? `a ${value.procedure} dependency${shape == dependency.standIn ? " with mocks" : ""}`
      : "a dependency";
  }
  for (const key in value) {
    const path = `${at}.${key}`;
    if (!Object.hasOwn(shape.members, key))
      throw new Error(
        INSTEAD[key]
          ? `${path} is not read: ${INSTEAD[key]}.`
          : at == "testing" &&
              Object.values(kinds).some((k) =>
                Object.hasOwn(k.shape.members, key),
              )
            ? `${path} is not run for a ${kind}.`
            : `${path} is not a known member of ${what}, so nothing would run it.`,
      );
    check(value[key], shape.members[key], path, kind, what);
  }
  for (const key of shape.required)
    if (value[key] == null) throw new Error(`${at}.${key} is missing.`);
  // A member written with no value still counts as there.
  for (const [all, count, allowed] of sets(shape))
    for (const set of all)
      if (!allowed(set.filter((key) => key in value).length))
        throw new Error(`${at} must hold ${count} of ${set.join(" and ")}.`);
};

// Throws for the first member of `config.testing` that the build of this
// kind of procedure would not run.
export default (config) => {
  const kind = (config.procedure || "").trim();
  if (!kinds[kind]) return;
  if (config.testing == null) {
    if (kinds[kind].shape.required.length)
      throw new Error(
        `testing.${kinds[kind].shape.required[0]} is missing for this ${kind}.`,
      );
    return;
  }
  check(config.testing, kinds[kind].shape, "testing", kind);
  if (config.testing.dependencies) distinct(config.testing.dependencies);
  kinds[kind].also?.(config);
};
