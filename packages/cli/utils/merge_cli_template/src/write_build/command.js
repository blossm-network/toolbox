import { postgresBindings, postgresRun } from "./postgres_runtime.js";
import addIamPolicyBinding from "./steps/add_iam_policy_binding.js";
import yarnInstall from "./steps/yarn_install.js";
import unitTests from "./steps/unit_tests.js";
import baseUnitTests from "./steps/base_unit_tests.js";
import buildImage from "./steps/build_image.js";
import dockerComposeUp from "./steps/docker_compose_up.js";
import dockerComposeProcesses from "./steps/docker_compose_processes.js";
import integrationTests from "./steps/integration_tests.js";
import baseIntegrationTests from "./steps/base_integration_tests.js";
import dockerComposeLogs from "./steps/docker_compose_logs.js";
import dockerPush from "./steps/docker_push.js";
import scheduleJob from "./steps/schedule_job.js";
import writeEnv from "./steps/write_env.js";
import deployRun from "./steps/deploy_run.js";
// import startDnsTransaction from "./steps/start_dns_transaction.js";
// import addDnsTransaction from "./steps/add_dns_transaction.js";
// import executeDnsTransaction from "./steps/execute_dns_transaction.js";
// import abortDnsTransaction from "./steps/abort_dns_transaction.js";
// import mapDomain from "./steps/map_domain.js";
import createQueue from "./steps/create_queue.js";
import updateQueue from "./steps/update_queue.js";
import eventDelivery from "./event_delivery.js";

export default ({
  cloudRun,
  postgres,
  name,
  region,
  domain,
  events,
  project,
  network,
  mainContainerName,
  envUriSpecifier,
  containerRegistery,
  uri,
  host,
  // dnsZone,
  service,
  timeout,
  memory,
  env,
  coreNetwork,
  localCoreNetwork,
  localNetwork,
  operationHash,
  serviceName,
  computeUrlId,
  procedure,
  rolesBucket,
  secretBucket,
  secretBucketKeyLocation,
  secretBucketKeyRing,
  envVars,
  devEnvVars,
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
      operationHash,
      localCoreNetwork,
      localNetwork,
      secretBucket,
      secretBucketKeyRing,
      secretBucketKeyLocation,
      serviceName,
      custom: {
        DOMAIN: domain,
        SERVICE: service,
        NAME: name,
        ...dependencyKeyEnvironmentVariables,
        ...envVars,
        ...devEnvVars,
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
          ...(postgres
            ? postgresBindings({ postgres }).map((binding) =>
                addIamPolicyBinding({
                  ...binding,
                  member: cloudRun?.serviceAccount,
                  project,
                }),
              )
            : []),
          deployRun({
            cloudRun,
            serviceName,
            procedure,
            extension: imageExtension,
            coreNetwork,
            rolesBucket,
            secretBucket,
            secretBucketKeyLocation,
            secretBucketKeyRing,
            containerRegistery,
            computeUrlId,
            operationHash,
            region,
            host,
            timeout,
            memory,
            project,
            network,
            envUriSpecifier,
            nodeEnv: env,
            env: {
              NAME: name,
              DOMAIN: domain,
              SERVICE: service,
              ...(postgres
                ? postgresRun({ postgres, namespace: "public" }).env
                : {}),
              ...dependencyKeyEnvironmentVariables,
              ...envVars,
            },
            ...(postgres && {
              cloudSqlInstance: postgresRun({ postgres, namespace: "public" })
                .cloudSqlInstance,
              secrets: postgresRun({ postgres, namespace: "public" }).secrets,
            }),
            labels: { name, domain, service },
          }),
          createQueue({
            region,
            name: `command-${service}-${domain}-${name}`,
            project,
            maxDispatchPerSecond: 100,
            maxConcurrentDispatches: 100,
          }),
          updateQueue({
            region,
            name: `command-${service}-${domain}-${name}`,
            project,
            maxDispatchPerSecond: 100,
            maxConcurrentDispatches: 100,
          }),
          // startDnsTransaction({ dnsZone, project }),
          // addDnsTransaction({ uri, dnsZone, project }),
          // executeDnsTransaction({ dnsZone, project }),
          // abortDnsTransaction({ dnsZone, project }),
          // mapDomain({
          //   uri,
          //   project,
          //   region,
          //   serviceName,
          // }),
          eventDelivery({
            events,
            subscriber: {
              name,
              domain,
              service,
              operationHash,
              serviceName,
              procedure,
              region,
              computeUrlId,
              project,
            },
            pathFn: ({ id }) => `/_events/${encodeURIComponent(id)}`,
          }),
          scheduleJob({
            cloudRun,
            name: `command-${service}-${domain}-${name}-check-in`,
            schedule: checkInSchedule,
            region,
            serviceName,
            computeUrlId,
            uri: `${uri}/${checkInPath}`,
            method: "get",
            project,
          }),
        ]
      : [dockerComposeLogs({ runBaseIntegrationTests, runIntegrationTests })]),
  ];
};
