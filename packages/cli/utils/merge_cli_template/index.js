import roboSay from "@blossm/robo-say";
import rootDir from "@blossm/cli-root-dir";
import { secretsRing } from "@blossm/gcp-project-contract";
import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import directCallees, { readsRoles } from "./src/direct_callees.js";
import environmentName from "@blossm/node-external-token/environment_name.js";
import { promisify } from "util";
import yaml from "yaml";
import path from "path";
import fs from "fs-extra";
import chalk from "chalk";

const { red } = chalk;

const access = promisify(fs.access);

import writeCompose from "./src/write_compose/index.js";
import layers from "./src/layers.js";
import writePackage from "./src/package_manifest.js";
import { lockProcedure, readRelease, writeLocks } from "./src/build_release.js";
import writeConfig from "./src/write_config.js";
import writeBuild from "./src/write_build/index.js";
import checkTesting from "./src/testing_contract.js";
import checkCustomEnv from "./src/custom_env.js";
import checkRouteProtection from "./src/route_protection.js";
import gatewayKeys from "./src/gateway_keys.js";
import eventRules, { checkCommandEvents } from "./src/event_rules.js";
import procedureConfigs from "./src/procedure_configs.js";
import {
  eventStoreKind,
  viewStoreKind,
  storeKind,
  storeKey,
  mongodbConfigured,
  postgresConnection,
  registry,
  buildServiceAccount,
  cloudRun,
  dnsZoneOf,
  ownRuntimeAccounts,
  reservedVariables,
} from "./src/deployment_config.js";

const envDependencyKeyEnvironmentVariables = ({ env, config }) => {
  if (!config.dependencies) return {};
  let environmentVariables = {};

  // A key names a network by its base name. The call that looks the
  // credentials up names the same environment of it.
  const prefix = environmentPrefix(env, config);
  for (const network in config.dependencies) {
    const baseName = environmentName(`${prefix}${network}`);
    const { root, secretName } = config.dependencies[network].keys[env];
    environmentVariables = {
      ...environmentVariables,
      [`${baseName}_KEY_ROOT`]: root,
      [`${baseName}_KEY_SECRET_NAME`]: secretName,
    };
  }

  return environmentVariables;
};

const envBaseContainerRegistry = ({ env, config }) => {
  if (!config.core || !config.core.registries) return;
  switch (env) {
    case "production":
      return config.core.registries.production;
    case "sandbox":
      return config.core.registries.sandbox;
    case "staging":
      return config.core.registries.staging;
    case "development":
      return config.core.registries.development;
    default:
      return "";
  }
};
const envProject = ({ env, config }) => {
  switch (env) {
    case "production":
      return config.vendors.cloud.gcp.projects.production;
    case "sandbox":
      return config.vendors.cloud.gcp.projects.sandbox;
    case "staging":
      return config.vendors.cloud.gcp.projects.staging;
    case "development":
      return config.vendors.cloud.gcp.projects.development;
    default:
      return "";
  }
};
// An environment of one network talks to the same environment of another, so
// the core network takes this environment's prefix whether or not it is this
// network.
const envCoreNetwork = ({ env, config }) =>
  `${environmentPrefix(env, config)}${config.core?.network ?? config.network}`;

const envPublicKeyUrl = ({ env, config }) =>
  `https://f.${envCoreNetwork({ env, config })}/.well-known/jwks.json`;

const envComputeUrlId = ({ env, config }) => {
  switch (env) {
    case "production":
      return config.vendors.cloud.gcp.computeUrlIds.production;
    case "sandbox":
      return config.vendors.cloud.gcp.computeUrlIds.sandbox;
    case "staging":
      return config.vendors.cloud.gcp.computeUrlIds.staging;
    case "development":
      return config.vendors.cloud.gcp.computeUrlIds.development;
    default:
      return "";
  }
};

const envSecretsBucket = ({ env, config }) => {
  switch (env) {
    case "production":
      return config.vendors.cloud.gcp.secretsBuckets.production;
    case "sandbox":
      return config.vendors.cloud.gcp.secretsBuckets.sandbox;
    case "staging":
      return config.vendors.cloud.gcp.secretsBuckets.staging;
    case "development":
      return config.vendors.cloud.gcp.secretsBuckets.development;
    default:
      return "";
  }
};

const envRolesBucket = ({ env, config }) => {
  switch (env) {
    case "production":
      return config.vendors.cloud.gcp.rolesBuckets.production;
    case "sandbox":
      return config.vendors.cloud.gcp.rolesBuckets.sandbox;
    case "staging":
      return config.vendors.cloud.gcp.rolesBuckets.staging;
    case "development":
      return config.vendors.cloud.gcp.rolesBuckets.development;
    default:
      return "";
  }
};

