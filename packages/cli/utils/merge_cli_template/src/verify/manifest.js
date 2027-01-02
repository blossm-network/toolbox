// Everything one blossm.yaml can be held to before anything is built: the
// keys its kind reads, the contracts the build already enforces one at a
// time, the payload rules a command declares, run against its own examples,
// the schema a store keeps, and what its test steps put on the wire.
//
// Every finding is given, not only the first. Each is `{ key, message }`,
// with `severity: "warning"` where a check could not be made here.
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { PAYLOAD_VALIDATORS, hasRuleOptions } from "@blossm/validator";
import {
  validateCallerHmac,
  validateClaims,
} from "@blossm/event-transaction-schema";
import {
  validateEventStoreSchema,
  validateViewStoreSchema,
} from "@blossm/format-mongodb-schema";
import { declaredKeys } from "@blossm/gcp-project-contract";

import checkTesting from "../testing_contract.js";
import checkCustomEnv from "../custom_env.js";
import checkRouteProtection from "../route_protection.js";
import { checkCommandEvents } from "../event_rules.js";
import { packageManifest } from "../package_manifest.js";
import {
  LOCKFILE,
  readRelease,
  releaseGap,
  releaseLockOf,
  unlocked,
} from "../build_release.js";
import {
  cloudRun,
  configTimeout,
  postgresConnection,
  reservedVariables,
  storeKey,
  storeKind,
} from "../deployment_config.js";

// What any procedure's build reads from the top of its blossm.yaml.
const EVERY = [
  "procedure",
  "runtimeServiceAccounts",
  "memory",
  "timeout",
  "region",
  "concurrency",
  "vpcEgress",
  "env",
  "devEnv",
  "dependencies",
  "devDependencies",
  "keys",
  "testing",
];
const GATEWAY = ["context", "allow", "dnsZone"];

// And what each kind reads beside that. This is the one home for it: a key
// is here only because the build or the entrypoint of that kind reads it.
// Anything else would be written and never read.
export const KINDS = {
  command: [
    "name",
    "domain",
    "service",
    "payload",
    "contexts",
    "root",
    "streaming",
    "events",
    "postgres",
  ],
  "event-store": [
    "domain",
    "service",
    "actions",
    "schema",
    "indexes",
    "isPublic",
    "schemaVersion",
    "snapshotEvery",
    "blockSchedule",
  ],
  fact: ["name", "domain", "service", "contexts"],
  job: ["name", "domain", "service"],
  projection: ["name", "context", "events", "replay", "muted"],
  "view-store": [
    "name",
    "context",
    "schema",
    "indexes",
    "sorts",
    "group",
    "one",
    "key",
    "updateKeys",
    "bootstrap",
  ],
  "view-composite": ["name", "context"],
  "command-gateway": [...GATEWAY, "domain", "service", "commands", "redirect"],
  "fact-gateway": [...GATEWAY, "domain", "service", "facts", "postgres"],
  "view-gateway": [...GATEWAY, "views", "redirect"],
};

// The kind's folder among the CLI's scripts.
const scriptDir = (cliSrc, kind) =>
  path.join(cliSrc, kind.replaceAll("-", "_"), "deploy");

// What to write instead of a key that is not read.
const INSTEAD = {
  store: "only `testing.store: false` leaves a command's store out",
  validate:
    "a command's own validator is its validate.js, and its examples are `testing.validate`",
  rules: "the build writes it from `events`",
  spec: "the build writes it",
};

const isMap = (value) =>
  value !== null && typeof value == "object" && !Array.isArray(value);

// A payload rule is a validator's name, a one-item list of what each
// element is, either of those with options, or a map of an object's fields:
// as the command's validate.js reads one.
const ruleErrors = (rule, at, errors) => {
  if (typeof rule == "string") {
    if (!PAYLOAD_VALIDATORS.has(rule))
      errors.push(
        `${at} names an unsupported validator: ${JSON.stringify(rule)}.`,
      );
  } else if (Array.isArray(rule)) {
    if (rule.length != 1) errors.push(`${at} must name one item type.`);
    else ruleErrors(rule[0], `${at}[0]`, errors);
  } else if (!isMap(rule))
    errors.push(
      `${at} must be a validator's name, a one-item list of one, or a map of fields.`,
    );
  else if (hasRuleOptions(rule)) {
    if (Array.isArray(rule.type)) ruleErrors(rule.type, `${at}.type`, errors);
    if (rule.properties !== undefined && !isMap(rule.properties))
      errors.push(`${at}.properties must be a map of fields.`);
    else
      for (const [key, child] of Object.entries(rule.properties ?? {}))
        ruleErrors(child, `${at}.properties.${key}`, errors);
  } else {
    const before = errors.length;
    for (const [key, child] of Object.entries(rule))
      ruleErrors(child, `${at}.${key}`, errors);
    // `{ type: array, of: string }` is not a rule with options, so it is
    // read as a map of two fields, `type` and `of`.
    if (errors.length > before && "type" in rule)
      errors.push(
        `${at} is read as a map of fields, one of them named \`type\`: a rule with options holds only a validator's name under \`type\` and the options a rule takes.`,
      );
  }
};

