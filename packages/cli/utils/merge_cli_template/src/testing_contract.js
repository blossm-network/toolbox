// What a procedure's `testing` block may hold, by kind of procedure. This is
// the one home for it: a member is here only because the build of that kind
// reads it, and `consumers` names where. Anything else is refused before the
// build writes a file, so a case can't be written that runs nothing.
//
// A shape is `any` (not looked into), `list(shape)` or `map(members)`. A list
// can give its first entries a shape of their own (`first: [count, shape]`).
// A map can name members that are required, sets of which exactly one must be
// there (`oneOf`) and sets of which no more than one may be (`atMostOneOf`):
// a suite that reads one of two members would pass the other by.

export const any = { any: true };
export const list = (item, { min = 0, first = [0] } = {}) => ({
  item,
  min,
  first,
});
export const map = (
  members,
  { required = [], oneOf = [], atMostOneOf = [] } = {},
) => ({ members, required, oneOf, atMostOneOf });

// An event written to a store before a step runs.
const preEvent = map({
  action: any,
  domain: any,
  service: any,
  root: any,
  payload: any,
  groupsAdded: any,
});

// A procedure the build starts beside this one, or a stand-in for one.
const dependencies = list(
  map({
    procedure: any,
    name: any,
    domain: any,
    service: any,
    context: any,
    network: any,
    host: any,
    mocks: list(
      map({
        method: any,
        path: any,
        command: any,
        fact: any,
        view: any,
        code: any,
        response: any,
        calls: list(map({ code: any, response: any })),
      }),
    ),
  }),
);

const GENERATOR = [
  "utils/merge_cli_template/index.js",
  "utils/merge_cli_template/src/resolve_transient_info.js",
  "utils/merge_cli_template/src/direct_callees.js",
  "utils/merge_cli_template/template/http_dependency/index.js",
];
const base = (kind, ...files) =>
  files.map((file) => `blossm/src/${kind}/deploy/src/base_test/${file}`);

// A gateway's `topics` and `payloads` are written by the build, not by hand.
const gateway = (kind) => ({
  consumers: base(kind, "integration/index.js"),
  shape: map({ context: any }),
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
      store: any,
      validate: map({ ok: list(any), bad: list(any), context: any }),
      normalize: list(map({ payload: any, normalized: any })),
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
          map({
            action: any,
            examples: list(map({ state: any, payload: any, result: any })),
          }),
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
        map({
          event: map({ domain: any, service: any }),
          examples: list(
            map(
              {
                state: any,
                id: any,
                action: any,
                actions: any,
                replayFlag: any,
                readFact: map({
                  calls: list(map({ params: any, returns: any })),
                }),
                result: any,
              },
              { atMostOneOf: [["action", "actions"]] },
            ),
          ),
        }),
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
          { required: ["result"] },
        ),
      ),
    }),
  },
  "view-store": {
    consumers: base("view_store", "integration/index.js"),
    shape: map({
      // The first two are read by their id, so a query there would do nothing.
      examples: list(map({ update: any, get: any, query: any }), {
        first: [2, map({ update: any, get: any })],
      }),
      empty: any,
      sorts: list(map({ index: any, order: any })),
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

const check = (value, shape, at, kind) => {
  if (shape.any || value == null) return;
  if (shape.item) {
    if (!Array.isArray(value)) throw new Error(`${at} must be a list.`);
    if (value.length < shape.min)
      throw new Error(`${at} must hold at least ${shape.min} entries.`);
    const [count, first] = shape.first;
    value.forEach((entry, i) =>
      check(entry, i < count ? first : shape.item, `${at}[${i}]`, kind),
    );
    return;
  }
  if (typeof value != "object" || Array.isArray(value))
    throw new Error(`${at} must be a map.`);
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
            : `${path} is not a known member of a ${kind}'s tests, so nothing would run it.`,
      );
    check(value[key], shape.members[key], path, kind);
  }
  for (const key of shape.required)
    if (value[key] == null) throw new Error(`${at}.${key} is missing.`);
  // A member written with no value still counts as there.
  for (const [sets, allowed] of [
    [shape.oneOf, (found) => found == 1],
    [shape.atMostOneOf, (found) => found <= 1],
  ])
    for (const set of sets)
      if (!allowed(set.filter((key) => key in value).length))
        throw new Error(
          `${at} must hold ${sets == shape.oneOf ? "one" : "no more than one"} of ${set.join(" and ")}.`,
        );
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
};
