import fs from "fs";
import path from "path";
import yaml from "yaml";

import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import {
  expectations,
  gateways,
  names,
  projectSetup,
  satelliteOf,
  sharedKeys,
  zoneOf,
} from "@blossm/gcp-project-contract";
import {
  buildServiceAccount,
  cloudRun,
  noLegacyDnsZone,
  noSharedRuntimeAccount,
  ownRuntimeAccounts,
  postgresConnection,
  registry,
  storeKey,
  storeKind,
} from "@blossm/merge-cli-template/src/deployment_config.js";
import { configFn as eventStoreNames } from "../event_store/index.js";
import directCallees from "@blossm/merge-cli-template/src/direct_callees.js";
import procedureConfigs from "@blossm/merge-cli-template/src/procedure_configs.js";
import { dependencyIsConfig } from "@blossm/merge-cli-template/src/resolve_transient_info.js";
import { extractEffects } from "@blossm/merge-cli-template/src/verify/effects.js";

// What `blossm project` works from: the procedures named and those they
// call, the config.yaml of the workspace they are in, and the one project that
// config.yaml names for the environment. Nothing is read from anywhere else, and a project that
// config.yaml does not name is refused.
export class Refusal extends Error {}
const refuse = (message) => {
  throw new Refusal(message);
};

// What the person running a command gave for what the project is under
// and the account that pays, as the project contract takes them: each the
// one value, or null for none. One given twice or not in its form is
// refused here, before there is anything to read with.
export const given = (flags) => {
  try {
    return expectations(flags);
  } catch (error) {
    return refuse(error.message);
  }
};

const procedureFile = (target) => {
  if (fs.existsSync(target) && fs.statSync(target).isFile()) return target;
  return ["blossm.yaml", "blossm.yml"]
    .map((name) => path.join(target, name))
    .find((file) => fs.existsSync(file));
};

const workspaceConfig = (dir) => {
  for (let at = dir; ; at = path.dirname(at)) {
    const file = path.join(at, "config.yaml");
    if (fs.existsSync(file)) return file;
    if (at == path.dirname(at)) return undefined;
  }
};

// The procedures named and every procedure their deployments call, and
// theirs, each once: the same callees a build grants its runtime identity
// leave to reach, followed through the workspace. `absent` holds what is
// called and not found there.
const closure = ({ entries, root, coreIsOwn }) => {
  const workspace = procedureConfigs(root);
  const found = [...entries];
  const absent = [];
  // Grows as it is walked.
  for (const { config } of found)
    for (const callee of directCallees(config, { coreIsOwn })) {
      const { queued, ...named } = callee;
      const match = workspace.find(({ config }) =>
        dependencyIsConfig(named, config),
      );
      if (!match) {
        if (!absent.some((known) => dependencyIsConfig(known, named)))
          absent.push(named);
      } else if (!found.some(({ file }) => file == match.file))
        found.push(match);
    }
  return { found, absent };
};

const within = (dir, prefixes) =>
  prefixes.some((prefix) =>
    `${dir}/`.startsWith(`${prefix.replace(/\/+$/, "")}/`),
  );

// The procedure at `target`, as its file and what it says.
const named = (target, cwd) => {
  const file = procedureFile(path.resolve(cwd, target));
  if (!file) refuse(`There is no blossm.yaml at ${target}.`);
  const config = yaml.parse(fs.readFileSync(file, "utf8"));
  if (!config?.procedure)
    refuse(`${target} does not say what kind of procedure it is.`);
  return { file, config };
};

