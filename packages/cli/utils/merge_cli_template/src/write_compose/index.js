import fs from "fs-extra";
import yaml from "yaml";
import path from "path";

import mainService from "./main_service.js";
import procedureServices from "./procedure_services.js";
import databaseService from "./database_service.js";
import postgresService, {
  postgresServiceKey,
  postgresReady,
  onPostgres,
} from "./postgres_service.js";
import databaseName from "../database_name.js";

const databaseServiceKey = "db";

export default ({
  config,
  workingDir,
  procedure,
  publicKeyUrl,
  operationHash,
  operationName,
  port,
  mainContainerName,
  network,
  context,
  env,
  host,
  service,
  coreNetwork,
  localCoreNetwork,
  project,
  region,
  containerRegistery,
  baseContainerRegistery,
  domain,
  name,
  secretBucketKeyLocation,
  secretBucketKeyRing,
  secretBucket,
  rolesBucket,
  envVars,
  devEnvVars,
  dependencyKeyEnvironmentVariables,
  eventStore,
  viewStore,
}) => {
  const mongodbUser = "tester";
  const mongodbUserPassword = "password";
  const mongodbProtocol = "mongodb";
  const mongodbHost = "mongodb";
  const mongodbAdminDatabase = "admin";

  // PostgreSQL event stores and opt-in postgres procedures use their own fixture.
  const stores = [
    { procedure, service, domain, context, name, postgres: config.postgres },
    ...config.testing.dependencies,
  ];
  const selected = { eventStore, viewStore };
  const databases = [
    ...new Set(
      stores
        .filter((store) => !onPostgres(store, selected))
        .map(databaseName)
        .filter(Boolean),
    ),
  ];

  const serviceName = `${region}-${operationName}-${operationHash}`;

  const _procedureServices = procedureServices({
    config,
    databaseServiceKey,
    project,
    port,
    env,
    network,
    host,
    context,
    region,
    coreNetwork,
    localCoreNetwork,
    operationHash,
    containerRegistery,
    baseContainerRegistery,
    secretBucket,
    secretBucketKeyLocation,
    secretBucketKeyRing,
    mongodbUser,
    mongodbUserPassword,
    mongodbHost,
    mongodbProtocol,
    dependencyKeyEnvironmentVariables,
    eventStore,
    viewStore,
  });

  // The fixture exists when the main procedure or any dependency waits for
  // it; a dependency's own configuration can opt in, which only its generated
  // service shows.
  const usesPostgres =
    onPostgres({ procedure, postgres: config.postgres }, selected) ||
    Object.values(_procedureServices).some(
      ({ depends_on }) => depends_on?.[postgresServiceKey],
    );

  const main = mainService({
    procedure,
    postgres: config.postgres,
    operationHash,
    port,
    mainContainerName,
    publicKeyUrl,
    context,
    network,
    host,
    serviceName,
    service,
    project,
    region,
    containerRegistery,
    domain,
    localCoreNetwork,
    name,
    secretBucket,
    rolesBucket,
    secretBucketKeyLocation,
    secretBucketKeyRing,
    mongodbUser,
    mongodbHost,
    mongodbUserPassword,
    mongodbProtocol,
    envVars,
    devEnvVars,
    dependencyKeyEnvironmentVariables,
    eventStore,
    viewStore,
  });

  const dependsOn = [
    ...(databases.length ? [databaseServiceKey] : []),
    ...Object.keys(_procedureServices),
  ].filter((value, index, self) => self.indexOf(value) === index);

  const compose = {
    version: "3",
    services: {
      main: {
        ...main,
        // Only a main PostgreSQL store connects at startup, so it alone
        // waits for the fixture to accept connections.
        depends_on: onPostgres(
          { procedure, postgres: config.postgres },
          selected,
        )
          ? {
              ...Object.fromEntries(
                dependsOn.map((key) => [key, { condition: "service_started" }]),
              ),
              ...postgresReady,
            }
          : dependsOn,
      },
      ..._procedureServices,
      ...(databases.length > 0 && {
        [databaseServiceKey]: databaseService({
          adminDatabase: mongodbAdminDatabase,
          databases,
          user: mongodbUser,
          userPassword: mongodbUserPassword,
        }),
      }),
      ...(usesPostgres && { [postgresServiceKey]: postgresService() }),
    },
    networks: {
      default: {
        external: {
          name: "cloudbuild",
        },
      },
    },
  };

  const composePath = path.resolve(workingDir, "docker-compose.yaml");
  fs.writeFileSync(composePath, yaml.stringify(compose));
};