export const payloadErrors = (payload, { customValidator = false } = {}) => {
  if (payload === undefined || payload === null) return [];
  if (payload === "object")
    return customValidator
      ? []
      : [
          "payload is `object`, which nothing checks: the command has no validate.js of its own.",
        ];
  if (!isMap(payload)) return ["payload must be a map of fields."];
  const errors = [];
  for (const [key, rule] of Object.entries(payload))
    ruleErrors(rule, `payload.${key}`, errors);
  return errors;
};

const moduleOf = async (source) =>
  (
    await import(
      `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
    )
  ).default;

// The command's generated files are the one home of how a payload is
// checked, filled and made bad. They are run here as they are written, with
// the configuration they would be built beside.
const generated = (templateDir, file, swaps) => {
  let source = fs.readFileSync(path.join(templateDir, file), "utf8");
  for (const [pattern, replacement] of swaps) {
    if (!pattern.test(source))
      throw new Error(
        `The command's generated ${file} is not written as the verifier reads it. Reach out to bugs@blossm.network please.`,
      );
    source = source.replace(pattern, () => replacement);
  }
  return moduleOf(source);
};
const withConfig = (config) => [
  /import config from [^;]*;/,
  `const config = ${JSON.stringify(config)};`,
];

// The procedure's own file, if it has one. `unresolved` when it asks for a
// package that is not installed where this runs.
const own = async (dir, file) => {
  const full = path.join(dir, file);
  if (!fs.existsSync(full)) return {};
  try {
    return { fn: (await import(pathToFileURL(full).href)).default };
  } catch (error) {
    if (error.code == "ERR_MODULE_NOT_FOUND")
      return { unresolved: error.message.split("\n")[0] };
    throw error;
  }
};

const said = (error) =>
  error?.toJSON?.().info?.errors?.[0]?.message ?? error?.message ?? `${error}`;

// Runs the command's validator, filler and normalizer against its own
// examples, as its unit suites do once it is built.
const runExamples = async ({ config, dir, templateDir, add }) => {
  const { validate: examples, normalize: cases } = config.testing ?? {};
  if (!examples && !cases) return;
  const skip = (file, { unresolved }) =>
    add(
      "testing",
      `${file} could not be run here, so its examples are not checked: ${unresolved}`,
      "warning",
    );
  const files = {};
  for (const file of ["validate.js", "fill.js", "normalize.js"]) {
    try {
      files[file] = await own(dir, file);
    } catch (error) {
      return add(file, `${file} does not load: ${said(error)}`);
    }
  }
  const unit = path.join("base_test", "unit", "validate.js");
  const validate =
    files["validate.js"].fn ??
    (await generated(templateDir, "validate.js", [
      [
        /"@blossm\/validator"/,
        JSON.stringify(import.meta.resolve("@blossm/validator")),
      ],
      withConfig({ payload: config.payload }),
    ]));
  const fill =
    files["fill.js"].fn ??
    (await generated(templateDir, "fill.js", [
      withConfig({ payload: config.payload ?? {} }),
    ]));
  const badPayload = await generated(templateDir, unit, [
    [/^[\s\S]*?(?=const createBadPayload = )/, ""],
    [/$/, "\nexport default createBadPayload;\n"],
  ]);

  if (examples && files["validate.js"].unresolved)
    skip("validate.js", files["validate.js"]);
  else if (examples) {
    const given = { ...(examples.context && { context: examples.context }) };
    const ok = examples.ok ?? [];
    for (const [i, payload] of ok.entries())
      try {
        await validate(payload, given);
        if (!files["fill.js"].unresolved) await fill(payload);
      } catch (error) {
        add(
          `testing.validate.ok[${i}]`,
          `testing.validate.ok[${i}] does not pass the command's validation: ${said(error)}`,
        );
      }
    for (const [i, bad] of (examples.bad ?? []).entries()) {
      const at = `testing.validate.bad[${i}]`;
      try {
        await validate(badPayload({ bad, ok: ok[0] || {} }), given);
        add(
          at,
          `${at} passes the command's validation, laid over the first ok payload.`,
        );
      } catch (error) {
        if (error?.statusCode != 409)
          add(
            at,
            `${at} is refused with something other than a 409: ${said(error)}`,
          );
      }
    }
  }

  if (!cases) return;
  if (files["normalize.js"].unresolved)
    return skip("normalize.js", files["normalize.js"]);
  const normalize = files["normalize.js"].fn;
  if (typeof normalize != "function")
    return add(
      "testing.normalize",
      "testing.normalize is declared but this command has no normalize.js.",
    );
  for (const [i, { payload, normalized }] of cases.entries()) {
    const at = `testing.normalize[${i}]`;
    try {
      const result = await normalize({ ...payload, bogusPropertyasdf: "nope" });
      if (!isDeepStrictEqual(result, normalized))
        add(
          at,
          `${at}.normalized is not what normalize.js gives: ${JSON.stringify(result)}`,
        );
    } catch (error) {
      add(at, `${at} throws in normalize.js: ${said(error)}`);
    }
  }
};