const envMongodbUser = ({ env, config, procedure }) => {
  switch (procedure) {
    case "view-store":
      switch (env) {
        case "production":
          return config.vendors.viewStore.mongodb.users.production;
        case "sandbox":
          return config.vendors.viewStore.mongodb.users.sandbox;
        case "staging":
          return config.vendors.viewStore.mongodb.users.staging;
        case "development":
          return config.vendors.viewStore.mongodb.users.development;
        default:
          return "";
      }
    case "event-store":
      switch (env) {
        case "production":
          return config.vendors.eventStore.mongodb.users.production;
        case "sandbox":
          return config.vendors.eventStore.mongodb.users.sandbox;
        case "staging":
          return config.vendors.eventStore.mongodb.users.staging;
        case "development":
          return config.vendors.eventStore.mongodb.users.development;
        default:
          return "";
      }
  }
};

const envMongodbHost = ({ env, config, procedure }) => {
  switch (procedure) {
    case "view-store":
      switch (env) {
        case "production":
          return config.vendors.viewStore.mongodb.hosts.production;
        case "sandbox":
          return config.vendors.viewStore.mongodb.hosts.sandbox;
        case "staging":
          return config.vendors.viewStore.mongodb.hosts.staging;
        case "development":
          return config.vendors.viewStore.mongodb.hosts.development;
        default:
          return "";
      }
    case "event-store":
      switch (env) {
        case "production":
          return config.vendors.eventStore.mongodb.hosts.production;
        case "sandbox":
          return config.vendors.eventStore.mongodb.hosts.sandbox;
        case "staging":
          return config.vendors.eventStore.mongodb.hosts.staging;
        case "development":
          return config.vendors.eventStore.mongodb.hosts.development;
        default:
          return "";
      }
  }
};

const mongodbProtocol = ({ config, procedure }) => {
  switch (procedure) {
    case "view-store":
      return config.vendors.viewStore.mongodb.protocol;
    case "event-store":
      return config.vendors.eventStore.mongodb.protocol;
  }
};

const configMemory = ({ config, blossmConfig }) => {
  if (config.memory) return config.memory;
  return (
    (blossmConfig.vendors.cloud.gcp.defaults.memoryOverrides &&
      blossmConfig.vendors.cloud.gcp.defaults.memoryOverrides[
        config.procedure
      ]) ||
    blossmConfig.vendors.cloud.gcp.defaults.memory
  );
};

const configTimeout = ({ config, blossmConfig }) => {
  if (config.timeout) return config.timeout;
  return (
    (blossmConfig.vendors.cloud.gcp.defaults.timeoutOverrides &&
      blossmConfig.vendors.cloud.gcp.defaults.timeoutOverrides[
        config.procedure
      ]) ||
    blossmConfig.vendors.cloud.gcp.defaults.timeout
  );
};

const copyScript = async (scripts, workingDir) => {
  try {
    await access(scripts, fs.constants.R_OK);
  } catch (err) {
    console.error(
      roboSay(
        "Full view store scripts not found. Reach out to bugs@blossm.network please, it's in everyone's best interest.",
        red.bold("internal error"),
      ),
    );
    fs.removeSync(workingDir);
    process.exit(1);
  }
  await fs.copy(scripts, workingDir);
};

const copyTemplate = async (template, workingDir) => {
  try {
    await access(template, fs.constants.R_OK);
  } catch (err) {
    console.error(
      roboSay(
        "The deploy template not found. Reach out to bugs@blossm.network please, it's in everyone's best interest.",
        red.bold("internal error"),
      ),
    );
    fs.removeSync(workingDir);
    process.exit(1);
  }
  await fs.copy(template, workingDir);
};

const copySource = async (p, workingDir) => {
  const srcDir = path.resolve(process.cwd(), p);
  try {
    await access(srcDir, fs.constants.R_OK);
  } catch (err) {
    console.error(
      roboSay(
        "The provided path isn't reachable. Double check it's correct and give it another go.",
      ),
      red.bold("error"),
    );
    fs.removeSync(workingDir);
    process.exit(1);
  }
  await fs.copy(srcDir, workingDir);
};

