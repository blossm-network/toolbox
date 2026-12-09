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
import { fileURLToPath } from "url";
import { dirname } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const { red } = chalk;

const access = promisify(fs.access);

import writeCompose from "./src/write_compose/index.js";
import writeBuild from "./src/write_build/index.js";
import realOverStandIn from "./src/real_over_stand_in.js";
import checkTesting from "./src/testing_contract.js";
import checkCustomEnv from "./src/custom_env.js";
import gatewayKeys from "./src/gateway_keys.js";
import standIn from "./src/stand_in.js";
import eventRules, {
  eventStores,
  checkCommandEvents,
} from "./src/event_rules.js";
import procedureConfigs from "./src/procedure_configs.js";
import resolveTransientInfo, {
  examplePayloads,
} from "./src/resolve_transient_info.js";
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
const envRedisHost = ({ env, config }) => {
  if (
    !config.vendors.cache ||
    !config.vendors.cache.redis ||
    !config.vendors.cache.redis.host
  )
    return;
  switch (env) {
    case "production":
      return config.vendors.cache.redis.host.production;
    case "sandbox":
      return config.vendors.cache.redis.host.sandbox;
    case "staging":
      return config.vendors.cache.redis.host.staging;
    case "development":
      return config.vendors.cache.redis.host.development;
    default:
      return "";
  }
};

