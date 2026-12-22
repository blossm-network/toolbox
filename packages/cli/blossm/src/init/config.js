import {
  identities,
  names,
  serviceAccount,
} from "@blossm/gcp-project-contract";
import { runner } from "@blossm/robo-say";

// The config.yaml `blossm init` writes: one environment of one network, on
// the one profile a project is set up for. The build identity is named, each
// procedure names its own runtime identity in its blossm.yaml, images go to
// Artifact Registry, both stores are PostgreSQL and there is no VPC connector.
//
// Every name comes from @blossm/gcp-project-contract, which project setup
// makes the project from too: this only writes them down. config.yaml is
// where a deployment reads them from.
//
// Three things cannot be known here and are left empty: the project's
// number, what project setup is to make the project with, and for a network
// built around another's core, the root of the key that core gives it.

const store = ({ key, project, region, env }) => {
  const { database, user, passwordSecret } = names.stores[key];
  return `  ${key}:
    postgres:
      connections:
        ${env}:
          database: ${database}
          user: ${user}
          max: 2
          cloudSqlInstance: ${names.sqlConnection(project, region)}
          # Bound by Cloud Run as the password. The value is never read by
          # the CLI. A new secret's first version is 1: pin another here if
          # the password is ever changed.
          passwordSecret:
            name: ${passwordSecret}
            version: "1"
`;
};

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
# comes with it under secretName with
# \`${runner} secret create\`. The secret is never
# written here.
dependencies:
  ${coreNetwork}:
    keys:
      ${env}:
        root:
        secretName: ${names.nodeSecret}
`;

export default ({
  network,
  kind,
  project,
  region,
  env,
  environmentPrefix: prefix,
  coreNetwork,
  coreRegistry,
}) => {
  const domain = `${prefix}${network}`;
  return `# Read by the Blossm CLI. Written by
# \`${runner} init\` for the ${env}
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
      # not known until the project is made:
      # \`${runner} project setup\` writes it here then.
      computeUrlIds:
        ${env}:
      # The Cloud DNS managed zone of ${domain}.
      dnsZones:
        ${env}: ${names.dnsZone(domain)}
      registries:
        ${env}: ${names.registry(region, project)}
      # Runs every build. No procedure runs as it: each names the identity
      # it alone runs as with runtimeServiceAccounts in its blossm.yaml.
      buildServiceAccounts:
        ${env}: ${serviceAccount(identities.build, project)}
      # Services reach each other over the internet. Every service but a
      # gateway still requires an authenticated caller.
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
      # What the project is to be made with. Where a store is kept in
      # PostgreSQL, \`${runner} project setup\` makes the
      # database instance with these choices and
      # \`${runner} project check\` compares it with them.
      # No size is chosen for you: the database is most of what an idle
      # project costs.
      # What the project is under and the account that pays for it are
      # given to \`${runner} project check\` and
      # \`${runner} project setup\` when they are run,
      # with --parent and --billing-account, and are not written here.
      projectSetup:
        ${env}:
          cloudSql:
            # Whole cores.
            cpu:
            # Such as 3840MiB.
            memory:
            # zonal or regional
            availability:
            # In GB.
            storageSize:
            # HH:MM, UTC.
            backupStartTime:
  # Every event store shares one database, each under its own name there.
${store({ key: "eventStore", project, region, env })}  # Views are kept apart from events: a database, a login and a password of
  # their own on the same instance.
${store({ key: "viewStore", project, region, env })}
defaults:
  eventStore: postgres
  viewStore: postgres
  cloud: gcp

# The environment the CLI uses when no flag names one.
defaultEnv: ${env}
`;
};