const configure = async (
  workingDir,
  configFn,
  env,
  strict,
  sourcePath,
  { scriptDir, kind },
) => {
  const configPath = path.resolve(workingDir, "blossm.yaml");
  const baseConfigPath = path.resolve(workingDir, "base_config.json");

  try {
    const config = yaml.parse(fs.readFileSync(configPath, "utf8"));
    // Both before anything is written or added to it. The events first: a
    // step of the testing block may state one of them.
    const blossmConfig = rootDir.config();
    if (config.procedure == "command")
      checkCommandEvents({
        config,
        eventStore: eventStoreKind(blossmConfig),
        timeout: configTimeout({ config, blossmConfig }),
        proceduresFn: () =>
          procedureConfigs(rootDir.path()).map(({ config }) => config),
      });
    checkTesting(config);
    checkCustomEnv(config);
    checkRouteProtection(config);
    // Before anything is written, and so before any build. The copy being
    // assembled is the procedure itself, wherever it is put.
    ownRuntimeAccounts({
      env,
      root: rootDir.path(),
      procedures: procedureConfigs(rootDir.path()).filter(
        ({ file }) =>
          fs.realpathSync(path.dirname(file)) != fs.realpathSync(workingDir),
      ),
    });
    const baseConfig = (
      await import(baseConfigPath, { with: { type: "json" } })
    ).default;

    const release = readRelease(scriptDir);
    writeLocks({
      release,
      kind,
      store: storeKind(blossmConfig, kind),
      workingDir,
      source: path.resolve(process.cwd(), sourcePath),
      manifest: writePackage({ config, baseConfig, release, workingDir }),
    });
    delete config.dependencies;
    delete config.devDependencies;

    const project = envProject({ env, config: blossmConfig });
    const envUriSpecifier = environmentPrefix(env, blossmConfig);
    const eventStore = eventStoreKind(blossmConfig);
    const viewStore = viewStoreKind(blossmConfig);
    // Where this procedure keeps its data, if it keeps any.
    const store = storeKind(blossmConfig, config.procedure);
    if (store == "mongodb")
      mongodbConfigured({ config: blossmConfig, procedure: config.procedure });

    const blockSchedule = config.blockSchedule || blossmConfig.blockSchedule;
    const region =
      config.region || blossmConfig.vendors.cloud.gcp.defaults.region;
    const network = blossmConfig.network;
    const coreNetworkSuffix = blossmConfig.core
      ? blossmConfig.core.network
      : network;
    const coreNetwork = envCoreNetwork({ env, config: blossmConfig });

    const dnsZone = dnsZoneOf({ env, config: blossmConfig, procedure: config });

    const domain = config.domain;
    const service = config.service;
    const context = config.context;
    const bootstrapContext = config.bootstrap;
    const actions = config.actions;
    const events = config.events;
    const procedure = config.procedure;
    const name = config.name;
    const envVars = config.env && config.env[env];
    const devEnvVars = config.devEnv && config.devEnv[env];
    reservedVariables({ env: envVars, devEnv: devEnvVars });

    const dependencyKeyEnvironmentVariables =
      envDependencyKeyEnvironmentVariables({ env, config: blossmConfig });

    const rolesBucket = envRolesBucket({ env, config: blossmConfig });
    const secretBucket = envSecretsBucket({ env, config: blossmConfig });
    const publicKeyUrl = envPublicKeyUrl({ env, config: blossmConfig });

    const secretBucketKeyLocation = secretsRing.location;
    const secretBucketKeyRing = secretsRing.name;

    const containerRegistery = registry({ env, config: blossmConfig });
    const baseContainerRegistery =
      envBaseContainerRegistry({
        env,
        config: blossmConfig,
      }) || containerRegistery;

    const mainContainerName = "main";

    const localNetwork = "local.network";
    const localCoreNetwork =
      coreNetworkSuffix == network ? localNetwork : "local.core.network";

    const host = `${region}.${envUriSpecifier}${network}`;

    const computeUrlId = envComputeUrlId({ env, config: blossmConfig });

    // Read before the test configuration below rewrites the dependencies.
    const callees = directCallees(config, {
      coreIsOwn: coreNetworkSuffix == network,
    });

    // What a command's entrypoint and suite read to know its event routes.
    if (procedure == "command" && events) config.rules = eventRules(events);

    writeConfig({
      config,
      computeUrlId,
      localNetwork,
      localCoreNetwork,
      workingDir,
    });

    const custom = configFn(config);

    writeBuild({
      workingDir,
      callees,
      readsRoles: readsRoles(config),
      keys: config.keys,
      startupKeys: gatewayKeys({
        procedure,
        env,
        runtimeServiceAccounts: config.runtimeServiceAccounts,
        buildServiceAccount: buildServiceAccount({ env, config: blossmConfig }),
        secretBucketKeyRing,
        secretBucketKeyLocation,
      }),
      env,
      publicKeyUrl,
      region,
      domain,
      actions,
      events,
      context,
      bootstrapContext,
      name,
      project,
      procedure,
      network,
      host,
      timeout: configTimeout({ config, blossmConfig }),
      memory: configMemory({ config, blossmConfig }),
      // A PostgreSQL store needs no Mongo connection settings.
      ...(store != "postgres" && {
        mongodbUser: envMongodbUser({ env, config: blossmConfig, procedure }),
        mongodbHost: envMongodbHost({ env, config: blossmConfig, procedure }),
        mongodbProtocol: mongodbProtocol({
          config: blossmConfig,
          procedure,
        }),
      }),
      mainContainerName,
      containerRegistery,
      localNetwork,
      blockSchedule,
      // The same parsed value the store reads from config.json at runtime.
      isPublic: config.isPublic,
      envVars,
      devEnvVars,
      envUriSpecifier,
      eventStore,
      // Cloud connection settings are consumed only by a real deployment.
      postgres:
        strict && (store == "postgres" || config.postgres)
          ? {
              ...postgresConnection({
                env,
                config: blossmConfig,
                store: config.postgres || storeKey(procedure),
              }),
              ...(config.postgres && { optIn: true }),
            }
          : undefined,
      // Every procedure names its own runtime identity in blossm.yaml.
      cloudRun: cloudRun({
        env,
        config: blossmConfig,
        procedure: config,
        at: path.relative(rootDir.path(), path.resolve(sourcePath)) || ".",
      }),
      buildServiceAccount: buildServiceAccount({ env, config: blossmConfig }),
      computeUrlId,
      dnsZone,
      service,
      rolesBucket,
      secretBucket,
      secretBucketKeyLocation,
      secretBucketKeyRing,
      coreNetwork,
      localCoreNetwork,
      strict,
      dependencyKeyEnvironmentVariables,
      ...custom,
    });

    writeCompose({
      config,
      workingDir,
      publicKeyUrl,
      procedure,
      port: 80,
      mainContainerName,
      env,
      network: localNetwork,
      host: localNetwork,
      service,
      project,
      context,
      region,
      containerRegistery,
      baseContainerRegistery,
      coreNetwork,
      localCoreNetwork,
      domain,
      name,
      secretBucket,
      rolesBucket,
      secretBucketKeyLocation,
      secretBucketKeyRing,
      envVars,
      devEnvVars,
      dependencyKeyEnvironmentVariables,
      eventStore,
      viewStore,
      ...custom,
    });
  } catch (e) {
    console.error(e);

    console.error(
      roboSay(
        "blossm.yaml isn't parseable. Double check it's correct and give it another go.",
      ),
      red.bold("error"),
    );
    fs.removeSync(workingDir);
    process.exit(1);
  }
};