// Which procedures are asked about is said one of three ways. `target` is
// one procedure, with every procedure it calls, as for the first deployment
// of them all. `only` is the procedures to deploy and no others, and `all`
// is every procedure of the workspace but those under an `ignore` prefix,
// which is a folder of the workspace: what either calls and leaves out is
// `upstream`, a procedure that is to be there already.
export default ({
  target,
  all,
  only = [],
  ignore = [],
  env,
  project: stated,
  cwd = process.cwd(),
}) => {
  if (!target && !all && !only.length)
    refuse("Name the procedure to check for with --for <path>.");
  if ([target, all, only.length].filter(Boolean).length > 1)
    refuse("Give one of --all, --only and a single procedure.");
  if (ignore.length && !all) refuse("--ignore goes with --all.");
  const entries = all
    ? []
    : (target ? [target] : only).map((t) => named(t, cwd));
  const configFile = workspaceConfig(
    all ? path.resolve(cwd) : path.dirname(entries[0].file),
  );
  if (!configFile)
    refuse(`No config.yaml is above ${all ? "here" : (target ?? only[0])}.`);
  const config = yaml.parse(fs.readFileSync(configFile, "utf8"));
  for (const [index, { file }] of entries.entries())
    if (workspaceConfig(path.dirname(file)) != configFile)
      refuse(`${only[index]} is not in the workspace of ${only[0]}.`);

  const project = config?.vendors?.cloud?.gcp?.projects?.[env];
  if (typeof project != "string" || !project)
    refuse(`config.yaml names no project for ${env}.`);
  if (stated && stated != project)
    refuse(`config.yaml's ${env} project is not ${stated}.`);
  const region = config.vendors.cloud.gcp.defaults?.region;
  if (typeof region != "string" || !region)
    refuse("config.yaml names no region.");

  // Everything config.yaml and the procedures say is worked out here, before
  // anything is read: what is malformed is refused with nothing asked of
  // the project.
  try {
    // Said of config.yaml, before any one procedure is read.
    noSharedRuntimeAccount(config);
    noLegacyDnsZone(config);
    const root = path.dirname(configFile);
    // And of the whole workspace: no two procedures run as one account.
    ownRuntimeAccounts({ env, root, procedures: procedureConfigs(root) });
    // What a network that is not the core leans on in the one that is.
    // One that says it wrongly is refused here, as everything else is.
    const satellite = satelliteOf(config, { env, project });
    const asked = all
      ? procedureConfigs(root).filter(
          ({ file }) =>
            !within(path.relative(root, path.dirname(file)), ignore),
        )
      : entries.filter(
          ({ file }, index) =>
            entries.findIndex((entry) => entry.file == file) == index,
        );
    if (!asked.length)
      refuse("No procedure of the workspace is left to check.");
    const { found, absent } = closure({
      entries: asked,
      root,
      coreIsOwn: !satellite,
    });
    // What the project is to be made with, where config.yaml says anything
    // of it: each choice, or null for one not yet made.
    const choices = config.vendors.cloud.gcp.projectSetup?.[env];
    const places = found.map(({ file, config: procedure }, index) => ({
      procedure,
      at: path.relative(root, path.dirname(file)) || ".",
      // Called by what is deployed, and not deployed with it.
      upstream: !target && index >= asked.length,
    }));
    // What is to be there already has its zone and its keys already.
    const deployed = places.filter(({ upstream }) => !upstream);
    return {
      config,
      file: configFile,
      root,
      project,
      region,
      env,
      absent,
      satellite,
      setup:
        choices === undefined
          ? undefined
          : projectSetup(choices, `vendors.cloud.gcp.projectSetup.${env}`),
      registry: registry({ env, config }),
      build: buildServiceAccount({ env, config }),
      // What the procedures share by name: the zone of the environment's
      // domain, where one of them is a gateway, and the signing keys they
      // declare between them. A zone or a domain that is not a name, and a
      // key declared as no deployment would take it, are refused here.
      shared: {
        ...(deployed.some(({ procedure }) =>
          gateways.includes(procedure.procedure),
        ) && {
          zone: zoneOf({
            name: config.vendors.cloud.gcp.dnsZones?.[env],
            env,
            domain:
              typeof config.network == "string"
                ? `${environmentPrefix(env, config)}${config.network}`
                : undefined,
          }),
        }),
        keys: sharedKeys(
          deployed.map(({ procedure, at }) => ({ at, keys: procedure.keys })),
          {
            // The ring a deployment makes for each event store among them.
            reserved: deployed
              .filter(({ procedure }) => procedure.procedure == "event-store")
              .map(({ procedure }) =>
                names.blockRing(
                  names.service({ region, ...eventStoreNames(procedure) }),
                ),
              ),
          },
        ),
      },
      procedures: places.map(({ procedure, at, upstream }) => {
        const store = storeKey(procedure.procedure);
        const pgStore =
          procedure.postgres ||
          (store && storeKind(config, procedure.procedure) == "postgres"
            ? store
            : undefined);
        try {
          return {
            procedure,
            at,
            upstream,
            // The stored secrets its source reads by a name it states,
            // whether or not its `keys` declare them.
            secrets: upstream
              ? []
              : extractEffects(path.join(root, at), procedure, {
                  network: config.network,
                })
                  .secrets.map(({ name }) => name)
                  .filter((name) => typeof name == "string"),
            run: cloudRun({ env, config, procedure }),
            ...(pgStore && {
              postgres: postgresConnection({ env, config, store: pgStore }),
            }),
          };
        } catch (error) {
          // Which of them it is: the one named may be fine and one it calls not.
          return refuse(`${at}: ${error.message}`);
        }
      }),
    };
  } catch (error) {
    return refuse(error.message);
  }
};