const eventStoreOf = (procedures, domain, service) =>
  procedures.find(
    ({ config }) =>
      config.procedure == "event-store" &&
      config.domain == domain &&
      config.service == service,
  );

// An event held against the store it is written to: the store is in the
// workspace, declares the action, and keeps each field of the payload.
// `fields` are the payload's, where they are known.
export const eventErrors = ({ event, fields, procedures, at }) => {
  const { action, domain, service } = event;
  const store = eventStoreOf(procedures, domain, service);
  if (!store)
    return [
      `${at} is written to the ${service}.${domain} event store, which is not in this workspace.`,
    ];
  const errors = [];
  if (action != undefined && !(store.config.actions ?? []).includes(action))
    errors.push(
      `${at} has the action \`${action}\`, which the ${service}.${domain} event store does not declare.`,
    );
  // A store with no schema keeps a payload as it is given.
  const schema = store.config.schema;
  if (isMap(schema) && Object.keys(schema).length)
    for (const field of fields ?? [])
      if (!Object.hasOwn(schema, field))
        errors.push(
          `${at} has the payload field \`${field}\`, which the schema of the ${service}.${domain} event store does not declare, so the store drops it.`,
        );
  return errors;
};

// `config` is the parsed blossm.yaml of the procedure in `dir`. `app` is
// the workspace's config.yaml, `procedures` every procedure of the workspace
// as `{ config }`, and `cliSrc` the `src` of the CLI that would build it.
// Without `cliSrc` what only a CLI release knows is left unchecked.
// `deployment: false` leaves out what a build checks itself as it uses it:
// the procedure's identity, connection, manifest and lock.
export const verifyManifest = async ({
  config,
  dir,
  app = {},
  env = app.defaultEnv ?? "development",
  procedures = [],
  cliSrc,
  at = ".",
  deployment = true,
}) => {
  const findings = [];
  const add = (key, message, severity = "error") =>
    findings.push({ key, message, severity });
  // A contract the build enforces by throwing, as a finding.
  const attempt = (key, fn) => {
    try {
      return fn();
    } catch (error) {
      add(key, error.message);
    }
  };

  if (!isMap(config)) {
    add("procedure", "blossm.yaml must be a map.");
    return findings;
  }
  const kind = `${config.procedure ?? ""}`.trim();
  if (!Object.hasOwn(KINDS, kind)) {
    add(
      "procedure",
      `procedure must be one of ${Object.keys(KINDS).join(", ")}: ${JSON.stringify(config.procedure)}.`,
    );
    return findings;
  }

  for (const key of Object.keys(config))
    if (![...EVERY, ...KINDS[kind]].includes(key))
      add(
        key,
        key == "postgres"
          ? "postgres is not read: only a command or a fact-gateway is given a PostgreSQL connection of its own."
          : `${key} is not read by a ${kind}${INSTEAD[key] ? `: ${INSTEAD[key]}` : ", so it would change nothing"}.`,
      );

  const store = attempt("defaults", () => storeKind(app, kind));
  if (kind == "command")
    attempt("events", () =>
      checkCommandEvents({
        config,
        eventStore: storeKind(app, "event-store"),
        timeout: configTimeout({ config, blossmConfig: app }),
        proceduresFn: () => procedures.map(({ config }) => config),
      }),
    );
  if (kind == "projection")
    for (const [i, entry] of (Array.isArray(config.events)
      ? config.events
      : []
    ).entries()) {
      const target = eventStoreOf(procedures, entry?.domain, entry?.service);
      if (!target)
        add(
          `events[${i}]`,
          `events[${i}] names an event store that is not in this workspace: ${entry?.domain}.${entry?.service}.`,
        );
      else
        for (const [j, action] of (entry.actions ?? []).entries())
          if (!(target.config.actions ?? []).includes(action))
            add(
              `events[${i}].actions[${j}]`,
              `events[${i}].actions[${j}] is not an action of the ${entry.domain}.${entry.service} event store: ${action}.`,
            );
    }
  attempt("testing", () => checkTesting(config));
  attempt("env", () => checkCustomEnv(config));
  attempt(
    Object.keys(config).find((key) => /^(commands|facts|views)$/.test(key)),
    () => checkRouteProtection(config),
  );
  attempt("keys", () => declaredKeys(config.keys, at));

  if (deployment) {
    attempt("runtimeServiceAccounts", () =>
      cloudRun({ env, config: app, procedure: config, at }),
    );
    attempt("env", () =>
      reservedVariables({
        env: config.env?.[env],
        devEnv: config.devEnv?.[env],
      }),
    );
    if (store == "postgres" || config.postgres)
      attempt("postgres", () =>
        postgresConnection({
          env,
          config: app,
          store: config.postgres || storeKey(kind),
        }),
      );
  }

  // The manifest and the lock a build of this procedure would install from.
  if (cliSrc && deployment)
    attempt("dependencies", () => {
      const release = readRelease(scriptDir(cliSrc, kind));
      const overlay = path.join(
        cliSrc,
        kind.replaceAll("-", "_"),
        store ?? "",
        "deploy/src/base_config.json",
      );
      const baseConfig = JSON.parse(
        fs.readFileSync(
          fs.existsSync(overlay)
            ? overlay
            : path.join(scriptDir(cliSrc, kind), "src/base_config.json"),
          "utf8",
        ),
      );
      const manifest = packageManifest({ config, baseConfig, release });
      const releaseLock = releaseLockOf({ release, kind, store });
      const lock = path.join(dir, LOCKFILE);
      const kept = fs.existsSync(lock);
      const gap = kept && releaseGap(lock, releaseLock);
      if (gap) add(LOCKFILE, `${LOCKFILE} ${gap}. Run blossm lock in ${at}.`);
      const missing = unlocked(manifest, kept ? lock : releaseLock);
      if (missing.length)
        add(
          LOCKFILE,
          `${kept ? LOCKFILE : "The CLI release's lock"} has no entry for ${missing.join(", ")}. Run blossm lock in ${at}.`,
        );
    });

  if (kind == "command") {
    const errors = payloadErrors(config.payload, {
      customValidator: fs.existsSync(path.join(dir, "validate.js")),
    });
    for (const message of errors) add("payload", message);
    // Examples are run only against rules that can be read.
    if (cliSrc && !errors.length && isMap(config.testing))
      try {
        await runExamples({
          config,
          dir,
          templateDir: path.join(scriptDir(cliSrc, kind), "src"),
          add,
        });
      } catch (error) {
        add("testing", error.message);
      }
  }

  // What a PostgreSQL store refuses when it starts.
  if (store == "postgres")
    for (const message of kind == "event-store"
      ? validateEventStoreSchema(config.schema)
      : validateViewStoreSchema(config.schema, config.indexes))
      add(/^indexes/.test(message) ? "indexes" : "schema", message);

  // What a test step puts on the wire.
  const steps = Array.isArray(config.testing?.steps)
    ? config.testing.steps
    : [];
  for (const [i, step] of steps.entries()) {
    if (!isMap(step)) continue;
    const here = `testing.steps[${i}]`;
    for (const message of validateClaims(step.claims))
      add(`${here}.claims`, `${here}.${message}`);
    if (step.callerHmac != undefined)
      for (const message of validateCallerHmac(step.callerHmac))
        add(`${here}.callerHmac`, `${here}.${message}`);
    if (kind == "view-composite") continue;
    for (const [j, pre] of (Array.isArray(step.pre)
      ? step.pre
      : []
    ).entries()) {
      if (!isMap(pre)) continue;
      const event = {
        action: pre.action,
        domain: pre.domain ?? config.domain,
        service: pre.service ?? config.service,
      };
      for (const message of eventErrors({
        event,
        fields: isMap(pre.payload) ? Object.keys(pre.payload) : [],
        procedures,
        at: `${here}.pre[${j}]`,
      }))
        add(`${here}.pre[${j}]`, message);
    }
  }

  return findings;
};