// Copies a procedure's layers into `workingDir`, and says its kind.
const assemble = async ({ scriptDir, workingDir, sourcePath }) => {
  const copy = {
    template: copyTemplate,
    script: copyScript,
    overlay: (dir) => fs.copy(dir, workingDir),
    source: copySource,
  };
  // A selected store may replace parts of the default entrypoint. Each kind
  // of store is selected on its own, and no other procedure has one.
  const kind = path
    .basename(path.resolve(scriptDir, ".."))
    .replaceAll("_", "-");
  const store = () => storeKind(rootDir.config(), kind);
  for (const [layer, dir] of layers({ scriptDir, store, source: sourcePath }))
    await copy[layer](dir, workingDir);
  return kind;
};

// `blossm lock`: the procedure's manifest, as its builds have it, resolved
// into its lock. See lockProcedure.
export const lock = async ({
  scriptDir,
  workingDir,
  path: sourcePath,
  check,
}) => {
  const kind = await assemble({ scriptDir, workingDir, sourcePath });
  const release = readRelease(scriptDir);
  writePackage({
    config: yaml.parse(
      fs.readFileSync(path.resolve(workingDir, "blossm.yaml"), "utf8"),
    ),
    baseConfig: fs.readJsonSync(path.resolve(workingDir, "base_config.json")),
    release,
    workingDir,
  });
  return lockProcedure({
    release,
    kind,
    store: storeKind(rootDir.config(), kind),
    workingDir,
    source: path.resolve(process.cwd(), sourcePath),
    check,
  });
};

export default async ({
  scriptDir,
  workingDir,
  path: sourcePath,
  env,
  dry,
  configFn,
}) => {
  const kind = await assemble({ scriptDir, workingDir, sourcePath });
  // A domain's role file sits beside its gateways' folders. A gateway's
  // build uploads it, see write_build/steps/upload_roles.js.
  const roles = path.resolve(process.cwd(), sourcePath, "..", "roles.yaml");
  if (fs.existsSync(roles))
    await fs.copy(roles, path.resolve(workingDir, "roles.yaml"));
  await configure(workingDir, configFn, env, !dry, sourcePath, {
    scriptDir,
    kind,
  });
};