const envRedisPort = ({ env, config }) => {
  if (
    !config.vendors.cache ||
    !config.vendors.cache.redis ||
    !config.vendors.cache.redis.port
  )
    return;
  switch (env) {
    case "production":
      return config.vendors.cache.redis.port.production;
    case "sandbox":
      return config.vendors.cache.redis.port.sandbox;
    case "staging":
      return config.vendors.cache.redis.port.staging;
    case "development":
      return config.vendors.cache.redis.port.development;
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
  `https://f.${envCoreNetwork({ env, config })}/public-key`;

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

const copyScript = async (scriptDir, workingDir) => {
  const scripts = path.resolve(scriptDir, "src");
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

const copyTemplate = async (templateDir, workingDir) => {
  const template = path.resolve(templateDir, "template");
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

const topicsForDependencies = (config, events) => {
  const array = (events || [])
    .map((e) =>
      e.actions.map((a) => `${a}.${e.domain}.${e.service || config.service}`),
    )
    .flat();
  return [...new Set(array)];
};

const eventStoreDependencies = ({ dependencies }) => {
  let result = [];
  for (const dependency of dependencies) {
    if (
      dependency.procedure == "command" &&
      ![...dependencies, ...result].some(
        (d) =>
          d.procedure == "event-store" &&
          d.domain == dependency.domain &&
          d.service == dependency.service,
      )
    ) {
      result.push({
        procedure: "event-store",
        service: dependency.service,
        domain: dependency.domain,
      });
    }
  }
  return result;
};

const addDefaultDependencies = ({ config, localNetwork, localCoreNetwork }) => {
  // A call into the network's own core goes straight to the procedure, and
  // one into another network's core goes through its gateway. A stand-in has
  // to be where the call lands.
  const coreIsOwn = localCoreNetwork == localNetwork;
  const tokenDependencies = [
    {
      name: "upgrade",
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "command",
    },
    // The upgrade signs nothing; the suite's token comes from this one.
    {
      name: "access",
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "command",
    },
    {
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      domain: "role",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      domain: "principal",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      domain: "account",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      name: "terminated",
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    {
      name: "permissions",
      domain: "role",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    // A route that requires a privilege asks for the principal's roles.
    {
      name: "roles",
      domain: "principal",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    // A token that names a scene is checked against the scene's deletion.
    {
      name: "deleted",
      domain: "scene",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    {
      domain: "scene",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
  ];

  const groups = {
    code: 200,
    response: [
      {
        root: "some-group-root",
        service: "some-group-service",
        network: "some-group-network",
      },
    ],
  };
  const groupsFactProcedure = coreIsOwn
    ? {
        procedure: "fact",
        name: "groups",
        domain: "principal",
        service: "core",
        mocks: [{ method: "get", path: "", ...groups }],
      }
    : {
        procedure: "fact-gateway",
        domain: "principal",
        service: "core",
        network: localCoreNetwork,
        mocks: [{ fact: "groups", ...groups }],
      };

  switch (config.procedure) {
    case "command": {
      const dependencies = [
        ...config.testing.dependencies,
        ...eventStoreDependencies({
          dependencies: config.testing.dependencies,
        }),
        ...(config.testing.store !== false
          ? [
              {
                domain: config.domain,
                service: config.service,
                procedure: "event-store",
              },
            ]
          : []),
      ];
      return [
        ...dependencies,
        // The stores of the events the command runs on, as a projection's
        // are, unless the store is already beside it.
        ...eventStores(config.events).filter(
          (source) =>
            !dependencies.some(
              (d) =>
                d.procedure == "event-store" &&
                !d.mocks &&
                d.domain == source.domain &&
                d.service == source.service,
            ),
        ),
      ];
    }
    case "projection":
      return [
        ...config.testing.dependencies,
        ...eventStores(config.events),
        {
          name: config.name,
          context: config.context,
          procedure: "view-store",
        },
        // Where a written view's update is pushed.
        coreIsOwn
          ? {
              procedure: "command",
              name: "push",
              domain: "updates",
              service: "system",
              mocks: [{ method: "post", path: "", code: 202 }],
            }
          : {
              domain: "updates",
              service: "system",
              network: localCoreNetwork,
              procedure: "command-gateway",
              mocks: [{ command: "push", code: 202 }],
            },
        groupsFactProcedure,
      ];
    case "command-gateway": {
      const dependencies = [
        ...(config.commands.some(
          (c) => c.protection == undefined || c.protection == "strict",
        )
          ? tokenDependencies
          : []),
        ...config.commands
          .filter((c) => c.network == undefined && !c.local)
          .map((command) => ({
            name: command.name,
            domain: config.domain,
            service: config.service,
            procedure: "command",
          })),
        // A route to another network's core leaves through that core's
        // gateway. One stand-in per gateway answers every route sent to it
        // with what the suite expects of the route: a route kept by another
        // key than the access key must come back 401, and any other must not
        // fail.
        ...(coreIsOwn
          ? []
          : Object.entries(
              Object.groupBy(
                config.commands.filter((c) => c.network == "$core" && !c.local),
                (c) => c.service || config.service,
              ),
            ).map(([service, commands]) => ({
              procedure: "command-gateway",
              domain: config.domain,
              service,
              mocks: commands.map((c) => ({
                command: c.name,
                code: c.key && c.key != "access" ? 401 : 202,
              })),
            }))),
      ];
      return dependencies;
      // ...(!config.testing || config.testing.store !== false
      //   ? eventStoreDependencies({ dependencies })
      //   : []),
    }
    case "view-gateway":
      return [
        ...(config.views.some(
          (s) => s.protection == undefined || s.protection == "strict",
        )
          ? tokenDependencies
          : []),
        ...config.views
          .filter((v) => v.network == undefined && !v.local)
          .map((view) => {
            return {
              name: view.name,
              context: config.context,
              procedure: view.procedure,
            };
          }),
        // A grouped store behind the gateway asks which groups the caller is
        // in, as it does when tested alone.
        groupsFactProcedure,
      ];
    case "fact-gateway": {
      return [
        ...(config.facts.some(
          (f) => f.protection == undefined || f.protection == "strict",
        )
          ? tokenDependencies
          : []),
        ...config.facts
          .filter((f) => f.network == undefined && !f.local)
          .map((fact) => {
            return {
              name: fact.name,
              ...(config.domain && { domain: config.domain }),
              ...(config.service && { service: config.service }),
              procedure: "fact",
            };
          }),
      ];
    }
    case "view-store":
      return [groupsFactProcedure];
    default:
      return config.testing.dependencies;
  }
};

const writeConfig = ({
  config,
  computeUrlId,
  localNetwork,
  localCoreNetwork,
  workingDir,
}) => {
  const newConfigPath = path.resolve(workingDir, "config.json");
  if (!config.testing) config.testing = {};
  if (!config.testing.dependencies) config.testing.dependencies = [];

  const { dependencies: resolved, events } = resolveTransientInfo(
    addDefaultDependencies({ config, localNetwork, localCoreNetwork }),
  );
  const dependencies = realOverStandIn(resolved);
  const adjustedDependencies = dependencies.map((dependency) =>
    standIn(dependency, { localNetwork, localCoreNetwork }),
  );

  // A stated stand-in has to be the one thing at its host. It is not when it
  // gave way to the procedure itself, or when the build adds a different
  // stand-in there, which would replace it. Either way its mocks would answer
  // nothing, so that is said instead.
  const unread = config.testing.dependencies.findIndex((stated) => {
    if (!stated.mocks) return false;
    const own = adjustedDependencies[dependencies.indexOf(stated)];
    return (
      !own ||
      adjustedDependencies.some(
        (other) =>
          other.host == own.host &&
          JSON.stringify(other) != JSON.stringify(own),
      )
    );
  });
  if (unread >= 0)
    throw new Error(
      `testing.dependencies[${unread}] is not read: the build itself runs or stands in for the same thing, so these mocks would answer nothing.`,
    );

  config.testing = {
    ...config.testing,
    dependencies: adjustedDependencies,
    topics: topicsForDependencies(config, events),
    // The gateway suite sends each command a payload that passes validation.
    ...(config.procedure == "command-gateway" && {
      payloads: examplePayloads(config),
    }),
  };

  delete config.testing.events;

  fs.writeFileSync(newConfigPath, JSON.stringify(config));
};

const writePackage = ({ config, baseConfig, workingDir }) => {
  const dependencies = {
    ...baseConfig.dependencies,
    ...(config.dependencies || {}),
  };
  const devDependencies = {
    ...baseConfig.devDependencies,
    ...config.devDependencies,
  };

  for (const key in dependencies) {
    if (key in devDependencies) delete devDependencies[key];
  }

  const packageJson = {
    type: "module",
    main: "index.js",
    scripts: {
      start: "node index.js",
      "test:unit": "mocha --recursive test/unit",
      "test:base-unit": "mocha --recursive base_test/unit",
      "test:base-integration":
        "mocha --recursive base_test/integration --timeout 40000",
      "test:integration": "mocha --recursive test/integration --timeout 40000",
    },
    dependencies,
    devDependencies,
  };

  const packagePath = path.resolve(workingDir, "package.json");
  fs.writeFileSync(packagePath, JSON.stringify(packageJson));
};

const configure = async (workingDir, configFn, env, strict) => {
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
    const baseConfig = (
      await import(baseConfigPath, { with: { type: "json" } })
    ).default;

    writePackage({ config, baseConfig, workingDir });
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

    const dnsZone = config.dnsZone || blossmConfig.vendors.cloud.gcp.dnsZone;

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

    const dependencyKeyEnvironmentVariables =
      envDependencyKeyEnvironmentVariables({ env, config: blossmConfig });

    const rolesBucket = envRolesBucket({ env, config: blossmConfig });
    const secretBucket = envSecretsBucket({ env, config: blossmConfig });
    const publicKeyUrl = envPublicKeyUrl({ env, config: blossmConfig });

    const redisHost = envRedisHost({ env, config: blossmConfig });
    const redisPort = envRedisPort({ env, config: blossmConfig });

    const secretBucketKeyLocation = secretsRing.location;
    const secretBucketKeyRing = secretsRing.name;

    const containerRegistery =
      registry({ env, config: blossmConfig }) || `us.gcr.io/${project}`;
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
      redisHost,
      redisPort,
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
        strict && store == "postgres"
          ? postgresConnection({
              env,
              config: blossmConfig,
              store: storeKey(procedure),
            })
          : undefined,
      // A procedure may name its own runtime identity in blossm.yaml.
      cloudRun: cloudRun({ env, config: blossmConfig, procedure: config }),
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

export default async ({
  scriptDir,
  workingDir,
  path: sourcePath,
  env,
  dry,
  configFn,
}) => {
  await copyTemplate(__dirname, workingDir);
  await copyScript(scriptDir, workingDir);
  // A selected store may replace parts of the default entrypoint. Its files
  // live beside the default at `<procedure>/<store>/deploy/src`. Each kind
  // of store is selected on its own, and no other procedure has one.
  const kind = storeKind(
    rootDir.config(),
    path.basename(path.resolve(scriptDir, "..")).replaceAll("_", "-"),
  );
  const overlay = kind && path.resolve(scriptDir, "..", kind, "deploy/src");
  if (overlay && fs.existsSync(overlay)) await fs.copy(overlay, workingDir);
  await copySource(sourcePath, workingDir);
  // A domain's role file sits beside its gateways' folders. A gateway's
  // build uploads it, see write_build/steps/upload_roles.js.
  const roles = path.resolve(process.cwd(), sourcePath, "..", "roles.yaml");
  if (fs.existsSync(roles))
    await fs.copy(roles, path.resolve(workingDir, "roles.yaml"));
  await configure(workingDir, configFn, env, !dry);
};
