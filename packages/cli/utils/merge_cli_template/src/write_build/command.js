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
import addPubSubPolicy from "./steps/add_pubsub_policy.js";
import addIamPolicyBinding from "./steps/add_iam_policy_binding.js";
import createPubsubTopic from "./steps/create_pubsub_topic.js";
import createPubsubSubscription from "./steps/create_pubsub_subscription.js";
import subscriptionName from "./steps/subscription_name.js";
import eventSubscriptions from "./event_subscriptions.js";
import eventRules, { commandDelivery, deadLetters } from "../event_rules.js";

// Pub/Sub's own account in the project the build is submitted to, whose
// number Cloud Build substitutes. It is what moves a notice to the
// dead-letter topic and takes it off the subscription that kept failing.
const pubsubAgent =
  "service-${PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com";

// What a command that runs on events asks of Pub/Sub: leave for a push to
// reach it, the project's dead-letter topic and the subscription that holds
// what lands there, and one subscription per event, each pushed to that
// event's route. A command without `events` asks for none of it.
const eventDelivery = ({
  events,
  name,
  domain,
  service,
  operationHash,
  serviceName,
  procedure,
  region,
  computeUrlId,
  project,
}) => {
  if (!events?.length) return [];
  const subscriber = {
    name,
    domain,
    service,
    operationHash,
    serviceName,
    procedure,
    region,
    computeUrlId,
    project,
  };
  return [
    addPubSubPolicy({ region, serviceName, project }),
    createPubsubTopic({ name: deadLetters, project }),
    createPubsubSubscription({
      pull: { name: deadLetters, topic: deadLetters },
      // Long enough to send a pulled notice again before acknowledging it.
      ackDeadline: commandDelivery.ackDeadline,
      project,
    }),
    addIamPolicyBinding({
      group: ["pubsub", "topics"],
      name: deadLetters,
      member: pubsubAgent,
      role: "roles/pubsub.publisher",
      project,
    }),
    ...eventSubscriptions({
      events,
      subscriber,
      pathFn: ({ id }) => `/_events/${encodeURIComponent(id)}`,
      policy: {
        ackDeadline: commandDelivery.ackDeadline,
        retry: commandDelivery.retry,
        deadLetter: {
          topic: deadLetters,
          maxDeliveryAttempts: commandDelivery.maxDeliveryAttempts,
        },
        sameEndpoint: true,
      },
    }),
    ...eventRules(events).map(({ id }) =>
      addIamPolicyBinding({
        group: ["pubsub", "subscriptions"],
        // A rule's id is its topic's name.
        name: subscriptionName({ name, procedure, operationHash, topic: id }),
        member: pubsubAgent,
        role: "roles/pubsub.subscriber",
        project,
      }),
    ),
  ];
};

export default ({
  cloudRun,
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
  redisHost,
  redisPort,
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
            redisHost,
            redisPort,
            nodeEnv: env,
            env: {
              NAME: name,
              DOMAIN: domain,
              SERVICE: service,
              ...dependencyKeyEnvironmentVariables,
              ...envVars,
            },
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
            name,
            domain,
            service,
            operationHash,
            serviceName,
            procedure,
            region,
            computeUrlId,
            project,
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
