import { networkArguments, secretArguments } from "../cloud_run_attachment.js";
import writeEnv from "./write_env.js";

export default ({
  region,
  project,
  network,
  host,
  procedure,
  memory,
  timeout,
  coreNetwork,
  operationHash,
  containerRegistery,
  envUriSpecifier,
  serviceName,
  rolesBucket,
  secretBucket,
  secretBucketKeyLocation,
  secretBucketKeyRing,
  computeUrlId,
  extension,
  nodeEnv,
  env = "",
  labels = "",
  allowUnauthenticated = false,
  // An omitted ingress is internal. `redis` is whether this service is
  // one of those attached to the cache.
  cloudRun: {
    serviceAccount,
    vpcNetwork,
    redis,
    egress,
    redisDetached,
    ingress = "internal",
    loadBalancer,
    maxInstances,
    minInstances,
    concurrency,
    cpu,
  } = {},
  cloudSqlInstance,
  secrets = {},
} = {}) => {
  const variables = {
    NODE_ENV: nodeEnv,
    NETWORK: `${envUriSpecifier}${network}`,
    CORE_NETWORK: coreNetwork,
    // What a gateway puts before another network a route names. Left out
    // when empty, as it is in a local build.
    ...(envUriSpecifier && { ENVIRONMENT_PREFIX: envUriSpecifier }),
    HOST: host,
    PROCEDURE: procedure,
    OPERATION_HASH: operationHash,
    SERVICE_NAME: serviceName,
    GCP_PROJECT: project,
    GCP_REGION: region,
    GCP_SECRET_BUCKET: secretBucket,
    GCP_ROLES_BUCKET: rolesBucket,
    GCP_KMS_SECRET_BUCKET_KEY_LOCATION: secretBucketKeyLocation,
    GCP_KMS_SECRET_BUCKET_KEY_RING: secretBucketKeyRing,
    GCP_COMPUTE_URL_ID: computeUrlId,
    // How many addresses Google appends to X-Forwarded-For before a public
    // request arrives: the caller's, then the load balancer's when there is one.
    // Only a public service has it, which is how the request middleware
    // knows not to read the Cloud Tasks headers of what it is sent.
    ...(allowUnauthenticated && { CLIENT_ADDRESS_HOPS: loadBalancer ? 2 : 1 }),
    ...env,
  };
  return [
    writeEnv({ custom: variables, format: "json" }),
    {
      name: "gcr.io/cloud-builders/gcloud",
      args: [
        "run",
        "deploy",
        `${serviceName}`,
        `--image=${containerRegistery}/${procedure}${
          extension ? `.${extension}` : ""
        }`,
        "--platform=managed",
        `--memory=${memory}`,
        `--timeout=${timeout}`,
        ...networkArguments({ vpcNetwork, redis, egress }),
        // Reachable ingress is never public access: internal services always
        // require an authenticated invoker. A public service turns the invoker
        // check off instead of binding allUsers, which organizations with
        // domain restricted sharing reject while gcloud only warns. The check
        // is restored explicitly because Cloud Run keeps it across deploys.
        ...(allowUnauthenticated
          ? ["--no-invoker-iam-check"]
          : ["--no-allow-unauthenticated", "--invoker-iam-check"]),
        // Behind a load balancer a public service refuses direct requests,
        // which would otherwise go around the load balancer's protections.
        `--ingress=${
          allowUnauthenticated
            ? loadBalancer
              ? "internal-and-cloud-load-balancing"
              : "all"
            : ingress
        }`,
        `--service-account=${serviceAccount}`,
        ...(maxInstances == undefined
          ? []
          : [`--max-instances=${maxInstances}`]),
        ...(minInstances == undefined
          ? []
          : [`--min-instances=${minInstances}`]),
        // Cloud Run counts every service's CPU times its most instances
        // against a regional quota. Under one CPU it serves one request per
        // instance at a time, and it keeps that limit across deploys, so a
        // whole CPU states the default again.
        ...(cpu == undefined
          ? concurrency == undefined
            ? []
            : [`--concurrency=${concurrency}`]
          : [
              `--cpu=${cpu}`,
              `--concurrency=${concurrency ?? (cpu < 1 ? 1 : "default")}`,
            ]),
        ...(cloudSqlInstance
          ? [`--add-cloudsql-instances=${cloudSqlInstance}`]
          : []),
        ...secretArguments({ secrets, redis, redisDetached }),
        `--project=${project}`,
        `--region=${region}`,
        "--env-vars-file=.blossm-cloud-run-env.json",
        `--labels=${Object.entries({
          procedure,
          hash: operationHash,
          ...labels,
        }).reduce(
          (string, [key, value]) => `${string}${key}=${value},`,
          "",
        )}`,
      ],
    },
  ];
};
