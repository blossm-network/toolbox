// What a Google Cloud project holds before a Blossm procedure can be deployed
// to it. Each fixed name is said here once: the builds a deployment
// generates, `blossm secret create` and `blossm project` all read it from
// here, so what a project is set up with is what a deployment asks for.

// A service account's address from its name in a project.
export const serviceAccount = (name, project) =>
  `${name}@${project}.iam.gserviceaccount.com`;

// The identities every project has under the same name. A procedure's own
// runtime identity is not one of them: its deployment creates it.
export const identities = {
  // Runs every build: tests, pushes the image, deploys and reconciles.
  build: "blossm-build",
  // What Pub/Sub presents when it pushes an event to a service.
  push: "cloud-run-pubsub-invoker",
};

export const pushIdentity = (project) =>
  serviceAccount(identities.push, project);

// The accounts Google makes when an API is enabled, by the project's number,
// and the role each is given then. Nothing here grants or replaces them.
const agent = (domain, role) => ({
  member: (projectNumber) =>
    `service-${projectNumber}@${domain}.iam.gserviceaccount.com`,
  role: `roles/${role}.serviceAgent`,
});
export const serviceAgents = {
  run: agent("serverless-robot-prod", "run"),
  tasks: agent("gcp-sa-cloudtasks", "cloudtasks"),
  scheduler: agent("gcp-sa-cloudscheduler", "cloudscheduler"),
  pubsub: agent("gcp-sa-pubsub", "pubsub"),
};

// The key ring that holds one key per secret `blossm secret create` stores.
export const secretsRing = { name: "secrets-bucket", location: "global" };

// A project's own resources, under the names setup gives them. A deployment
// reads the registry and the two configured buckets from config.yaml, so a
// project set up otherwise names its own there. The source bucket is the
// one Cloud Build looks for by this name.
export const names = {
  repository: "blossm",
  sourceBucket: (project) => `${project}_cloudbuild`,
  secretsBucket: (project) => `${project}-secrets`,
  rolesBucket: (project) => `${project}-roles`,
};

// The APIs a project has enabled. `vpc` and `loadBalancer` are for a project
// whose config.yaml names a connector or a load balancer.
const api = (name) => `${name}.googleapis.com`;
export const apis = {
  baseline: [
    "artifactregistry",
    "cloudbuild",
    "cloudkms",
    "cloudresourcemanager",
    "cloudscheduler",
    "cloudtasks",
    "dns",
    "iam",
    "logging",
    "pubsub",
    "run",
    "secretmanager",
    "serviceusage",
    "sqladmin",
    "storage",
  ].map(api),
  vpc: ["compute", "vpcaccess"].map(api),
  loadBalancer: ["compute", "certificatemanager"].map(api),
};

// The one condition the build identity's leave to grant on the project is
// held to: it may grant a runtime identity the Cloud SQL client role and
// nothing else.
export const grantsSqlClientOnly = {
  title: "grant-cloudsql-client-only",
  expression:
    "api.getAttribute('iam.googleapis.com/modifiedGrantsByRole', []).hasOnly(['roles/cloudsql.client'])",
};

// What the two standing members hold, each role on the narrowest resource
// that takes it. A deployment makes its own narrower grants to a procedure's
// runtime identity: those stay with the build steps that make them.
export const grants = {
  build: {
    project: [
      "roles/logging.logWriter",
      "roles/run.admin",
      "roles/cloudtasks.admin",
      "roles/pubsub.admin",
      "roles/cloudscheduler.admin",
      "roles/cloudkms.admin",
    ],
    repository: ["roles/artifactregistry.writer"],
    sourceBucket: ["roles/storage.objectViewer"],
    secretsBucket: ["roles/storage.admin"],
    rolesBucket: ["roles/storage.admin"],
    pushIdentity: ["roles/iam.serviceAccountUser"],
    zone: ["roles/dns.admin"],
    passwordSecret: ["roles/secretmanager.admin"],
    projectIam: {
      role: "roles/resourcemanager.projectIamAdmin",
      condition: grantsSqlClientOnly,
    },
    // Only where config.yaml names a load balancer.
    loadBalancer: [
      "roles/compute.loadBalancerAdmin",
      "roles/certificatemanager.editor",
    ],
    // On another project's registry: a network that is not the core pulls
    // the core's images.
    coreRepository: ["roles/artifactregistry.reader"],
  },
  operator: {
    project: [
      "roles/cloudbuild.builds.editor",
      "roles/serviceusage.serviceUsageConsumer",
      "roles/logging.viewer",
      "roles/iam.serviceAccountAdmin",
    ],
    buildIdentity: ["roles/iam.serviceAccountUser"],
    sourceBucket: ["roles/storage.objectAdmin"],
    secretsBucket: ["roles/storage.objectAdmin"],
    secretsRing: ["roles/cloudkms.admin", "roles/cloudkms.cryptoKeyEncrypter"],
    // Never granted by setup, and reported where held directly.
    never: ["roles/owner", "roles/editor"],
  },
};

