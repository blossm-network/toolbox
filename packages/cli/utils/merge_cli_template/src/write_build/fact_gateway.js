import { postgresBindings, postgresRun } from "./postgres_runtime.js";
import addIamPolicyBinding from "./steps/add_iam_policy_binding.js";
import yarnInstall from "./steps/yarn_install.js";
import buildImage from "./steps/build_image.js";
import unitTests from "./steps/unit_tests.js";
import baseUnitTests from "./steps/base_unit_tests.js";
import dockerComposeUp from "./steps/docker_compose_up.js";
import dockerComposeProcesses from "./steps/docker_compose_processes.js";
import baseIntegrationTests from "./steps/base_integration_tests.js";
import integrationTests from "./steps/integration_tests.js";
import dockerComposeLogs from "./steps/docker_compose_logs.js";
import dockerPush from "./steps/docker_push.js";
import deployRun from "./steps/deploy_run.js";
import scheduleJob from "./steps/schedule_job.js";
import expose from "./steps/expose.js";
import writeEnv from "./steps/write_env.js";

export default ({
  cloudRun,
  postgres,
  domain,
  region,
  project,
  network,
  publicKeyUrl,
  envUriSpecifier,
  containerRegistery,
  mainContainerName,
  coreNetwork,
  serviceName,
  localCoreNetwork,
  localNetwork,
  dnsZone,
  computeUrlId,
  service,
  procedure,
  operationHash,
  timeout,
  host,
  memory,
  env,
  rolesBucket,
  secretBucket,
  secretBucketKeyLocation,
  secretBucketKeyRing,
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
  const authUri = `f${domain ? `.${domain}` : ""}${
    service ? `.${service}` : ""
  }.${envUriSpecifier}${network}`;
  return [
    yarnInstall,
    ...(runUnitTests ? [unitTests] : []),
    ...(runBaseUnitTests ? [baseUnitTests] : []),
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
      serviceName,
      operationHash,
      localCoreNetwork,
      localNetwork,
      secretBucket,
      secretBucketKeyRing,
      secretBucketKeyLocation,
      custom: {
        ...dependencyKeyEnvironmentVariables,
        ...(domain && { DOMAIN: domain }),
        ...(service && { SERVICE: service }),
        ...(publicKeyUrl && { PUBLIC_KEY_URL: publicKeyUrl }),
      },
    }),
    dockerComposeUp,
    dockerComposeProcesses,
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
            extension: imageExtension,
            serviceName,
            allowUnauthenticated: true,
            procedure,
            coreNetwork,
            rolesBucket,
            secretBucket,
            computeUrlId,
            operationHash,
            secretBucketKeyLocation,
            secretBucketKeyRing,
            containerRegistery,
            nodeEnv: env,
            host,
            timeout,
            memory,
            region,
            project,
            network,
            envUriSpecifier,
            env: {
              ...dependencyKeyEnvironmentVariables,
              ...(domain && { DOMAIN: domain }),
              ...(service && { SERVICE: service }),
              ...(publicKeyUrl && { PUBLIC_KEY_URL: publicKeyUrl }),
              ...(postgres
                ? postgresRun({ postgres, namespace: "public" }).env
                : {}),
            },
            ...(postgres && {
              cloudSqlInstance: postgresRun({ postgres, namespace: "public" })
                .cloudSqlInstance,
              secrets: postgresRun({ postgres, namespace: "public" }).secrets,
            }),
            labels: { ...(domain && { domain }), ...(service && { service }) },
          }),
          expose({
            uri: authUri,
            dnsZone,
            project,
            region,
            serviceName,
            timeout,
            cloudRun,
          }),
          scheduleJob({
            cloudRun,
            name: `fact-gateway${service ? `-${service}` : ""}${
              domain ? `-${domain}` : ""
            }-check-in`,
            schedule: checkInSchedule,
            region,
            serviceName,
            computeUrlId,
            uri: `${authUri}/${checkInPath}`,
            method: "get",
            project,
          }),
        ]
      : [dockerComposeLogs({ runBaseIntegrationTests, runIntegrationTests })]),
  ];
};
