// Verifies a workspace before anything is built: every blossm.yaml against
// what its kind reads (`./manifest.js`), and what each procedure's source
// does (`./effects.js`) against what the manifests declare. Every finding
// is given, as `{ file, key, message, severity }`.
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import { secretsRing, sharedKeys } from "@blossm/gcp-project-contract";

import { procedureFiles } from "../procedure_configs.js";
import { ownRuntimeAccounts } from "../deployment_config.js";
import { extractEffects, SOURCE_FILES } from "./effects.js";
import { eventErrors, verifyManifest } from "./manifest.js";

export { extractEffects, SOURCE_FILES, verifyManifest };

// Every blossm.yaml of the workspace at `root`, as `{ dir, config }` with
// `dir` relative to it, and `error` where the file does not parse.
export const loadProcedures = (root) =>
  procedureFiles(root)
    .sort()
    .map((file) => {
      const dir = path.relative(root, path.dirname(file)) || ".";
      try {
        return { dir, config: yaml.parse(fs.readFileSync(file, "utf8")) ?? {} };
      } catch (error) {
        return { dir, config: {}, error: error.message.split("\n")[0] };
      }
    });

// Per gateway kind: its list of routes and the kinds a route can be to.
const ROUTES = {
  "command-gateway": ["commands", ["command"]],
  "fact-gateway": ["facts", ["fact"]],
  "view-gateway": ["views", ["view-store", "view-composite"]],
};
const same = (a, b) => (a ?? null) === (b ?? null);
const within = (dir, prefixes) =>
  prefixes.some((prefix) =>
    `${dir}/`.startsWith(`${prefix.replace(/\/+$/, "")}/`),
  );

// Every permission a role of the workspace grants, or nothing where the
// workspace has no roles.yaml.
const rolePermissions = (root) => {
  const permissions = new Set();
  let found = false;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!["node_modules", ".git", ".blossm", ".nx"].includes(entry.name))
          walk(full);
      } else if (entry.name == "roles.yaml") {
        found = true;
        const roles = yaml.parse(fs.readFileSync(full, "utf8")) ?? {};
        for (const role of Object.values(roles))
          for (const permission of role?.permissions ?? [])
            permissions.add(permission);
      }
    }
  };
  walk(root);
  return found ? permissions : undefined;
};

// Whether what a procedure declares names the procedure a call reaches.
// A call's service that is only known as the code runs is not held to one.
const declares = ({ config }, call) => {
  const { procedure, name, domain, service } = call;
  const serves = (other) =>
    typeof service != "string" || (other ?? config.service) == service;
  const dependencies = config.testing?.dependencies ?? [];
  if (procedure == "event-store")
    return (
      (config.procedure == "command" &&
        domain == config.domain &&
        serves(config.service)) ||
      [
        ...(Array.isArray(config.events) ? config.events : []),
        ...dependencies.filter((stated) => stated.procedure == "event-store"),
      ].some((stated) => stated.domain == domain && serves(stated.service))
    );
  const named = procedure == "fact" ? "fact" : "command";
  return dependencies.some(
    (stated) =>
      (domain === undefined ||
        stated.domain == domain ||
        stated.domain === undefined) &&
      serves(stated.service) &&
      (stated.procedure == procedure
        ? stated.name == name
        : stated.procedure == `${procedure}-gateway` &&
          (stated.mocks ?? []).some((mock) => mock[named] == name)),
  );
};