// Who sees to each thing a deployment relies on:
//   bootstrap  `blossm project setup`, once per project
//   deploy     `blossm deploy` or `blossm secret create`, per procedure
//   external   a person, somewhere these commands do not reach
const owned = (owner, ids) => ids.map((id) => [id, owner]);
export const capabilities = Object.fromEntries([
  ...owned("bootstrap", [
    "project",
    "apis",
    "registry",
    "sourceBucket",
    "secretsBucket",
    "rolesBucket",
    "secretsRing",
    "buildIdentity",
    "pushIdentity",
    "buildProjectRoles",
    "buildRegistryWrite",
    "buildSourceRead",
    "buildBucketAdmin",
    "buildActsAsPush",
    "buildZoneAdmin",
    "buildSecretAdmin",
    "buildGrantsSqlClient",
    "buildLoadBalancerRoles",
    "operatorRoles",
    "serviceAgents",
    "sqlInstance",
    "sqlDatabases",
    "sqlRoles",
    "passwordSecrets",
    "dnsZone",
    "applicationKeys",
    "vpcConnector",
    "loadBalancer",
  ]),
  ...owned("deploy", [
    "runtimeIdentity",
    "buildActsAsRuntime",
    "service",
    "runtimeGrants",
    "queues",
    "topics",
    "subscriptions",
    "schedulerJobs",
    "blockKeys",
    "secretKeys",
    "roleFiles",
    "dnsRecords",
    "domainMapping",
    "loadBalancerEntries",
  ]),
  ...owned("external", [
    "billingAccount",
    "dnsDelegation",
    "domainVerification",
    "organizationPolicy",
    "quota",
    "vpcNetwork",
    "coreRegistryRead",
    "nodeKey",
  ]),
]);

