import databaseName from "../database_name.js";
import { localPostgresEnv } from "./postgres_service.js";

export default ({
  procedure,
  postgres,
  operationHash,
  port,
  publicKeyUrl,
  mainContainerName,
  network,
  localCoreNetwork,
  context,
  host,
  service,
  project,
  region,
  containerRegistery,
  dependencyKeyEnvironmentVariables,
  domain,
  name,
  serviceName,
  secretBucket,
  rolesBucket,
  secretBucketKeyLocation,
  secretBucketKeyRing,
  mongodbUser,
  mongodbUserPassword,
  mongodbHost,
  mongodbProtocol,
  envVars,
  devEnvVars,
  eventStore,
  viewStore,
}) => {
  const common = {
    container_name: mainContainerName,
    ports: [`${port}`],
    environment: {
      PORT: `${port}`,
      NODE_ENV: "local",
      NETWORK: network,
      CORE_NETWORK: localCoreNetwork,
      HOST: host,
      PROCEDURE: procedure,
      OPERATION_HASH: operationHash,
      SERVICE_NAME: serviceName,
      ...dependencyKeyEnvironmentVariables,
      GCP_PROJECT: project,
      GCP_REGION: region,
      GCP_SECRET_BUCKET: secretBucket,
      // A gateway reads the roles its routes check from this bucket.
      GCP_ROLES_BUCKET: rolesBucket,
      GCP_KMS_SECRET_BUCKET_KEY_LOCATION: secretBucketKeyLocation,
      GCP_KMS_SECRET_BUCKET_KEY_RING: secretBucketKeyRing,
      ...envVars,
      ...devEnvVars,
    },
  };

  const commonDatabaseEnv = {
    MONGODB_USER: mongodbUser,
    MONGODB_HOST: mongodbHost,
    MONGODB_USER_PASSWORD: mongodbUserPassword,
    MONGODB_DATABASE: databaseName({
      procedure,
      service,
      domain,
      context,
      name,
    }),
    MONGODB_PROTOCOL: mongodbProtocol,
  };

  const commonImagePrefix = `${containerRegistery}/${procedure}`;

  switch (procedure) {
    case "view-store":
      return {
        image: `${commonImagePrefix}${
          context ? `.${context}` : ""
        }.${name}:latest`,
        ...common,
        environment: {
          NAME: name,
          ...(context && { CONTEXT: context }),
          ...common.environment,
          ...(viewStore == "postgres"
            ? localPostgresEnv(databaseName({ procedure, context, name }))
            : commonDatabaseEnv),
        },
      };
    case "view-composite":
      return {
        image: `${commonImagePrefix}${
          context ? `.${context}` : ""
        }.${name}:latest`,
        ...common,
        environment: {
          NAME: name,
          ...(context && { CONTEXT: context }),
          ...common.environment,
        },
      };
    case "event-store":
      return {
        image: `${commonImagePrefix}.${service}.${domain}:latest`,
        ...common,
        environment: {
          ...common.environment,
          ...(eventStore == "postgres"
            ? localPostgresEnv(databaseName({ procedure, service, domain }))
            : commonDatabaseEnv),
          DOMAIN: domain,
          SERVICE: service,
        },
      };
    case "command":
      return {
        image: `${commonImagePrefix}.${service}.${domain}.${name}:latest`,
        ...common,
        environment: {
          ...common.environment,
          ...(postgres ? localPostgresEnv("public") : {}),
          NAME: name,
          DOMAIN: domain,
          SERVICE: service,
        },
      };
    case "projection":
      return {
        image: `${commonImagePrefix}${
          context ? `.${context}` : ""
        }.${name}:latest`,
        ...common,
        environment: {
          ...common.environment,
          ...commonDatabaseEnv,
          NAME: name,
          ...(context && { CONTEXT: context }),
        },
      };
    case "job":
    case "fact":
      return {
        image: `${commonImagePrefix}${service ? `.${service}` : ""}${
          domain ? `.${domain}` : ""
        }.${name}:latest`,
        ...common,
        environment: {
          ...common.environment,
          NAME: name,
          ...(domain && { DOMAIN: domain }),
          ...(service && { SERVICE: service }),
        },
      };
    case "command-gateway":
      return {
        image: `${commonImagePrefix}.${service}.${domain}:latest`,
        ...common,
        environment: {
          ...common.environment,
          PUBLIC_KEY_URL: publicKeyUrl,
          DOMAIN: domain,
          SERVICE: service,
        },
      };
    case "view-gateway":
      return {
        image: `${commonImagePrefix}${context ? `.${context}` : ""}:latest`,
        ...common,
        environment: {
          ...common.environment,
          ...(context && { CONTEXT: context }),
          PUBLIC_KEY_URL: publicKeyUrl,
        },
      };
    case "fact-gateway":
      return {
        image: `${commonImagePrefix}${service ? `.${service}` : ""}${
          domain ? `.${domain}` : ""
        }:latest`,
        ...common,
        environment: {
          ...common.environment,
          ...(postgres ? localPostgresEnv("public") : {}),
          PUBLIC_KEY_URL: publicKeyUrl,
          // The gateway names each fact it calls by these, as it does deployed.
          ...(domain && { DOMAIN: domain }),
          ...(service && { SERVICE: service }),
        },
      };
  }
};