// What a procedure's source does, held against what it and the workspace
// declare. `add(file, key, message)` takes each finding.
const verifyEffects = ({ procedure, procedures, app, root, add }) => {
  const { config, dir } = procedure;
  const kind = config.procedure;
  const effects = extractEffects(path.join(root, dir), config, {
    network: app.network,
  });
  for (const { file, message } of effects.problems)
    add(file, undefined, `${file} ${message}.`);
  const where = ({ file, line }) => `${file}:${line}`;

  // Every procedure the source reaches is one the manifest names: a
  // deployment lets a procedure call only those.
  if (!ROUTES[kind])
    for (const call of effects.calls) {
      const reached = {
        ...call,
        ...(call.fn == "aggregateFn" && {
          domain: call.domain === undefined ? config.domain : call.domain,
          service: call.service === undefined ? config.service : call.service,
        }),
      };
      const { name, domain, network } = reached;
      // Only what the source states is held to the manifest.
      if (
        domain === null ||
        (reached.procedure == "event-store"
          ? domain === undefined
          : typeof name != "string") ||
        (typeof network == "string" && network != app.network)
      )
        continue;
      if (declares(procedure, reached)) continue;
      const target = [
        ...(reached.procedure == "event-store" ? [] : [`\`${name}\``]),
        typeof reached.service == "string" ? reached.service : undefined,
        domain,
        reached.procedure,
      ]
        .filter(Boolean)
        .join(" ");
      add(
        call.file,
        "testing.dependencies",
        `${where(call)} calls ${call.fn} on the ${target}, which testing.dependencies does not name, so a deployment would not let this procedure reach it.`,
      );
    }

  // Every secret and key the source uses is one `keys` declares.
  const keys = Array.isArray(config.keys) ? config.keys : [];
  const declared = (ring, name, use) =>
    keys.some(
      (key) => key?.ring == ring && key?.name == name && key?.use == use,
    );
  for (const secret of effects.secrets)
    if (
      typeof secret.name == "string" &&
      !declared(secretsRing.name, secret.name, "decrypt")
    )
      add(
        secret.file,
        "keys",
        `${where(secret)} reads the secret \`${secret.name}\`, which keys does not declare: add { ring: ${secretsRing.name}, name: ${secret.name}, use: decrypt }.`,
      );
  for (const key of effects.keys)
    if (
      typeof key.ring == "string" &&
      typeof key.key == "string" &&
      !declared(key.ring, key.key, key.use)
    )
      add(
        key.file,
        "keys",
        `${where(key)} uses the key \`${key.key}\` of the ring \`${key.ring}\` to ${key.use}, which keys does not declare: add { ring: ${key.ring}, name: ${key.key}, use: ${key.use} }.`,
      );

  // An event store's actions are its handlers, and a projection's handlers
  // are the stores of its events.
  if (effects.handlers && kind == "event-store") {
    const actions = config.actions ?? [];
    const handled = Object.keys(effects.handlers);
    for (const action of actions)
      if (!handled.includes(action))
        add(
          "blossm.yaml",
          "actions",
          `actions declares \`${action}\`, which handlers.js has no handler for.`,
        );
    for (const action of handled)
      if (!actions.includes(action))
        add(
          "handlers.js",
          "actions",
          `handlers.js handles \`${action}\`, which actions does not declare.`,
        );
  }
  if (effects.handlers && kind == "projection") {
    const events = Array.isArray(config.events) ? config.events : [];
    for (const [i, { service, domain }] of events.entries())
      if (
        effects.handlers[service] &&
        !effects.handlers[service].includes(domain)
      )
        add(
          "blossm.yaml",
          `events[${i}]`,
          `events[${i}] names ${service}.${domain}, which handlers.js has no handler for.`,
        );
      else if (!Object.hasOwn(effects.handlers, service))
        add(
          "blossm.yaml",
          `events[${i}]`,
          `events[${i}] names the service ${service}, which handlers.js has no handlers for.`,
        );
    for (const [service, domains] of Object.entries(effects.handlers))
      for (const domain of domains ?? [])
        if (!events.some((e) => e.service == service && e.domain == domain))
          add(
            "handlers.js",
            "events",
            `handlers.js handles ${service}.${domain}, which events does not name.`,
          );
  }

  if (kind != "command") return;

  // Every event the command writes is one its store keeps.
  for (const emit of effects.emits) {
    if (emit.carried || typeof emit.action != "string") continue;
    const event = {
      action: emit.action,
      domain: emit.domain === undefined ? config.domain : emit.domain,
      service: emit.service === undefined ? config.service : emit.service,
    };
    if (event.domain == null || event.service == null) continue;
    for (const message of eventErrors({
      event,
      fields: emit.payload,
      procedures,
      at: `${where(emit)}: the event \`${emit.action}\``,
    }))
      add(emit.file, "events", message);
  }

  // A step cannot be answered with what no source of the command answers.
  if (!effects.files.includes("main.js")) return;
  const steps = Array.isArray(config.testing?.steps)
    ? config.testing.steps
    : [];
  for (const [i, step] of steps.entries())
    for (const [name, answer] of Object.entries(effects.answers)) {
      const expected = Array.isArray(step?.[name]) ? step[name] : [];
      if (!expected.length) continue;
      const at = `testing.steps[${i}].${name}`;
      if (!answer.named)
        add(
          "blossm.yaml",
          at,
          `${at} is expected, but nothing the command returns holds \`${name}\`.`,
        );
      else if (answer.types?.size)
        for (const [j, entry] of expected.entries())
          if (typeof entry?.type == "string" && !answer.types.has(entry.type))
            add(
              "blossm.yaml",
              `${at}[${j}]`,
              `${at}[${j}].type is \`${entry.type}\`, but the command's \`${name}\` are only of type ${[...answer.types].map((type) => `\`${type}\``).join(", ")}.`,
            );
    }
};

// A gateway's routes each reach a procedure of the workspace, and ask for
// permissions a role of the workspace grants.
const verifyRoutes = ({ procedure, procedures, permissions, add }) => {
  const { config } = procedure;
  const [list, targets] = ROUTES[config.procedure];
  const routes = Array.isArray(config[list]) ? config[list] : [];
  for (const [i, route] of routes.entries()) {
    if (route === null || typeof route != "object") continue;
    const at = `${list}[${i}]`;
    if (!route.network && !route.local) {
      const kinds = route.procedure ? [route.procedure] : targets;
      const service = route.service || config.service;
      if (
        !procedures.some(
          ({ config: other }) =>
            kinds.includes(other.procedure) &&
            other.name === route.name &&
            (config.procedure == "view-gateway"
              ? same(other.context, config.context)
              : same(other.domain, config.domain) &&
                same(other.service, service)),
        )
      )
        add(
          "blossm.yaml",
          at,
          `${at} routes to the ${kinds.join(" or ")} \`${route.name}\`${
            config.procedure == "view-gateway"
              ? config.context
                ? ` of the context ${config.context}`
                : ""
              : config.domain
                ? ` of ${service}.${config.domain}`
                : ""
          }, which is not in this workspace.`,
        );
    }
    if (!permissions) continue;
    const asked =
      config.procedure == "view-gateway"
        ? route.permissions
        : Array.isArray(route.privileges) &&
          route.privileges.map(
            (privilege) =>
              `${route.service || config.service}:${config.domain}:${privilege}`,
          );
    for (const permission of Array.isArray(asked) ? asked : [])
      if (!permissions.has(permission))
        add(
          "blossm.yaml",
          at,
          `${at} asks for the permission ${permission}, which no role in this workspace's roles.yaml files grants.`,
        );
  }
};