// What each thing a generated build does asks of the project, by the tool
// and the command it runs. A command is found under the longest entry that
// begins it, so `run services` covers every command on a service.
// `apis` names the APIs it calls and `needs` the capabilities above.
const operation = (apiNames, needs) => ({ apis: apiNames.map(api), needs });
export const operations = {
  // Nothing of the project: these run inside the build's own workspace.
  yarn: operation([], []),
  node: operation([], []),
  "docker build": operation([], []),
  "docker compose": operation(
    ["artifactregistry"],
    ["registry", "buildRegistryWrite", "coreRegistryRead"],
  ),
  "docker push": operation(
    ["artifactregistry"],
    ["registry", "buildRegistryWrite"],
  ),
  "gcloud kms keyrings": operation(
    ["cloudkms"],
    ["buildProjectRoles", "blockKeys"],
  ),
  "gcloud kms keys": operation(
    ["cloudkms"],
    ["buildProjectRoles", "blockKeys", "applicationKeys", "secretKeys"],
  ),
  "gcloud tasks queues": operation(
    ["cloudtasks"],
    ["buildProjectRoles", "serviceAgents", "queues"],
  ),
  "gcloud pubsub topics": operation(
    ["pubsub"],
    ["buildProjectRoles", "topics"],
  ),
  "gcloud pubsub subscriptions": operation(
    ["pubsub"],
    [
      "buildProjectRoles",
      "serviceAgents",
      "pushIdentity",
      "buildActsAsPush",
      "topics",
      "subscriptions",
    ],
  ),
  "gcloud scheduler jobs": operation(
    ["cloudscheduler"],
    ["buildProjectRoles", "serviceAgents", "runtimeIdentity", "schedulerJobs"],
  ),
  "gcloud run deploy": operation(
    ["run"],
    [
      "buildProjectRoles",
      "serviceAgents",
      "registry",
      "runtimeIdentity",
      "buildActsAsRuntime",
      "vpcConnector",
      "vpcNetwork",
      "organizationPolicy",
      "quota",
      "service",
    ],
  ),
  "gcloud run services": operation(["run"], ["buildProjectRoles", "service"]),
  "gcloud beta run services": operation(
    ["run"],
    ["buildProjectRoles", "service", "pushIdentity"],
  ),
  "gcloud beta run domain-mappings": operation(
    ["run"],
    ["buildProjectRoles", "domainVerification", "domainMapping"],
  ),
  "gcloud projects add-iam-policy-binding": operation(
    ["cloudresourcemanager", "sqladmin"],
    ["buildGrantsSqlClient", "sqlInstance", "sqlDatabases", "sqlRoles"],
  ),
  "gcloud secrets add-iam-policy-binding": operation(
    ["secretmanager"],
    ["buildSecretAdmin", "passwordSecrets"],
  ),
  "gcloud storage": operation(
    ["storage"],
    ["buildBucketAdmin", "secretsBucket", "rolesBucket", "roleFiles"],
  ),
  "gcloud dns record-sets": operation(
    ["dns"],
    ["buildZoneAdmin", "dnsZone", "dnsDelegation", "dnsRecords"],
  ),
  "gcloud compute": operation(
    ["compute"],
    ["buildLoadBalancerRoles", "loadBalancer", "loadBalancerEntries"],
  ),
  "gcloud certificate-manager": operation(
    ["certificatemanager"],
    ["buildLoadBalancerRoles", "loadBalancer", "loadBalancerEntries"],
  ),
};

// The words a command begins with, before its first flag.
const words = (args) => {
  const index = args.findIndex(
    (arg) => typeof arg != "string" || arg.startsWith("-"),
  );
  return (index == -1 ? args : args.slice(0, index)).join(" ");
};

// Every command one step of a generated build runs. A gcloud step either
// runs one command, or a script that takes its commands as slices of its
// arguments or names them in its own text.
export const stepCommands = ({ name = "", entrypoint, args = [] }) => {
  const image = name.split(/[:@]/)[0];
  if (image == "gcr.io/cloud-builders/gcloud") {
    if (!entrypoint || entrypoint == "gcloud") return [`gcloud ${words(args)}`];
    const [, script = "", , ...rest] = args;
    return [
      ...script.matchAll(
        /gcloud\s+(?:"\$+\{@:(\d+):(\d+)\}"|("\$+@")|([^\n]*))/g,
      ),
    ]
      .map(([, start, length, all, inline]) =>
        start
          ? words(rest.slice(start - 1, start - 1 + Number(length)))
          : all
            ? words(rest)
            : words(inline.trim().split(/\s+/)),
      )
      .map((command) => `gcloud ${command}`);
  }
  if (image == "gcr.io/cloud-builders/docker" || image == "docker")
    return [`docker ${args[0]}`];
  if (entrypoint == "yarn" || entrypoint == "node") return [entrypoint];
  throw new Error(`No one has said what a ${name} step asks of a project.`);
};

// What a step of a generated build asks of the project. A step that does
// something no entry above covers has no owner for what it needs, and is
// refused: say what the new command needs, and who sees to it.
export const prerequisites = (step) =>
  stepCommands(step).map((command) => {
    const key = Object.keys(operations)
      .filter((key) => command == key || command.startsWith(`${key} `))
      .sort((a, b) => b.length - a.length)[0];
    if (!key)
      throw new Error(
        `No one has said what \`${command}\` asks of a project: add it to the operations of @blossm/gcp-project-contract.`,
      );
    return { command: key, ...operations[key] };
  });
