import path from "path";
import { runner } from "@blossm/robo-say";
import { isIPv4 } from "node:net";

import {
  accountName,
  repositoryOf,
  serviceNetwork,
  serviceNetworkingOf,
} from "@blossm/gcp-project-contract";

// Reads and validates the deployment profile in config.yaml. There is one
// profile: a named build identity, an Artifact Registry repository and a
// runtime identity of each procedure's own. Nothing stands in for one that is left out. Invalid
// values throw here, before a build description is written or submitted.
const fail = (path, expectation, file = "config.yaml") => {
  throw new Error(`${file} ${path} must be ${expectation}.`);
};

export const backends = ["mongodb", "postgres"];
// The procedures that keep data, and where config.yaml names each one's
// backend and its connections.
const storeKeys = { "event-store": "eventStore", "view-store": "viewStore" };

export const storeKey = (procedure) => storeKeys[procedure];

// The backend a procedure keeps its data in, or nothing for a procedure
// that keeps none.
export const storeKind = (config, procedure) => {
  const key = storeKey(procedure);
  if (!key) return undefined;
  const kind = config.defaults?.[key] ?? "mongodb";
  if (!backends.includes(kind))
    fail(`defaults.${key}`, `one of ${backends.join(", ")}`);
  return kind;
};

export const eventStoreKind = (config) => storeKind(config, "event-store");
export const viewStoreKind = (config) => storeKind(config, "view-store");

// A store on MongoDB reads its user, host and protocol from here. Said
// plainly where it is missing, since MongoDB is what an unset default means.
export const mongodbConfigured = ({ config, procedure }) => {
  const key = storeKey(procedure);
  const settings = config.vendors?.[key]?.mongodb;
  if (settings == null || typeof settings != "object")
    fail(
      `vendors.${key}.mongodb`,
      `configured to deploy a MongoDB ${stores[key]}, or defaults.${key} set to postgres`,
    );
};

const identifier = /^[a-z_][a-z0-9_]{0,62}$/;
// A service account that was made: its name, as Google takes one, at its
// project. A project's default accounts are not of this shape, and nothing
// builds or runs as one.
const serviceAccount = new RegExp(
  `^${accountName.source.slice(1, -1)}@[a-z0-9.-]+\\.iam\\.gserviceaccount\\.com$`,
);
const ingresses = ["all", "internal", "internal-and-cloud-load-balancing"];

// The password is never read here. Cloud Run binds the named Secret Manager
// version into the service at deployment.
// `store` is the vendor it is configured under: each kind of store names its
// own database, login and password.
const stores = { eventStore: "event store", viewStore: "view store" };

