import { declaredKeys, names } from "@blossm/gcp-project-contract";
import yaml from "yaml";
import path from "path";
import fs from "fs";

import viewStore from "./view_store.js";
import commandGateway from "./command_gateway.js";
import viewGateway from "./view_gateway.js";
import factGateway from "./fact_gateway.js";
import command from "./command.js";
import projection from "./projection.js";
import eventStore from "./event_store.js";
import job from "./job.js";
import fact from "./fact.js";
import viewComposite from "./view_composite.js";
import { redisBindings } from "./cloud_run_attachment.js";
import addIamPolicyBinding from "./steps/add_iam_policy_binding.js";
import { rolesUpload } from "./steps/upload_roles.js";
import callerBindings, {
  bucketBindings,
  keyBindings,
} from "./caller_bindings.js";

const checkInPath = "_check-in";
// Cloud Run stops an idle instance after about 15 minutes, so a check-in
// inside that window keeps one instance of each service started.
const checkInSchedule = "*/5 * * * *";

const steps = ({
  cloudRun,
  eventStore: eventStoreKind,
  postgres,
  region,
  domain,
  name,
  actions,
  events,
  publicKeyUrl,
  project,
  network,
  timeout,
  mongodbUser,
  mongodbHost,
  mongodbProtocol,
  memory,
  envUriSpecifier,
  containerRegistery,
  mainContainerName,
  coreNetwork,
  dnsZone,
  service,
  procedure,
  host,
  env,
  context,
  localCoreNetwork,
  localNetwork,
  bootstrapContext,
  operationHash,
  operationName,
  envVars,
  devEnvVars,
  rolesBucket,
  secretBucket,
  secretBucketKeyLocation,
  secretBucketKeyRing,
  blockSchedule,
  isPublic,
  imageExtension,
  runUnitTests,
  runBaseUnitTests,
  runIntegrationTests,
  runBaseIntegrationTests,
  computeUrlId,
  strict,
  dependencyKeyEnvironmentVariables,
}) => {
  const serviceName = names.service({
    region,
    operationName,
    operationHash,
  });
  const uri = `${serviceName}-${computeUrlId}.${region}.run.app`;
  switch (procedure) {
    case "view-store":
      return viewStore({
        cloudRun,
        postgres,
        imageExtension,
        region,
        name,
        project,
        network,
        context,
        bootstrapContext,
        localCoreNetwork,
        localNetwork,
        memory,
        host,
        computeUrlId,
        envUriSpecifier,
        dependencyKeyEnvironmentVariables,
        containerRegistery,
        mainContainerName,
        // dnsZone,
        timeout,
        procedure,
        operationHash,
        serviceName,
        coreNetwork,
        env,
        uri,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        mongodbUser,
        mongodbHost,
        mongodbProtocol,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "view-composite":
      return viewComposite({
        cloudRun,
        imageExtension,
        region,
        domain,
        service,
        name,
        project,
        network,
        context,
        localCoreNetwork,
        localNetwork,
        host,
        memory,
        computeUrlId,
        envUriSpecifier,
        dependencyKeyEnvironmentVariables,
        containerRegistery,
        mainContainerName,
        // dnsZone,
        procedure,
        operationHash,
        serviceName,
        coreNetwork,
        timeout,
        env,
        uri,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "event-store":
      return eventStore({
        cloudRun,
        eventStoreKind,
        postgres,
        imageExtension,
        domain,
        actions,
        region,
        project,
        // dnsZone,
        service,
        procedure,
        network,
        host,
        computeUrlId,
        localCoreNetwork,
        localNetwork,
        envUriSpecifier,
        coreNetwork,
        memory,
        env,
        serviceName,
        dependencyKeyEnvironmentVariables,
        containerRegistery,
        mainContainerName,
        operationHash,
        timeout,
        blockSchedule,
        isPublic,
        uri,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        mongodbUser,
        mongodbHost,
        mongodbProtocol,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "projection":
      return projection({
        cloudRun,
        imageExtension,
        region,
        name,
        events,
        project,
        network,
        host,
        dependencyKeyEnvironmentVariables,
        envUriSpecifier,
        localCoreNetwork,
        localNetwork,
        computeUrlId,
        containerRegistery,
        mainContainerName,
        coreNetwork,
        timeout,
        // dnsZone,
        context,
        memory,
        procedure,
        operationHash,
        env,
        serviceName,
        envVars,
        devEnvVars,
        uri,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "command":
      return command({
        cloudRun,
        ...(postgres?.optIn && { postgres }),
        imageExtension,
        name,
        region,
        domain,
        events,
        project,
        host,
        network,
        memory,
        computeUrlId,
        localCoreNetwork,
        localNetwork,
        coreNetwork,
        dependencyKeyEnvironmentVariables,
        mainContainerName,
        envUriSpecifier,
        containerRegistery,
        operationHash,
        // dnsZone,
        service,
        procedure,
        timeout,
        env,
        serviceName,
        uri,
        envVars,
        devEnvVars,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "job":
      return job({
        cloudRun,
        imageExtension,
        name,
        domain,
        region,
        project,
        network,
        localCoreNetwork,
        localNetwork,
        host,
        envUriSpecifier,
        containerRegistery,
        mainContainerName,
        dependencyKeyEnvironmentVariables,
        coreNetwork,
        // dnsZone,
        service,
        procedure,
        timeout,
        memory,
        computeUrlId,
        operationHash,
        env,
        serviceName,
        uri,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        envVars,
        devEnvVars,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "fact":
      return fact({
        cloudRun,
        imageExtension,
        name,
        domain,
        region,
        project,
        network,
        localCoreNetwork,
        localNetwork,
        host,
        envUriSpecifier,
        containerRegistery,
        mainContainerName,
        dependencyKeyEnvironmentVariables,
        coreNetwork,
        // dnsZone,
        service,
        procedure,
        timeout,
        memory,
        computeUrlId,
        operationHash,
        env,
        serviceName,
        uri,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        envVars,
        devEnvVars,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "command-gateway":
      return commandGateway({
        cloudRun,
        imageExtension,
        publicKeyUrl,
        region,
        project,
        envUriSpecifier,
        containerRegistery,
        mainContainerName,
        dependencyKeyEnvironmentVariables,
        dnsZone,
        localCoreNetwork,
        localNetwork,
        memory,
        coreNetwork,
        env,
        host,
        envVars,
        timeout,
        devEnvVars,
        computeUrlId,
        service,
        domain,
        procedure,
        network,
        operationHash,
        serviceName,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "view-gateway":
      return viewGateway({
        cloudRun,
        imageExtension,
        publicKeyUrl,
        region,
        project,
        context,
        host,
        envUriSpecifier,
        containerRegistery,
        localCoreNetwork,
        localNetwork,
        mainContainerName,
        dependencyKeyEnvironmentVariables,
        computeUrlId,
        dnsZone,
        coreNetwork,
        memory,
        timeout,
        env,
        procedure,
        network,
        operationHash,
        serviceName,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
    case "fact-gateway":
      return factGateway({
        cloudRun,
        ...(postgres?.optIn && { postgres }),
        imageExtension,
        publicKeyUrl,
        region,
        project,
        envUriSpecifier,
        containerRegistery,
        mainContainerName,
        coreNetwork,
        computeUrlId,
        localCoreNetwork,
        localNetwork,
        dependencyKeyEnvironmentVariables,
        dnsZone,
        timeout,
        host,
        memory,
        env,
        service,
        domain,
        procedure,
        network,
        operationHash,
        serviceName,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
        checkInPath,
        checkInSchedule,
      });
  }
};

const imageExtension = ({ service, context, domain, name, procedure }) => {
  switch (procedure) {
    case "view-store":
    case "projection":
    case "view-composite":
      return `${context ? `${context}.` : ""}${name}`;
    case "event-store":
    case "command-gateway":
      return `${service}.${domain}`;
    case "view-gateway":
      return context || "";
    case "fact-gateway":
      if (service) {
        if (domain) return `${service}.${domain}`;
        return service;
      }
      return "";
    case "command":
      return `${service}.${domain}.${name}`;
    case "job":
    case "fact":
      return `${service ? `${service}.` : ""}${
        domain ? `${domain}.` : ""
      }${name}`;
    default:
      return "";
  }
};

export default ({
  callees,
  readsRoles,
  keys: declared,
  startupKeys = [],
  cloudRun,
  eventStore: eventStoreKind,
  postgres,
  buildServiceAccount,
  workingDir,
  region,
  domain,
  actions,
  events,
  publicKeyUrl,
  name,
  localCoreNetwork,
  localNetwork,
  project,
  network,
  procedure,
  memory,
  host,
  context,
  bootstrapContext,
  envUriSpecifier,
  coreNetwork,
  containerRegistery,
  mainContainerName,
  dependencyKeyEnvironmentVariables,
  blockSchedule,
  isPublic,
  mongodbUser,
  mongodbHost,
  mongodbProtocol,
  dnsZone,
  service,
  operationHash,
  operationName,
  envVars,
  devEnvVars,
  timeout,
  env,
  rolesBucket,
  secretBucket,
  secretBucketKeyLocation,
  secretBucketKeyRing,
  computeUrlId,
  strict,
}) => {
  // The keys the procedure declares, taken once as the project contract
  // takes a declaration, so that a build is refused what `blossm project
  // check` and `blossm project setup` refuse, and every step that names a
  // key is handed a name of its kind.
  const keys = declaredKeys(declared, "blossm.yaml");
  const buildPath = path.resolve(workingDir, "build.yaml");

  const i = imageExtension({
    procedure,
    name,
    domain,
    service,
    context,
    bootstrapContext,
  });

  const runUnitTests = fs.existsSync(path.resolve(workingDir, "test/unit"));
  const runBaseUnitTests = fs.existsSync(
    path.resolve(workingDir, "base_test/unit"),
  );
  const runIntegrationTests = fs.existsSync(
    path.resolve(workingDir, "test/integration"),
  );
  const runBaseIntegrationTests = fs.existsSync(
    path.resolve(workingDir, "base_test/integration"),
  );

  const buckets = {
    readsRoles,
    secretBucket,
    secretBucketKeyRing,
    rolesBucket,
  };

  const build = {
    steps: [
      // The suites use the declared keys as the build identity, in dry runs
      // too.
      ...(procedure != "event-store"
        ? [
            ...keyBindings({ keys, member: buildServiceAccount, project }),
            ...bucketBindings({
              ...buckets,
              keys,
              member: buildServiceAccount,
              project,
            }),
          ]
        : []),
      // What a service reads before it listens: let to the build's identity,
      // which starts the service for the suites, and to the runtime's ahead
      // of the deploy, or the new revision could never become ready. The
      // template gives these only to a procedure whose identities are named.
      ...(startupKeys.length
        ? [
            buildServiceAccount,
            ...(strict ? [cloudRun.serviceAccount] : []),
          ].flatMap((member) => [
            ...keyBindings({ keys: startupKeys, member, project }),
            ...bucketBindings({
              secretBucket,
              secretBucketKeyRing,
              keys: startupKeys,
              member,
              project,
            }),
          ])
        : []),
      // The cache's two secrets, let to the runtime's identity ahead of
      // the deploy that binds them.
      ...(strict && cloudRun?.redis
        ? redisBindings.map((binding) =>
            addIamPolicyBinding({
              ...binding,
              member: cloudRun.serviceAccount,
              project,
            }),
          )
        : []),
      ...steps({
        cloudRun,
        eventStore: eventStoreKind,
        postgres,
        imageExtension: i,
        region,
        domain,
        name,
        localCoreNetwork,
        localNetwork,
        actions,
        events,
        publicKeyUrl,
        project,
        network,
        context,
        bootstrapContext,
        memory,
        procedure,
        envVars,
        devEnvVars,
        envUriSpecifier,
        dependencyKeyEnvironmentVariables,
        containerRegistery,
        mainContainerName,
        dnsZone,
        service,
        timeout,
        env,
        host,
        blockSchedule,
        isPublic,
        coreNetwork,
        computeUrlId,
        operationHash,
        operationName,
        mongodbHost,
        mongodbUser,
        mongodbProtocol,
        rolesBucket,
        secretBucket,
        secretBucketKeyLocation,
        secretBucketKeyRing,
        runUnitTests,
        runBaseUnitTests,
        runIntegrationTests,
        runBaseIntegrationTests,
        strict,
      }).flat(),
      // The domain's role file, if the deployment found one.
      ...(strict
        ? rolesUpload({
            procedure,
            strict,
            hasFile: fs.existsSync(path.resolve(workingDir, "roles.yaml")),
            bucket: rolesBucket,
            service,
            domain,
            project,
          })
        : []),
      // Cloud Run access is granted once the service and its queues exist.
      ...(strict
        ? callerBindings({
            procedure,
            name,
            context,
            callees,
            keys,
            buckets,
            cloudRun,
            serviceName: names.service({
              region,
              operationName,
              operationHash,
            }),
            region,
            project,
          })
        : []),
    ],
    // A named build identity must choose its own log destination.
    serviceAccount: `projects/${project}/serviceAccounts/${buildServiceAccount}`,
    options: { logging: "CLOUD_LOGGING_ONLY" },
  };

  fs.writeFileSync(buildPath, yaml.stringify(build));
};
