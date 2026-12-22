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

// What `blossm project` works from: the procedure named and those it calls,
// the config.yaml of the workspace they are in, and the one project that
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

// The procedure and every procedure its deployment calls, and theirs: the
// same callees a build grants its runtime identity leave to reach, followed
// through the workspace. `absent` holds what is called and not found there.
const closure = ({ file, procedure, root, coreIsOwn }) => {
  const workspace = procedureConfigs(root);
  const found = [{ file, config: procedure }];
  const absent = [];
  // Grows as it is walked.
  for (const { config } of found)
    for (const callee of directCallees(config, { coreIsOwn })) {
      const { queued, ...named } = callee;
      const match = workspace.find(({ config }) =>
        dependencyIsConfig(named, config),
      );
      if (!match) absent.push(named);
      else if (!found.some(({ file }) => file == match.file)) found.push(match);
    }
  return { found, absent };
};

export default ({ target, env, project: stated, cwd = process.cwd() }) => {
  if (!target) refuse("Name the procedure to check for with --for <path>.");
  const file = procedureFile(path.resolve(cwd, target));
  if (!file) refuse(`There is no blossm.yaml at ${target}.`);
  const procedure = yaml.parse(fs.readFileSync(file, "utf8"));
  if (!procedure?.procedure)
    refuse(`${target} does not say what kind of procedure it is.`);

  const configFile = workspaceConfig(path.dirname(file));
  if (!configFile) refuse(`No config.yaml is above ${target}.`);
  const config = yaml.parse(fs.readFileSync(configFile, "utf8"));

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
    const { found, absent } = closure({
      file,
      procedure,
      root,
      coreIsOwn: !satellite,
    });
    // What the project is to be made with, where config.yaml says anything
    // of it: each choice, or null for one not yet made.
    const choices = config.vendors.cloud.gcp.projectSetup?.[env];
    const places = found.map(({ file, config: procedure }) => ({
      procedure,
      at: path.relative(root, path.dirname(file)) || ".",
    }));
    return {
      config,
      file: configFile,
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
        ...(places.some(({ procedure }) =>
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
          places.map(({ procedure, at }) => ({ at, keys: procedure.keys })),
          {
            // The ring a deployment makes for each event store among them.
            reserved: places
              .filter(({ procedure }) => procedure.procedure == "event-store")
              .map(({ procedure }) =>
                names.blockRing(
                  names.service({ region, ...eventStoreNames(procedure) }),
                ),
              ),
          },
        ),
      },
      procedures: places.map(({ procedure, at }) => {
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