// `root` is the workspace: the folder of its config.yaml. `only` and
// `ignore` are folders relative to it: findings are given for the
// procedures in `only`, or everywhere, and never for those under `ignore`.
// The whole workspace is still read, since a procedure is held against the
// others. `cliSrc` is the `src` of the CLI that would build it.
export const verifyWorkspace = async ({
  root,
  env,
  only = [],
  ignore = [],
  cliSrc,
}) => {
  const started = Date.now();
  const diagnostics = [];
  const configFile = path.join(root, "config.yaml");
  let app = {};
  try {
    app = yaml.parse(fs.readFileSync(configFile, "utf8")) ?? {};
  } catch (error) {
    diagnostics.push({
      file: "config.yaml",
      message: `config.yaml is not readable: ${error.message.split("\n")[0]}`,
      severity: "error",
    });
  }
  env ??= app.defaultEnv ?? "development";
  const all = loadProcedures(root);
  const procedures = all.filter(
    ({ dir }) => (!only.length || within(dir, only)) && !within(dir, ignore),
  );
  const permissions = rolePermissions(root);

  for (const procedure of procedures) {
    const { dir, config, error } = procedure;
    const add = (file, key, message, severity = "error") =>
      diagnostics.push({
        file: path.join(dir, file),
        ...(key && { key }),
        message,
        severity,
      });
    if (error) {
      add("blossm.yaml", undefined, `blossm.yaml does not parse: ${error}`);
      continue;
    }
    const findings = await verifyManifest({
      config,
      dir: path.join(root, dir),
      app,
      env,
      procedures: all,
      cliSrc,
      at: dir,
    });
    for (const { key, message, severity } of findings)
      add("blossm.yaml", key, message, severity);
    // What is not a procedure has no source to hold it against.
    if (findings.some(({ key }) => key == "procedure")) continue;
    verifyEffects({ procedure, procedures: all, app, root, add });
    if (ROUTES[config.procedure])
      verifyRoutes({ procedure, procedures: all, permissions, add });
  }

  // What every procedure is held to together.
  for (const [key, check] of [
    [
      "runtimeServiceAccounts",
      () =>
        ownRuntimeAccounts({
          env,
          root,
          procedures: procedures.map(({ dir, config }) => ({
            config,
            file: path.join(root, dir, "blossm.yaml"),
          })),
        }),
    ],
    [
      "keys",
      () =>
        sharedKeys(
          procedures
            .filter(({ config }) => Array.isArray(config.keys))
            .map(({ dir, config }) => ({ at: dir, keys: config.keys })),
        ),
    ],
  ])
    try {
      check();
    } catch (error) {
      // Said once already where a procedure's own keys are not well formed.
      if (!diagnostics.some(({ message }) => message == error.message))
        diagnostics.push({
          file: "config.yaml",
          key,
          message: error.message,
          severity: "error",
        });
    }

  const errors = diagnostics.filter(({ severity }) => severity == "error");
  return {
    env,
    procedures: procedures.length,
    diagnostics,
    errors: errors.length,
    warnings: diagnostics.length - errors.length,
    ms: Date.now() - started,
  };
};
