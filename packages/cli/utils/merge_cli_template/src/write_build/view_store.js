import databaseName from "../database_name.js";
import { postgresBindings, postgresRun } from "./postgres_runtime.js";
import runtimeIdentity from "./steps/runtime_identity.js";
import addIamPolicyBinding from "./steps/add_iam_policy_binding.js";
import yarnInstall from "./steps/yarn_install.js";
import unitTests from "./steps/unit_tests.js";
import baseUnitTests from "./steps/base_unit_tests.js";
import buildImage from "./steps/build_image.js";
import dockerComposeUp from "./steps/docker_compose_up.js";
import dockerComposeProcesses from "./steps/docker_compose_processes.js";
import integrationTests from "./steps/integration_tests.js";
import baseIntegrationTests from "./steps/base_integration_tests.js";
import scheduleJob from "./steps/schedule_job.js";
import dockerComposeLogs from "./steps/docker_compose_logs.js";
import dockerPush from "./steps/docker_push.js";
import deployRun from "./steps/deploy_run.js";
// import startDnsTransaction from "./steps/start_dns_transaction.js";
// import addDnsTransaction from "./steps/add_dns_transaction.js";
// import executeDnsTransaction from "./steps/execute_dns_transaction.js";
// import abortDnsTransaction from "./steps/abort_dns_transaction.js";
// import mapDomain from "./steps/map_domain.js";
import writeEnv from "./steps/write_env.js";
import createQueue from "./steps/create_queue.js";
import updateQueue from "./steps/update_queue.js";

export default ({
  cloudRun,
  postgres,
  region,
  name,
  project,
  network,
  context,
  bootstrapContext,
  timeout,
  memory,
  envUriSpecifier,
  containerRegistery,
  mainContainerName,
  coreNetwork,
  localCoreNetwork,
  localNetwork,
  // dnsZone,
  procedure,
  computeUrlId,
  operationHash,
  serviceName,
  redisHost,
  redisPort,
  rolesBucket,
  secretBucket,
  secretBucketKeyLocation,
  secretBucketKeyRing,
  mongodbUser,
  mongodbHost,
  mongodbProtocol,
  env,
  uri,
  host,
  imageExtension,
  runUnitTests,
  runBaseUnitTests,
  runIntegrationTests,
  runBaseIntegrationTests,
  dependencyKeyEnvironmentVariables,
  strict,
  checkInPath,
  checkInSchedule,
}) => {
  // The store's own database, or its own PostgreSQL schema within one.
  const database = databaseName({ procedure: "view-store", context, name });
  // On PostgreSQL the identity is named, so the grants below match the
  // revision. Read only when a deployment is described.
  const runtime = runtimeIdentity(cloudRun);
  const onPostgres = () => postgresRun({ postgres, namespace: database });
  return [
    yarnInstall,
    buildImage({
      extension: imageExtension,
      containerRegistery,
      procedure,
    }),
    writeEnv({
      mainContainerName,
      project,
      region,
      procedure,
      localCoreNetwork,
      localNetwork,
      operationHash,
      secretBucket,
      serviceName,
      secretBucketKeyRing,
      secretBucketKeyLocation,
      custom: {
        NAME: name,
        ...(context && { CONTEXT: context }),
        ...(bootstrapContext && { BOOTSTRAP_CONTEXT: bootstrapContext }),
        ...dependencyKeyEnvironmentVariables,
      },
    }),
    dockerComposeUp,
    dockerComposeProcesses,
    ...(runUnitTests ? [unitTests] : []),
    ...(runBaseUnitTests ? [baseUnitTests] : []),
    ...(runBaseIntegrationTests ? [baseIntegrationTests({ strict })] : []),
    ...(runIntegrationTests ? [integrationTests({ strict })] : []),
    ...(strict
      ? [
          dockerPush({
            extension: imageExtension,
            containerRegistery,
            procedure,
          }),
          // Its database and its password are granted before its first
          // revision starts.
          ...(postgres
            ? postgresBindings({ postgres }).map((binding) =>
                addIamPolicyBinding({ ...binding, member: runtime, project }),
              )
            : []),
          deployRun({
            cloudRun: postgres
              ? { ...cloudRun, serviceAccount: runtime }
              : cloudRun,
            serviceName,
            extension: imageExtension,
            region,
            project,
            coreNetwork,
            operationHash,
            computeUrlId,
            procedure,
            network,
            host,
            timeout,
            memory,
            containerRegistery,
            envUriSpecifier,
            rolesBucket,
            secretBucket,
            secretBucketKeyLocation,
            secretBucketKeyRing,
            nodeEnv: env,
            redisHost,
            redisPort,
            env: {
              NAME: name,
              ...(context && { CONTEXT: context }),
              ...(bootstrapContext && { BOOTSTRAP_CONTEXT: bootstrapContext }),
              ...(postgres
                ? onPostgres().env
                : {
                    MONGODB_DATABASE: database,
                    MONGODB_USER: mongodbUser,
                    MONGODB_HOST: mongodbHost,
                    MONGODB_PROTOCOL: mongodbProtocol,
                  }),
              ...dependencyKeyEnvironmentVariables,
            },
            ...(postgres && {
              cloudSqlInstance: onPostgres().cloudSqlInstance,
              secrets: onPostgres().secrets,
            }),
            labels: {
              name,
              ...(context && { context }),
            },
          }),
          createQueue({
            region,
            name: `view-store${context ? `-${context}` : ""}-${name}`,
            project,
            maxDispatchPerSecond: 50,
            maxConcurrentDispatches: 100,
          }),
          updateQueue({
            region,
            name: `view-store${context ? `-${context}` : ""}-${name}`,
            project,
            maxDispatchPerSecond: 50,
            maxConcurrentDispatches: 100,
          }),
          // startDnsTransaction({ dnsZone, project }),
          // addDnsTransaction({ uri, dnsZone, project }),
          // executeDnsTransaction({ dnsZone, project }),
          // abortDnsTransaction({ dnsZone, project }),
          // mapDomain({
          //   serviceName,
          //   uri,
          //   project,
          //   region,
          // }),
          scheduleJob({
            cloudRun,
            name: `view-store-${context ? `-${context}` : ""}-${name}-check-in`,
            schedule: checkInSchedule,
            serviceName,
            region,
            computeUrlId,
            uri: `${uri}/${checkInPath}`,
            method: "get",
            project,
          }),
        ]
      : [dockerComposeLogs({ runBaseIntegrationTests, runIntegrationTests })]),
  ];
};