export const postgresConnection = ({ env, config, store = "eventStore" }) => {
  if (!Object.hasOwn(stores, store))
    throw new Error(`No kind of store is configured under vendors.${store}.`);
  const path = `vendors.${store}.postgres.connections.${env}`;
  const connection = config.vendors?.[store]?.postgres?.connections?.[env];
  if (connection == null || typeof connection != "object")
    fail(path, `configured to deploy a PostgreSQL ${stores[store]}`);
  const { database, user, max, cloudSqlInstance, passwordSecret } = connection;
  for (const [key, value] of Object.entries({ database, user }))
    if (typeof value != "string" || !identifier.test(value))
      fail(`${path}.${key}`, "a lowercase PostgreSQL identifier");
  if (!Number.isSafeInteger(max) || max < 1)
    fail(`${path}.max`, "a positive integer");
  if (
    typeof cloudSqlInstance != "string" ||
    !/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/.test(cloudSqlInstance)
  )
    fail(`${path}.cloudSqlInstance`, "project:region:instance");
  const name = passwordSecret?.name;
  const version = passwordSecret?.version;
  if (typeof name != "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(name))
    fail(`${path}.passwordSecret.name`, "a Secret Manager secret name");
  if (!/^[1-9][0-9]*$/.test(`${version}`))
    fail(`${path}.passwordSecret.version`, "a pinned numeric version");
  return {
    database,
    user,
    max,
    cloudSqlInstance,
    passwordSecret: `${name}:${version}`,
  };
};

const optional = (config, key, env, valid, expectation) => {
  const value = config.vendors.cloud.gcp[key]?.[env];
  if (value != undefined && !valid(value))
    fail(`vendors.cloud.gcp.${key}.${env}`, expectation);
  return value ?? undefined;
};

const account = (value) =>
  typeof value == "string" && serviceAccount.test(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const concurrencyLimit = (value) =>
  Number.isSafeInteger(value) && value >= 1 && value <= 1000;

export const noLegacyDnsZone = (config) => {
  if (Object.hasOwn(config?.vendors?.cloud?.gcp ?? {}, "dnsZone"))
    throw new Error(
      "config.yaml vendors.cloud.gcp.dnsZone must be replaced with vendors.cloud.gcp.dnsZones.<env>.",
    );
};

export const dnsZoneOf = ({ env, config, procedure }) => {
  noLegacyDnsZone(config);
  return procedure?.dnsZone || config?.vendors?.cloud?.gcp?.dnsZones?.[env];
};
// What Cloud Run accepts: a fraction of a CPU from 0.08, or 1, 2, 4, 6 or 8.
const cpus = (value) =>
  typeof value == "number" &&
  ((value >= 0.08 && value < 1) || [1, 2, 4, 6, 8].includes(value));

// What the profile cannot be without.
const required = (config, key, env, valid, expectation) => {
  const value = config.vendors.cloud.gcp[key]?.[env];
  if (!valid(value)) fail(`vendors.cloud.gcp.${key}.${env}`, expectation);
  return value;
};

export const registry = ({ env, config }) =>
  required(
    config,
    "registries",
    env,
    repositoryOf,
    "an Artifact Registry path, <location>-docker.pkg.dev/<project>/<repository>",
  );

export const buildServiceAccount = ({ env, config }) =>
  required(
    config,
    "buildServiceAccounts",
    env,
    account,
    "the email of the service account builds run as",
  );

// A procedure's blossm.yaml names the identity it alone runs as, per
// environment. The map must be whole and valid, and must name the
// environment being deployed: config.yaml has no account for procedures to
// share.
//
// A `vendors.cloud.gcp.runtimeServiceAccounts` in config.yaml would read as
// the account every procedure runs as, and none does: it is refused, here
// for a deployment, for `blossm <procedure> execute` and for the project
// check alike.
export const noSharedRuntimeAccount = (config) => {
  if (
    Object.hasOwn(config?.vendors?.cloud?.gcp ?? {}, "runtimeServiceAccounts")
  )
    throw new Error(
      "config.yaml vendors.cloud.gcp.runtimeServiceAccounts must be removed: no procedure runs as an account config.yaml names. Each names the one it alone runs as under runtimeServiceAccounts in its own blossm.yaml.",
    );
};
export const runtimeAccount = ({ env, config, procedure }) => {
  noSharedRuntimeAccount(config);
  const accounts = procedure.runtimeServiceAccounts;
  const path = "runtimeServiceAccounts";
  const entries =
    accounts != null && typeof accounts == "object" && !Array.isArray(accounts)
      ? Object.entries(accounts)
      : [];
  if (!entries.length)
    fail(path, "a map of environment to service account email", "blossm.yaml");
  for (const [key, value] of entries)
    if (!account(value))
      fail(`${path}.${key}`, "a service account email", "blossm.yaml");
  if (!Object.hasOwn(accounts, env))
    fail(
      `${path}.${env}`,
      "the email of the service account this procedure alone runs as",
      "blossm.yaml",
    );
  return accounts[env];
};

// And it is its alone across the workspace: what a build gives one
// procedure's identity, such as the reading of the cache's secrets, every
// procedure that ran as it would hold too. `procedures` is every procedure
// of the workspace at `root` with its file, as `procedureConfigs` gives
// them. The two are named by where they are, and the account is not said.
export const ownRuntimeAccounts = ({ env, root, procedures }) => {
  const named = new Map();
  for (const { config, file } of procedures) {
    const account = config.runtimeServiceAccounts?.[env];
    if (typeof account != "string") continue;
    const at = path.relative(root, path.dirname(file)) || ".";
    if (named.has(account))
      throw new Error(
        `${named.get(account)} and ${at} name the same runtime service account for ${env}. Each procedure names the one it alone runs as under runtimeServiceAccounts in its own blossm.yaml.`,
      );
    named.set(account, at);
  }
};

const resourceName = /^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/;

// A procedure's blossm.yaml may send its private traffic into a VPC network,
// per environment, to reach something with no public address. Like the
// identity above, a configured map must be complete and valid.
const procedureNetwork = ({ env, procedure }) => {
  if (!Object.hasOwn(procedure, "vpcEgress")) return undefined;
  const networks = procedure.vpcEgress;
  const path = "vpcEgress";
  const entries =
    networks != null && typeof networks == "object" && !Array.isArray(networks)
      ? Object.entries(networks)
      : [];
  if (!entries.length)
    fail(path, "a map of environment to network and subnet", "blossm.yaml");
  for (const [key, value] of entries)
    for (const part of ["network", "subnet"])
      if (typeof value?.[part] != "string" || !resourceName.test(value[part]))
        fail(`${path}.${key}.${part}`, "a resource name", "blossm.yaml");
  if (!Object.hasOwn(networks, env)) return undefined;
  const { network, subnet } = networks[env];
  return { network, subnet };
};

// The shared load balancer public gateways sit behind, when one is configured.
// All four parts are needed: a partial entry fails instead of deploying a
// gateway that is reachable around its protections.
const loadBalancer = ({ env, config }) => {
  const path = `vendors.cloud.gcp.loadBalancers.${env}`;
  const value = config.vendors.cloud.gcp.loadBalancers?.[env];
  if (value == undefined) return undefined;
  if (typeof value != "object") fail(path, "a load balancer definition");
  for (const key of ["urlMap", "certificateMap", "securityPolicy"])
    if (typeof value[key] != "string" || !resourceName.test(value[key]))
      fail(`${path}.${key}`, "a resource name");
  if (!isIPv4(value.address)) fail(`${path}.address`, "an IPv4 address");
  const { urlMap, certificateMap, securityPolicy, address } = value;
  return { urlMap, certificateMap, securityPolicy, address };
};

// What config.yaml once said and no longer may: a VPC connector, which no
// service is attached through, and where a cache is, which a service now
// reads from the two secrets `blossm project setup` writes. Either would
// read as still in force, so each is refused wherever it is, whatever it
// says.
export const noLegacyNetworking = (config) => {
  if (Object.hasOwn(config?.vendors?.cloud?.gcp ?? {}, "vpcConnectors"))
    throw new Error(
      "config.yaml vendors.cloud.gcp.vpcConnectors must be removed: no service is attached through a VPC connector. A service reaches the cache over Direct VPC, with projectSetup.<env>.serviceNetworking.redis.",
    );
  if (Object.hasOwn(config?.vendors ?? {}, "cache"))
    throw new Error(
      `config.yaml vendors.cache must be removed: a service is told where the cache is by the secrets ${runner} project setup writes, with vendors.cloud.gcp.projectSetup.<env>.serviceNetworking.redis.`,
    );
};

// The variables a service is told of the cache with, and the two it once
// was: none is a procedure's to set.
const reserved = [
  ...Object.values(serviceNetwork.redis.env),
  "REDIS_HOST",
  "REDIS_PORT",
];
export const reservedVariables = (maps) => {
  for (const [key, map] of Object.entries(maps))
    for (const name of reserved)
      if (map && Object.hasOwn(map, name))
        throw new Error(
          `blossm.yaml ${key} must not set ${name}: a deployment sets what a service is told of the cache.`,
        );
};

// Cloud Run options. An undefined entry lets the deploy step keep Cloud
// Run's own default. `redis` is whether the service is attached to the
// cache: the switch is on, the procedure is of a kind that uses it, and it
// names no network of its own, which always wins. `egress` is the same of
// fixed outbound. A service on the services' network is in the region
// setup made it in, the default one, and nowhere else: a procedure that
// says another is refused, named by `at`, where it is.
// `procedure` is the parsed blossm.yaml of the procedure being deployed.
export const cloudRun = ({
  env,
  config,
  procedure = {},
  at = "this procedure",
}) => {
  noLegacyNetworking(config);
  const vpcNetwork = procedureNetwork({ env, procedure });
  const switches = serviceNetworkingOf(config, env);
  const redis =
    !vpcNetwork &&
    switches?.redis === true &&
    serviceNetwork.redis.consumers.includes(procedure.procedure);
  const egress =
    !vpcNetwork &&
    switches?.fixedEgress === true &&
    serviceNetwork.egress.kinds.includes(procedure.procedure);
  const region = config.vendors?.cloud?.gcp?.defaults?.region;
  if (
    (redis || egress) &&
    procedure.region !== undefined &&
    procedure.region !== region
  )
    throw new Error(
      `${at}: blossm.yaml region must be left out, or be the default region of config.yaml: the services' network is made there alone, and this procedure would be deployed onto it.`,
    );
  const maxInstances = optional(
    config,
    "maxInstances",
    env,
    count,
    "a whole number",
  );
  const minInstances = optional(
    config,
    "minInstances",
    env,
    count,
    "a whole number",
  );
  if (maxInstances === 0)
    fail(`vendors.cloud.gcp.maxInstances.${env}`, "at least 1");
  if (minInstances > maxInstances)
    fail(
      `vendors.cloud.gcp.minInstances.${env}`,
      "no greater than maxInstances",
    );
  const concurrency = procedure.concurrency;
  if (concurrency != undefined && !concurrencyLimit(concurrency))
    fail("concurrency", "an integer between 1 and 1000", "blossm.yaml");
  return {
    serviceAccount: runtimeAccount({ env, config, procedure }),
    vpcNetwork,
    redis,
    egress,
    // The three states of a service and the cache: attached (`redis`),
    // detached where config.yaml has the switches and it is not attached
    // (`redisDetached`), and neither where config.yaml has no switches,
    // which says nothing of the cache at all.
    redisDetached: !!switches && !redis,
    ingress: optional(
      config,
      "ingress",
      env,
      (value) => ingresses.includes(value),
      `one of ${ingresses.join(", ")}`,
    ),
    maxInstances,
    minInstances,
    ...(concurrency != undefined && { concurrency }),
    cpu: optional(
      config,
      "cpu",
      env,
      cpus,
      "a fraction of a CPU from 0.08, or 1, 2, 4, 6 or 8",
    ),
    loadBalancer: loadBalancer({ env, config }),
  };
};

// How long a procedure's service is given: its own timeout, or else the
// one config.yaml gives its kind, or every kind.
export const configTimeout = ({ config, blossmConfig }) => {
  if (config.timeout) return config.timeout;
  const defaults = blossmConfig?.vendors?.cloud?.gcp?.defaults;
  return defaults?.timeoutOverrides?.[config.procedure] || defaults?.timeout;
};
