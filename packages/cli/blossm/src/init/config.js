import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import {
  identities,
  names,
  serviceAccount,
} from "@blossm/gcp-project-contract";

// The config.yaml `blossm init` writes: one environment of one network, on
// the one profile a project is set up for. The build identity is named, each
// procedure names its own runtime identity in its blossm.yaml, images go to
// Artifact Registry, both stores are PostgreSQL and there is no VPC connector.
//
// The fixed names come from @blossm/gcp-project-contract. The names a
// project chooses for itself are first said here, and config.yaml is where
// everything else reads them from: the DNS zone, the Cloud SQL instance, and
// each store's database, login and password secret.
//
// Three things cannot be known here and are left empty: the project's
// number, what project setup is to make the project with, and for a network
// built around another's core, the root of the key that core gives it.

const store = ({ key, project, region, env, database, secret }) =>
  `  ${key}:
    postgres:
      connections:
        ${env}:
          database: ${database}
          user: ${database}_runtime
          max: 2
          cloudSqlInstance: ${project}:${region}:blossm-pg
          # Bound by Cloud Run as the password. The value is never read by
          # the CLI. A new secret's first version is 1: pin another here if
          # the password is ever changed.
          passwordSecret:
            name: ${secret}
            version: "1"
`;

const satellite = ({ env, coreNetwork, coreRegistry }) => `
# The network whose core this one is built around. Its sessions, accounts
# and roles are the core's, reached through the core's gateways.
core:
  network: ${coreNetwork}
  # Where a build pulls the core's images from. The core's owner grants this
  # project's build identity leave to read it.
  registries:
    ${env}: ${coreRegistry}

# The key this network's services call the core with. The core gives the
# root when it registers this network: write it here. Store the secret that
# comes with it under secretName with \`blossm secret create\`. The secret is
# never written here.
dependencies:
  ${coreNetwork}:
    keys:
      ${env}:
        root:
        secretName: core-node-key
`;

export default ({
  network,
  kind,
  project,
  region,
  env,
  coreNetwork,
  coreRegistry,
}) => {
  const prefix = environmentPrefix(env);
  const domain = `${prefix}${network}`;
  return `# Read by the Blossm CLI. Written by \`blossm init\` for the ${env}
# environment of ${
    kind == "satellite"
      ? "a network built around another network's core"
      : "a network that is its own core"
  }.
network: ${network}
${kind == "satellite" ? satellite({ env, coreNetwork, coreRegistry }) : ""}
# Snapshots are taken on this schedule: once a day at 5 am.
blockSchedule: "0 5 * * *"

# The hostname prefix of each environment: ${env} is ${domain}.
# A network and the core it is built around use the same prefixes.
environmentPrefixes:
  ${env}: "${prefix}"

vendors:
  cloud:
    gcp:
      projects:
        ${env}: ${project}
      # The project's number, used for the addresses of its services. It is
      # not known until the project is made: write it here then.
      computeUrlIds:
        ${env}:
      # The Cloud DNS managed zone of ${domain}.
      dnsZone: ${domain.replaceAll(".", "-")}
      registries:
        ${env}: ${region}-docker.pkg.dev/${project}/${names.repository}
      # Runs every build. No procedure runs as it: each names the identity
      # it alone runs as with runtimeServiceAccounts in its blossm.yaml.
      buildServiceAccounts:
        ${env}: ${serviceAccount(identities.build, project)}
      # No VPC connector.
      vpcConnectors:
        ${env}: null
      # With no connector, services reach each other over the internet.
      # Every service but a gateway still requires an authenticated caller.
      ingress:
        ${env}: all
      # The most and the fewest instances of each service.
      maxInstances:
        ${env}: 1
      minInstances:
        ${env}: 0
      secretsBuckets:
        ${env}: ${names.secretsBucket(project)}
      rolesBuckets:
        ${env}: ${names.rolesBucket(project)}
      defaults:
        region: ${region}
        timeout: 120s
        memory: 512Mi
      # What the project is to be made with. Nothing reads this yet: it is
      # kept for project setup. Nothing here is a secret, and no size is
      # chosen for you: the database is most of what an idle project costs.
      projectSetup:
        ${env}:
          # organizations/<id> or folders/<id>
          parent:
          billingAccount:
          cloudSql:
            # Whole cores.
            cpu:
            # Such as 7680MiB.
            memory:
            # zonal or regional
            availability:
            # In GB.
            storageSize:
            # HH:MM, UTC.
            backupStartTime:
  # Every event store shares one database, each under its own name there.
${store({ key: "eventStore", project, region, env, database: "blossm", secret: "blossm-postgres-password" })}  # Views are kept apart from events: a database, a login and a password of
  # their own on the same instance.
${store({ key: "viewStore", project, region, env, database: "blossm_views", secret: "blossm-views-postgres-password" })}
defaults:
  eventStore: postgres
  viewStore: postgres
  cloud: gcp

# The environment the CLI uses when no flag names one.
defaultEnv: ${env}
`;
};
