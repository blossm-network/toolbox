import { createHash } from "node:crypto";
import { isIPv4 } from "node:net";

// What a Google Cloud project holds before a Blossm procedure can be deployed
// to it. Each fixed name is said here once: the builds a deployment
// generates, `blossm secret create` and `blossm project` all read it from
// here, so what a project is set up with is what a deployment asks for.

// What Google takes as the name of a service account that is made: a lower
// case letter, then letters, digits and dashes, 6 to 30 characters, not
// ending in a dash.
export const accountName = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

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

// What a procedure declares it does with a key, as the key that use is of:
// its purpose and algorithm in the words `describe` answers with, and the
// flags `gcloud kms keys create` makes one with. A key that signs is the
// key its signatures are verified with, so the two uses are of one key, and
// so are the two of a key that encrypts. An encryption key says no
// algorithm: Google gives it the one it has for that purpose.
const signing = {
  purpose: "ASYMMETRIC_SIGN",
  algorithm: "PQ_SIGN_ML_DSA_65",
  create: [
    "--purpose=asymmetric-signing",
    "--default-algorithm=pq-sign-ml-dsa-65",
  ],
};
const encryption = {
  purpose: "ENCRYPT_DECRYPT",
  create: ["--purpose=encryption"],
};
export const keyShapes = {
  sign: signing,
  verify: signing,
  encrypt: encryption,
  decrypt: encryption,
};

// The procedures the world reaches by a name of their own.
export const gateways = ["command-gateway", "fact-gateway", "view-gateway"];

// What DNS takes for a domain's name, in lower case, and what Cloud DNS
// takes for the name of a managed zone: 1 to 63 lower case letters, digits
// and dashes, starting with a letter and ending with a letter or a digit.
export const dnsName =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
export const zoneName = /^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;

// A project's own resources, under the names setup gives them. `blossm init`
// writes them into config.yaml, and a deployment reads them from there, so a
// project set up otherwise names its own. The source bucket is the one Cloud
// Build looks for by this name.
export const names = {
  repository: "blossm",
  // The Artifact Registry path images are pushed to and pulled from.
  registry: (region, project) =>
    `${region}-docker.pkg.dev/${project}/${names.repository}`,
  sourceBucket: (project) => `${project}_cloudbuild`,
  secretsBucket: (project) => `${project}-secrets`,
  rolesBucket: (project) => `${project}-roles`,
  // The one Cloud SQL instance, and what each kind of store has on it: a
  // database, a login and the secret that holds the login's password.
  sqlInstance: "blossm-pg",
  stores: {
    eventStore: {
      database: "blossm",
      user: "blossm_runtime",
      passwordSecret: "blossm-postgres-password",
    },
    viewStore: {
      database: "blossm_views",
      user: "blossm_views_runtime",
      passwordSecret: "blossm-views-postgres-password",
    },
  },
  // `project:region:instance`, as Cloud Run attaches the instance.
  sqlConnection: (project, region) =>
    `${project}:${region}:${names.sqlInstance}`,
  // The Cloud DNS managed zone of an environment's domain.
  dnsZone: (domain) => domain.replaceAll(".", "-"),
  // The Cloud Run service a procedure is deployed as, and the key ring a
  // deployment makes for an event store's own keys, in `global`.
  service: ({ region, operationName, operationHash }) =>
    `${region}-${operationName}-${operationHash}`,
  blockRing: (serviceName) => `${serviceName}-blockchain`,
  // The stored secret a network built around another's core keeps the key
  // that core gave it under.
  nodeSecret: "core-node-key",
  // The name of the identity one procedure alone runs as, from where the
  // procedure is in its workspace: `services/animals/domains/bird/commands/chirp`
  // is `bird-chirp-` and six characters of the path's hash. The words are for
  // a person to read, and the hash keeps two procedures from sharing a name.
  // Whatever the folders are called it is an `accountName`: words that do
  // not start with a letter, or that hold none, follow a `p`.
  runtimeIdentity: (at) => {
    const said = at
      .split("/")
      .filter((part) => part && !grouping.includes(part))
      .slice(-2)
      .join("-")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const words = (/^[a-z]/.test(said) ? said : `p-${said}`)
      .slice(0, 23)
      .replace(/-$/, "");
    return `${words}-${createHash("sha256").update(at).digest("hex").slice(0, 6)}`;
  },
};
// The network every service may share, and what the Redis switch keeps on
// it, under the names setup gives them: none is config.yaml's to choose.
// `consumers` are the procedures that keep a connection token or a
// principal's permissions in the cache, and so the only ones attached to
// it: each is given the two secrets as the variables `env` names, bound to
// the one version setup writes.
export const serviceNetwork = {
  network: "blossm-services",
  subnet: "blossm-services",
  psaRange: "blossm-private-services",
  psaService: "servicenetworking.googleapis.com",
  redis: {
    instance: "blossm-cache",
    port: 6378,
    tag: "blossm-redis",
    allow: "blossm-redis-egress",
    deny: "blossm-private-egress-deny",
    secrets: {
      connection: "blossm-redis-connection",
      auth: "blossm-redis-auth",
    },
    version: "1",
    // What a service attached to the cache holds on each of the two.
    accessor: "roles/secretmanager.secretAccessor",
    env: { connection: "REDIS_CONNECTION", auth: "REDIS_PASSWORD" },
    consumers: [
      "command",
      "fact",
      "projection",
      "command-gateway",
      "fact-gateway",
      "view-gateway",
    ],
  },
  // What the fixed outbound switch keeps on it: the router, the regional
  // address every service attached to the network leaves by, and the NAT
  // that sends it out through that address. `kinds` are the procedures
  // that leave by it. A store is not among them: it reaches PostgreSQL by
  // the Cloud SQL connector over the instance's public address, which
  // conflicts with sending all its traffic into a network.
  egress: {
    router: "blossm-egress",
    address: "blossm-egress",
    nat: "blossm-egress",
    kinds: [
      "command",
      "fact",
      "projection",
      "job",
      "view-composite",
      "command-gateway",
      "fact-gateway",
      "view-gateway",
    ],
  },
};

// The folders a workspace groups its procedures under, which say nothing
// of any one procedure.
const grouping = [
  "services",
  "domains",
  "commands",
  "facts",
  "jobs",
  "views",
  "stores",
  "composites",
];

// An Artifact Registry path as its parts, or nothing for anything else.
export const repositoryOf = (value) => {
  const [, location, project, repository] =
    /^([a-z0-9-]+)-docker\.pkg\.dev\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(
      value ?? "",
    ) ?? [];
  return location && { location, project, repository };
};

// What Google takes for a project's id and for a region's name.
export const projectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
export const regionName = /^[a-z]+-[a-z]+[0-9]+$/;

// The registry of a core, which a network built around it pulls the
// core's images from, as its parts: `<region>-docker.pkg.dev/<project>/`
// and the repository setup makes, to the letter. Nothing for anything
// else.
export const coreRepositoryOf = (value) => {
  const core = repositoryOf(typeof value == "string" ? value : undefined);
  return core &&
    regionName.test(core.location) &&
    projectId.test(core.project) &&
    core.repository == names.repository
    ? core
    : undefined;
};

// What a project is to be made with, as config.yaml holds it under
// vendors.cloud.gcp.projectSetup.<env>. These are the only choices: the disk
// type, backups, recovery, encryption and deletion protection are the same
// for every project. `blossm init` writes each one empty, and an empty one
// is not yet chosen. Answers the choices, or refuses a key that is not one
// of them and a value that is not of its kind.
const whole = (value) => Number.isSafeInteger(value) && value > 0;
const like = (pattern) => (value) =>
  typeof value == "string" && pattern.test(value);
const setupChoices = {
  cloudSql: {
    cpu: [whole, "a whole number of cores"],
    memory: [like(/^[1-9][0-9]*(MiB|GiB)$/), "a size such as 7680MiB"],
    availability: [
      (value) => ["zonal", "regional"].includes(value),
      "zonal or regional",
    ],
    storageSize: [whole, "a whole number of GB"],
    backupStartTime: [like(/^([01][0-9]|2[0-3]):[0-5][0-9]$/), "HH:MM, in UTC"],
  },
};
export const projectSetup = (
  value,
  path = "vendors.cloud.gcp.projectSetup",
) => {
  const read = (given, choices, at) => {
    if (given == null || typeof given != "object" || Array.isArray(given))
      throw new Error(
        `config.yaml ${at} must hold ${Object.keys(choices).join(", ")}.`,
      );
    for (const key of Object.keys(given))
      if (!Object.hasOwn(choices, key))
        throw new Error(
          `config.yaml ${at}.${key} is not a choice project setup has.`,
        );
    return Object.fromEntries(
      Object.entries(choices).map(([key, choice]) => {
        if (!Array.isArray(choice))
          return [key, read(given[key], choice, `${at}.${key}`)];
        const [valid, expectation] = choice;
        if (given[key] != null && !valid(given[key]))
          throw new Error(`config.yaml ${at}.${key} must be ${expectation}.`);
        return [key, given[key] ?? null];
      }),
    );
  };
  if (!record(value) || !Object.hasOwn(value, "serviceNetworking"))
    return read(value, setupChoices, path);
  const { serviceNetworking: block, ...rest } = value;
  return {
    ...read(rest, setupChoices, path),
    serviceNetworking: serviceNetworking(block, `${path}.serviceNetworking`),
  };
};

// The two switches of the network every service may share, as config.yaml
// holds them under projectSetup.<env>.serviceNetworking: `redis`, a cache
// the six procedures that keep tokens and permissions share, and
// `fixedEgress`, one address every service leaves by. The block is all or
// nothing: with none, nothing of either is read, made or deployed, and one
// that is there holds exactly both, each true or false. A switch that is
// false in a block that is there is one that was on once: what it may have
// left that is billed is still looked for.
export const serviceNetworking = (
  value,
  path = "vendors.cloud.gcp.projectSetup.<env>.serviceNetworking",
) => {
  const keys = ["redis", "fixedEgress"];
  if (
    !record(value) ||
    Object.keys(value).length != keys.length ||
    !keys.every((key) => flag(value[key]))
  )
    throw new Error(
      `config.yaml ${path} must hold exactly redis and fixedEgress, each true or false.`,
    );
  return { redis: value.redis, fixedEgress: value.fixedEgress };
};
// The same, read from a whole config.yaml for one environment: the
// switches, or nothing where there is no block.
export const serviceNetworkingOf = (config, env) => {
  const setup = config?.vendors?.cloud?.gcp?.projectSetup?.[env];
  return record(setup) && Object.hasOwn(setup, "serviceNetworking")
    ? serviceNetworking(
        setup.serviceNetworking,
        `vendors.cloud.gcp.projectSetup.${env}.serviceNetworking`,
      )
    : undefined;
};

// What a project is under and the account that pays for it, as whoever
// runs `blossm project check` or `blossm project setup` gives them with
// --parent and --billing-account, and the project of the core a network is
// built around, as whoever runs setup names it with --core-project and
// again with --adopt-core. config.yaml never holds any of them as these
// commands take them, and nothing else is a source for them: a workspace
// can be public, and these are not said in anything these commands print.
// Each is taken as it was given, or as every time its flag was given, and
// answered as the one value or as null for none. One given twice, or not
// in its one form, is refused, and what was given is never said back.
const expected = {
  parent: [
    "--parent",
    like(/^(organizations|folders)\/[0-9]+$/),
    "organizations/<id> or folders/<id>",
  ],
  billingAccount: [
    "--billing-account",
    like(/^[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$/),
    "a billing account id",
  ],
  coreProject: ["--core-project", like(projectId), "a Google Cloud project id"],
  adoptCore: ["--adopt-core", like(projectId), "a Google Cloud project id"],
};
export const expectations = (given) =>
  Object.fromEntries(
    Object.entries(expected).map(([key, [flag, valid, form]]) => {
      const values = given[key] === undefined ? [] : [given[key]].flat();
      if (values.length > 1) throw new Error(`${flag} is given once.`);
      if (values.length && !valid(values[0]))
        throw new Error(`${flag} must be ${form}.`);
      return [key, values[0] ?? null];
    }),
  );

// The APIs a project has enabled. `vpc` and `loadBalancer` are for a project
// whose config.yaml names a connector or a load balancer.
const api = (name) => `${name}.googleapis.com`;
export const apis = {
  baseline: [
    "artifactregistry",
    "cloudbuild",
    "cloudkms",
    // Read by `blossm project check` for the region's CPU limit.
    "cloudquotas",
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
  // The two a project has on before a read of the project itself can be
  // charged to it. Without both, such a read is charged to the project
  // gcloud shares among everyone.
  quota: ["serviceusage", "cloudresourcemanager"].map(api),
  vpc: ["compute"].map(api),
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

// Read of a bucket's objects, as a generated build gives it to itself and
// to a procedure's runtime identity on the secrets and roles buckets where
// the procedure uses them. The build identity may hold it on those two, and
// setup neither gives it there nor takes it away.
const bucketRead = "roles/storage.objectViewer";

// What the two standing members hold, each role on the narrowest resource
// that takes it. A deployment makes its own narrower grants to a procedure's
// runtime identity: those stay with the build steps that make them, and
// `deploy` is what they give.
export const grants = {
  deploy: { bucketRead },
  build: {
    project: [
      "roles/logging.logWriter",
      // Sets who may call a service, which run.developer may not.
      "roles/run.admin",
      // Queues and their policies, and nothing of the tasks in them.
      "roles/cloudtasks.queueAdmin",
      "roles/pubsub.admin",
      "roles/cloudscheduler.admin",
      "roles/cloudkms.admin",
    ],
    repository: ["roles/artifactregistry.writer"],
    sourceBucket: [bucketRead],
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
      // Reads the region's CPU limit, for `blossm project check`.
      "roles/cloudquotas.viewer",
      // Lists the project's buckets and reads one's settings, which
      // `gcloud builds submit` does before it uploads a build's source and
      // leave over a bucket's objects does not give.
      "roles/storage.bucketViewer",
    ],
    buildIdentity: ["roles/iam.serviceAccountUser"],
    sourceBucket: ["roles/storage.objectAdmin"],
    secretsBucket: ["roles/storage.objectAdmin"],
    secretsRing: ["roles/cloudkms.admin", "roles/cloudkms.cryptoKeyEncrypter"],
    // On the project, where a store is kept in PostgreSQL: reads the
    // instance, its databases and what is said of its password secrets,
    // and nothing a secret holds.
    database: ["roles/cloudsql.viewer", "roles/secretmanager.viewer"],
    // On the project, where a service is attached to a VPC network: reads
    // the network, its subnets, addresses and firewall rules.
    network: ["roles/compute.networkViewer"],
    // Never granted by setup, and reported where held directly.
    never: ["roles/owner", "roles/editor"],
  },
};

// Whether a policy gives a member a role outright. A binding with a
// condition is not that, and neither is one a group or a custom role would
// bring: only what the policy itself says of the member is counted.
export const holds = (policy, member, role) =>
  (policy?.bindings ?? []).some(
    (binding) =>
      binding.role == role &&
      !binding.condition &&
      (binding.members ?? []).includes(member),
  );
export const lacking = (policy, member, roles) =>
  roles.filter((role) => !holds(policy, member, role));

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
    "runAgent",
    "tasksAgent",
    "schedulerAgent",
    "pubsubAgent",
    "sqlInstance",
    "sqlDatabases",
    "sqlRoles",
    "passwordSecrets",
    "dnsZone",
    "applicationKeys",
    // Only where config.yaml's serviceNetworking block is there.
    "serviceNetwork",
    "redisCache",
    "redisSecrets",
    "fixedEgress",
    "loadBalancer",
    // Given by setup only where whoever runs it names the core's project.
    "coreRegistryRead",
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
    "parent",
    "billingAccount",
    "dnsDelegation",
    "domainVerification",
    "organizationPolicy",
    "quota",
    "vpcNetwork",
    "coreRegistry",
    "nodeKey",
  ]),
]);

// What each command a generated build runs asks of the project, by the tool
// and the whole of the command: `gcloud run deploy`, not `gcloud run`.
//   apis   the APIs it calls
//   needs  the capabilities above it relies on, however it is run
//   asks   what it relies on only when given a flag, by flag
//   flags  the other flags it may be given, which ask nothing more
// A command, or a flag of one, that is not here has no one seeing to what it
// needs: `prerequisites` refuses it.
const operation = (apiNames, needs, flags = [], asks = {}) => ({
  apis: apiNames.map(api),
  needs,
  flags,
  asks,
});
// Flags that say where, as whom or how, and ask nothing of the project.
const plain = [
  "--project",
  "--quiet",
  "--format",
  "--location",
  "--region",
  "--platform",
  "--global",
  "--condition",
  "--member",
  "--role",
];
const registry = ["registry", "buildRegistryWrite"];
const kms = (...needs) => ["buildProjectRoles", ...needs];
const queues = ["buildProjectRoles", "queues"];
const queuePolicy = [
  "--max-dispatches-per-second",
  "--max-concurrent-dispatches",
  "--max-attempts",
  "--max-retry-duration",
  "--min-backoff",
  "--max-backoff",
  "--max-doublings",
  "--log-sampling-ratio",
];
const subscriptions = ["buildProjectRoles", "topics", "subscriptions"];
const subscriptionPolicy = [
  "--expiration-period",
  "--message-retention-duration",
  "--ack-deadline",
  "--min-retry-delay",
  "--max-retry-delay",
  "--dead-letter-topic-project",
  "--max-delivery-attempts",
];
// Pub/Sub's own account moves a notice to the dead-letter topic.
const deadLetters = { "--dead-letter-topic": ["pubsubAgent"] };
const jobs = ["buildProjectRoles", "schedulerAgent", "schedulerJobs"];
const job = [
  jobs,
  ["--schedule", "--uri", "--http-method", "--oidc-token-audience"],
  { "--oidc-service-account-email": ["runtimeIdentity"] },
];
const mapping = ["buildProjectRoles", "domainVerification", "domainMapping"];
const records = ["buildZoneAdmin", "dnsZone", "dnsDelegation", "dnsRecords"];
const balancer = [
  "buildLoadBalancerRoles",
  "loadBalancer",
  "loadBalancerEntries",
];
export const operations = {
  // Nothing of the project: these run inside the build's own workspace.
  yarn: operation([], []),
  node: operation([], []),
  "docker build": operation([], []),
  "docker compose": operation(
    ["artifactregistry"],
    [...registry, "coreRegistryRead"],
  ),
  "docker push": operation(["artifactregistry"], registry),

  "gcloud kms keyrings describe": operation(["cloudkms"], kms()),
  "gcloud kms keyrings create": operation(["cloudkms"], kms("blockKeys")),
  "gcloud kms keys describe": operation(["cloudkms"], kms(), ["--keyring"]),
  "gcloud kms keys create": operation(["cloudkms"], kms("blockKeys"), [
    "--keyring",
    "--purpose",
    "--default-algorithm",
    "--rotation-period",
    "--next-rotation-time",
  ]),
  // On a key the procedure declares, a stored secret's or a block's.
  "gcloud kms keys add-iam-policy-binding": operation(
    ["cloudkms"],
    kms("applicationKeys", "secretKeys", "blockKeys"),
    ["--keyring"],
  ),

  "gcloud tasks queues describe": operation(["cloudtasks"], queues),
  "gcloud tasks queues create": operation(
    ["cloudtasks"],
    [...queues, "tasksAgent"],
    queuePolicy,
  ),
  "gcloud tasks queues update": operation(["cloudtasks"], queues, queuePolicy),
  "gcloud tasks queues add-iam-policy-binding": operation(
    ["cloudtasks"],
    queues,
  ),

  "gcloud pubsub topics describe": operation(
    ["pubsub"],
    ["buildProjectRoles", "topics"],
  ),
  "gcloud pubsub topics create": operation(
    ["pubsub"],
    ["buildProjectRoles", "topics"],
  ),
  "gcloud pubsub topics add-iam-policy-binding": operation(
    ["pubsub"],
    ["buildProjectRoles", "topics"],
  ),
  "gcloud pubsub subscriptions describe": operation(["pubsub"], subscriptions),
  "gcloud pubsub subscriptions create": operation(
    ["pubsub"],
    subscriptions,
    [
      "--topic",
      "--topic-project",
      "--push-endpoint",
      "--push-auth-token-audience",
      "--labels",
      ...subscriptionPolicy,
    ],
    {
      "--push-auth-service-account": ["pushIdentity", "buildActsAsPush"],
      ...deadLetters,
    },
  ),
  "gcloud pubsub subscriptions update": operation(
    ["pubsub"],
    subscriptions,
    subscriptionPolicy,
    deadLetters,
  ),
  "gcloud pubsub subscriptions add-iam-policy-binding": operation(
    ["pubsub"],
    subscriptions,
  ),

  "gcloud scheduler jobs describe": operation(["cloudscheduler"], jobs),
  "gcloud scheduler jobs create http": operation(["cloudscheduler"], ...job),
  "gcloud scheduler jobs update http": operation(["cloudscheduler"], ...job),

  "gcloud run deploy": operation(
    ["run"],
    ["buildProjectRoles", "runAgent", "quota", "service"],
    [
      "--memory",
      "--timeout",
      "--ingress",
      "--concurrency",
      "--max-instances",
      "--cpu",
      "--env-vars-file",
      "--labels",
      "--clear-network",
      "--network",
      // Each names what it adds or takes away, and nothing else a service
      // is bound to: what it adds is asked for by the flag it comes with.
      "--update-secrets",
      "--remove-secrets",
      "--subnet",
      "--vpc-egress",
      "--no-allow-unauthenticated",
      "--invoker-iam-check",
    ],
    {
      "--image": ["registry"],
      "--service-account": ["runtimeIdentity", "buildActsAsRuntime"],
      // A store on PostgreSQL, which is also bound its password.
      "--add-cloudsql-instances": [
        "sqlInstance",
        "sqlDatabases",
        "sqlRoles",
        "passwordSecrets",
      ],
      // A network is the services', which setup makes, or a procedure's
      // own, told apart by what comes with it and never by its name: a
      // procedure's own may be named anything. On the services' network a
      // service is under the cache's tag, or sends all its traffic out by
      // the address fixed outbound keeps, or both. A procedure's own has
      // neither, and so clears its tags with only its private traffic sent.
      "--network-tags": ["serviceNetwork", "redisCache", "redisSecrets"],
      "--vpc-egress=all-traffic": ["serviceNetwork", "fixedEgress"],
      "--clear-network-tags": {
        needs: ["vpcNetwork"],
        unless: "--vpc-egress=all-traffic",
      },
      // Anyone may call the service, which an organization can forbid.
      "--no-invoker-iam-check": ["organizationPolicy"],
    },
  ),
  "gcloud run services add-iam-policy-binding": operation(
    ["run"],
    ["buildProjectRoles", "service"],
  ),
  // To the push identity, so Pub/Sub may call the service.
  "gcloud beta run services add-iam-policy-binding": operation(
    ["run"],
    ["buildProjectRoles", "service", "pushIdentity"],
  ),
  "gcloud beta run domain-mappings describe": operation(["run"], mapping, [
    "--domain",
  ]),
  "gcloud beta run domain-mappings create": operation(["run"], mapping, [
    "--domain",
    "--service",
  ]),

  // The two grants a store on PostgreSQL gives its own runtime identity.
  "gcloud projects add-iam-policy-binding": operation(
    ["cloudresourcemanager", "sqladmin"],
    ["buildGrantsSqlClient"],
  ),
  "gcloud secrets add-iam-policy-binding": operation(
    ["secretmanager"],
    ["buildSecretAdmin", "passwordSecrets"],
  ),
  // And the two a service attached to the cache is given: on a secret
  // setup made, with the role on it that setup gave the build identity.
  ...Object.fromEntries(
    Object.values(serviceNetwork.redis.secrets).map((secret) => [
      `gcloud secrets add-iam-policy-binding ${secret}`,
      operation(["secretmanager"], ["redisSecrets"]),
    ]),
  ),

  "gcloud storage buckets add-iam-policy-binding": operation(
    ["storage"],
    ["buildBucketAdmin", "secretsBucket", "rolesBucket"],
  ),
  "gcloud storage cp": operation(
    ["storage"],
    ["buildBucketAdmin", "rolesBucket", "roleFiles"],
  ),

  "gcloud dns record-sets describe": operation(["dns"], records, [
    "--zone",
    "--type",
  ]),
  "gcloud dns record-sets create": operation(["dns"], records, [
    "--zone",
    "--type",
    "--ttl",
    "--rrdatas",
  ]),

  "gcloud compute network-endpoint-groups describe": operation(
    ["compute"],
    balancer,
  ),
  "gcloud compute network-endpoint-groups create": operation(
    ["compute"],
    balancer,
    ["--network-endpoint-type", "--cloud-run-service"],
  ),
  "gcloud compute backend-services describe": operation(["compute"], balancer),
  "gcloud compute backend-services create": operation(["compute"], balancer, [
    "--load-balancing-scheme",
    "--timeout",
  ]),
  "gcloud compute backend-services add-backend": operation(
    ["compute"],
    balancer,
    ["--network-endpoint-group", "--network-endpoint-group-region"],
  ),
  "gcloud compute backend-services update": operation(["compute"], balancer, [
    "--security-policy",
    "--timeout",
  ]),
  "gcloud compute url-maps describe": operation(["compute"], balancer),
  "gcloud compute url-maps add-path-matcher": operation(["compute"], balancer, [
    "--path-matcher-name",
    "--default-service",
    "--new-hosts",
  ]),
  "gcloud certificate-manager certificates describe": operation(
    ["certificatemanager"],
    balancer,
  ),
  "gcloud certificate-manager certificates create": operation(
    ["certificatemanager"],
    balancer,
    ["--domains"],
  ),
  "gcloud certificate-manager maps entries describe": operation(
    ["certificatemanager"],
    balancer,
    ["--map"],
  ),
  "gcloud certificate-manager maps entries create": operation(
    ["certificatemanager"],
    balancer,
    ["--map", "--certificates", "--hostname"],
  ),
};

// The words a command begins with, before its first flag, the names of the
// flags it is given, and each flag as it is given, with its value.
const command = (tool, args) => {
  const strings = args.filter((arg) => typeof arg == "string");
  const index = strings.findIndex((arg) => arg.startsWith("-"));
  const given = strings.filter((arg) => arg.startsWith("--"));
  return {
    words: [tool, ...(index == -1 ? strings : strings.slice(0, index))].join(
      " ",
    ),
    flags: given.map((arg) => arg.split("=")[0]),
    given,
  };
};

// Every command one step of a generated build runs. A gcloud step either
// runs one command, or a script that takes its commands as slices of its
// arguments or names them in its own text.
export const stepCommands = ({ name = "", entrypoint, args = [] }) => {
  const image = name.split(/[:@]/)[0];
  if (image == "gcr.io/cloud-builders/gcloud") {
    if (!entrypoint || entrypoint == "gcloud") return [command("gcloud", args)];
    const [, script = "", , ...rest] = args;
    return [
      ...script.matchAll(
        /gcloud\s+(?:"\$+\{@:(\d+):(\d+)\}"|("\$+@")|([^\n]*))/g,
      ),
    ].map(([, start, length, all, inline]) =>
      command(
        "gcloud",
        start
          ? rest.slice(start - 1, start - 1 + Number(length))
          : all
            ? rest
            : inline.trim().split(/\s+/),
      ),
    );
  }
  if (image == "gcr.io/cloud-builders/docker" || image == "docker")
    return [command("docker", args.slice(0, 1))];
  if (entrypoint == "yarn" || entrypoint == "node")
    return [command(entrypoint, [])];
  throw new Error(`No one has said what a ${name} step asks of a project.`);
};

// What a step of a generated build asks of the project. A step that runs a
// command no entry above covers, or gives one a flag its entry does not
// name, has no owner for what it needs and is refused: say what the new
// command or flag needs, and who sees to it.
// A flag asks what its entry says of it with the value it is given, where
// there is such an entry, and else what its entry says of it whatever its
// value. An entry `{ needs, unless }` asks its `needs` only where the
// command is not also given the flag `unless` names, as given.
const askedBy = (asks, flag, given) => {
  const entry = asks[flag] ?? asks[flag.split("=")[0]] ?? [];
  return Array.isArray(entry)
    ? entry
    : given.includes(entry.unless)
      ? []
      : entry.needs;
};
export const prerequisites = (step) =>
  stepCommands(step).map(({ words, flags, given }) => {
    const key = Object.keys(operations)
      .filter((key) => words == key || words.startsWith(`${key} `))
      .sort((a, b) => b.length - a.length)[0];
    if (!key)
      throw new Error(
        `No one has said what \`${words}\` asks of a project: add it to the operations of @blossm/gcp-project-contract.`,
      );
    const { apis: called, needs, flags: known, asks } = operations[key];
    const unknown = flags.filter(
      (flag) =>
        !plain.includes(flag) &&
        !known.includes(flag) &&
        !Object.keys(asks).some((key) => key.split("=")[0] == flag),
    );
    if (unknown.length)
      throw new Error(
        `No one has said what \`${key} ${unknown.join(" ")}\` asks of a project: add the flag to the operations of @blossm/gcp-project-contract.`,
      );
    return {
      command: key,
      apis: called,
      needs: [
        ...new Set([
          ...needs,
          ...given.flatMap((flag) => askedBy(asks, flag, given)),
        ]),
      ],
    };
  });

// The service agents a procedure's own deployment relies on. Every one
// deploys a service and schedules a check-in. One with a queue has Cloud
// Tasks call it, and one pushed events has Pub/Sub move what it refuses to
// the dead-letter topic.
const queued = ["event-store", "view-store", "command", "projection", "job"];
const pushed = ["command", "projection"];
export const agentsOf = ({ procedure, events }) => [
  "run",
  "scheduler",
  ...(queued.includes(procedure) ? ["tasks"] : []),
  ...(pushed.includes(procedure) && events?.length ? ["pubsub"] : []),
];

// What `blossm project setup` sees to first, and `blossm project check`
// reads the same way: the project and its billing, the baseline APIs and the
// registry. Each row is the capability it is of, what it is called, the read
// that decides it and what that read's answer means, as a status and a
// detail, or nothing for READY. Each action is what setup may do about a row,
// in the order it does them. Nothing here runs anything: the arguments are
// gcloud's, without the project and the account, which whoever runs them
// adds.
//
// A row that is MISSING names the actions that would make it READY, in the
// order they are done, as a third answer or as `absent` for a thing a read
// shows is not there. Only those are setup's to change, and each action
// names the `row` that says whether it is done, and its `kind`: `gcloud`
// for a command, and `write-number` for the project's number written to
// config.yaml. A project that is not there, billing that is off and
// anything in DRIFT name none, and are never changed.
const repositoryFormat = "docker";
// What is said of a thing config.yaml does not name, with where to name it.
export const unnamed = (path) => `config.yaml names none: ${path}`;
// A row goes by the name it is under.
const identified = (rows) =>
  Object.fromEntries(
    Object.entries(rows).map(([id, row]) => [id, { id, ...row }]),
  );
// The things a project holds that a read is of, each as the command that
// reads it once it is given the word for what is read: `describe`, say.
const things = {
  project:
    (verb) =>
    ({ project }) => ["projects", verb, project],
  repository:
    (verb) =>
    ({ repository }) => [
      "artifacts",
      "repositories",
      verb,
      repository.repository,
      `--location=${repository.location}`,
    ],
  // One of the two fixed identities, by which: `build` or `push`.
  account: (who) => (verb) => (facts) => [
    "iam",
    "service-accounts",
    verb,
    facts[who],
  ],
  // One of the three buckets, by which: `source`, `secrets` or `roles`.
  bucket:
    (which) =>
    (verb) =>
    ({ buckets }) => ["storage", "buckets", verb, `gs://${buckets[which]}`],
  ring: (verb) => () => [
    "kms",
    "keyrings",
    verb,
    secretsRing.name,
    `--location=${secretsRing.location}`,
  ],
  instance:
    (verb) =>
    ({ sql }) => ["sql", "instances", verb, sql.instance],
  // What one kind of store has: `eventStore` or `viewStore`.
  database:
    (store) =>
    (verb) =>
    ({ sql, stores }) => [
      "sql",
      "databases",
      verb,
      stores[store].database,
      `--instance=${sql.instance}`,
    ],
  secret:
    (store) =>
    (verb) =>
    ({ stores }) => ["secrets", verb, stores[store].secret],
};
// What a person holds for setup to change anything: asked for only while
// something is to be changed.
const asked = (policy, member, roles, changing) => {
  const missing = lacking(policy, member, roles);
  if (missing.length)
    return changing
      ? ["MISSING", `lacks ${missing.join(", ")}`]
      : ["READY", "not needed: there is nothing to change"];
};
export const baseline = {
  rows: identified({
    project: {
      capability: "project",
      what: ({ project }) => `project ${project}`,
      read: ({ project }) => ["projects", "describe", project],
      // Its number is config.yaml's: one not yet written is only missing,
      // and one written that is another project's conflicts. What it is
      // under is the next row's.
      decide: (found, { env, number }) => {
        if (found.lifecycleState != "ACTIVE")
          return ["DRIFT", "it is not ACTIVE"];
        if (number == null)
          return [
            "MISSING",
            `config.yaml's computeUrlIds.${env} is not written`,
            "number",
          ];
        if (`${number}` != `${found.projectNumber}`)
          return [
            "DRIFT",
            `its number is not config.yaml's computeUrlIds.${env}`,
          ];
      },
    },
    // What the project is under, from the same read, against the parent
    // `expectations` gives. Only whether it is that one is said: neither
    // parent ever is. With none given there is nothing to compare, and it
    // is a person's to confirm.
    parent: {
      capability: "parent",
      what: () => "parent",
      read: ({ project }) => ["projects", "describe", project],
      decide: (found, { parent }) => {
        if (parent == null)
          return [
            "EXTERNAL",
            "confirm what it is under, or give --parent to have it compared",
          ];
        return `${found.parent?.type}s/${found.parent?.id}` == parent
          ? ["READY", "under the parent given"]
          : ["DRIFT", "under a different parent"];
      },
    },
    billing: {
      capability: "project",
      what: () => "billing",
      read: ({ project }) => ["billing", "projects", "describe", project],
      decide: (found) =>
        found.billingEnabled ? [] : ["MISSING", "billing is off"],
    },
    // Which account pays, from the same read, against the account
    // `expectations` gives. Only whether it is that one is said: the
    // account itself never is. No account linked is missing whoever asks.
    billingAccount: {
      capability: "billingAccount",
      what: () => "billing account",
      read: ({ project }) => ["billing", "projects", "describe", project],
      decide: (found, { billingAccount }) => {
        if (!found.billingAccountName)
          return ["MISSING", "no account is linked"];
        if (billingAccount == null)
          return [
            "EXTERNAL",
            "confirm which account pays, or give --billing-account to have it compared",
          ];
        return found.billingAccountName == `billingAccounts/${billingAccount}`
          ? ["READY", "linked to the account given"]
          : ["DRIFT", "linked to a different account"];
      },
    },
    apis: {
      capability: "apis",
      what: () => "APIs",
      read: () => ["services", "list", "--enabled"],
      // `needed` is the baseline, and more for a project whose config.yaml
      // names a connector or a load balancer.
      decide: (services, { needed = apis.baseline } = {}) => {
        const enabled = services.map((service) => service.config?.name);
        const off = [...new Set(needed)].filter(
          (name) => !enabled.includes(name),
        );
        if (off.length)
          return ["MISSING", `not enabled: ${off.join(", ")}`, "apis"];
      },
    },
    // Of a repository as `repositoryOf` gives it.
    registry: {
      capability: "registry",
      what: ({ repository }) => `registry ${repository.repository}`,
      read: things.repository("describe"),
      decide: (found) =>
        found.format == repositoryFormat.toUpperCase()
          ? []
          : ["DRIFT", "not Docker"],
      absent: "registry",
      // The API a project has on before this can be read at all.
      needs: api("artifactregistry"),
    },
    // What the person running setup holds, for setup alone: the check has
    // its own rows for what a person deploying holds. The roles are asked
    // for only while something is to be changed. Owner and Editor conflict
    // whether or not anything is.
    authority: {
      capability: "operatorRoles",
      what: () => "setup authority",
      read: things.project("get-iam-policy"),
      decide: (policy, { account, changing }) => {
        const member = `user:${account}`;
        const broad = grants.operator.never.filter((role) =>
          holds(policy, member, role),
        );
        if (broad.length) return ["DRIFT", `holds ${broad.join(", ")}`];
        return asked(policy, member, baseline.roles, changing);
      },
    },
  }),
  // The rows whose reads everything else waits for, in the order they are
  // made, one at a time. The APIs come first: what is on decides what the
  // project's own two reads are charged to.
  bootstrap: ["apis", "project", "billing", "authority"],
  actions: {
    // Every baseline API in one command, which enabling again does not fail.
    apis: {
      kind: "gcloud",
      does: "enable the baseline APIs",
      row: "apis",
      argv: () => ["services", "enable", ...apis.baseline],
    },
    // Not a command to run twice: it is run only for a repository a read
    // has shown is not there.
    registry: {
      kind: "gcloud",
      does: `create the registry ${names.repository}`,
      row: "registry",
      argv: ({ region }) => [
        "artifacts",
        "repositories",
        "create",
        names.repository,
        `--repository-format=${repositoryFormat}`,
        `--location=${region}`,
      ],
    },
    // No command: the project's number, written to config.yaml.
    number: {
      kind: "write-number",
      does: "write the project's number to config.yaml",
      row: "project",
    },
  },
  // What the person running setup holds on the project while it changes
  // anything, each outright. Setup neither grants nor takes them away.
  roles: [
    "roles/browser",
    "roles/serviceusage.serviceUsageAdmin",
    "roles/artifactregistry.admin",
  ],
};

// A bucket as `describe --raw` gives it: as the Cloud Storage API has it,
// which is where the number of the project it is in is said.
const bucketSettings = (bucket) => ({
  // In whatever case it is given.
  location: `${bucket.location ?? ""}`.toLowerCase(),
  uniform: bucket.iamConfiguration?.uniformBucketLevelAccess?.enabled,
  prevention: bucket.iamConfiguration?.publicAccessPrevention,
  owner: bucket.projectNumber,
});

// Whether a binding of the build identity's leave to grant on the project
// is held to its one condition: by its expression, which is what is
// enforced. What a condition is called says nothing of what it allows, so
// one made by hand under another title is the same condition.
export const heldToSqlClient = (binding) =>
  binding.condition?.expression === grantsSqlClientOnly.expression;

// What setup gives a project's own things for names, whatever config.yaml
// says: the addresses of the two identities, the three buckets and the
// registry, and the instance with what each kind of store has on it. Setup
// refuses a config.yaml that names another.
export const fixed = ({ project, region }) => ({
  project,
  region,
  build: serviceAccount(identities.build, project),
  push: pushIdentity(project),
  buckets: {
    source: names.sourceBucket(project),
    secrets: names.secretsBucket(project),
    roles: names.rolesBucket(project),
  },
  repository: repositoryOf(names.registry(region, project)),
  sql: {
    instance: names.sqlInstance,
    connection: names.sqlConnection(project, region),
    region,
  },
  stores: Object.fromEntries(
    Object.entries(names.stores).map(
      ([store, { database, user, passwordSecret }]) => [
        store,
        { database, user, secret: passwordSecret, version: "1" },
      ],
    ),
  ),
});

// The two standing members as a policy names them, from what is known of
// the project: the build identity's address and the operator's account.
export const members = {
  build: ({ build }) => `serviceAccount:${build}`,
  operator: ({ account }) => `user:${account}`,
};
const called = { build: "the build identity", operator: "the operator" };

// The roles a policy gives a member, under a condition or not, that are
// not among those it may hold there. `excused` is a binding that may stand
// as it is.
const strays = (policy, member, allowed, excused = () => false) => [
  ...new Set(
    (policy?.bindings ?? [])
      .filter(
        (binding) =>
          (binding.members ?? []).includes(member) &&
          !allowed.includes(binding.role) &&
          !excused(binding),
      )
      .map(({ role }) => role),
  ),
];
const everyone = ["allUsers", "allAuthenticatedUsers"];

// The actions that give a row's member the roles it lacks, by role.
const giving = (id, roles) => roles.map((role) => `${id}:${role}`);

// One of the two fixed identities. It is the project's own and not
// disabled: what it is shown as is of no account. An answer that does not
// say whose it is proves nothing of it, before anything else it says: only
// a project that is named and is another conflicts.
const identity = (capability, what, who) => ({
  capability,
  what: () => what,
  read: things.account(who)("describe"),
  decide: (found, { project }) => {
    if (found.projectId == null)
      return ["UNKNOWN", "the answer does not say whose project it is in"];
    if (found.projectId != project) return ["DRIFT", "of another project"];
    if (found.disabled) return ["DRIFT", "disabled"];
  },
  absent: capability,
  needs: api("iam"),
});
// One of the three buckets: in the project, as the number the read of the
// project gave has it, in the region, and closed to the public. An answer
// that does not say whose the bucket is proves nothing of it: only a
// number that is there and is another's conflicts.
const bucket = (capability, label, which) => ({
  capability,
  // What it is called where config.yaml gives it no name.
  label,
  what: ({ buckets }) => `${label} ${buckets[which]}`,
  read: (facts) => [...things.bucket(which)("describe")(facts), "--raw"],
  decide: (found, { region, projectNumber }) => {
    if (projectNumber == null)
      return ["UNKNOWN", "the project's number could not be read"];
    const settings = bucketSettings(found);
    if (settings.owner == null)
      return ["UNKNOWN", "the answer does not say whose project it is in"];
    const wrong = [
      `${settings.owner}` != `${projectNumber}` && "not this project's",
      settings.location != region && `not in ${region}`,
      settings.uniform !== true && "access is not uniform",
      settings.prevention != "enforced" && "public access is not prevented",
    ].filter(Boolean);
    if (wrong.length) return ["DRIFT", wrong.join(", ")];
  },
  absent: capability,
  needs: api("storage"),
});

// The things a policy is read of, apart from the project: the command for
// each, the row `of` the thing itself, what it is called, and the roles
// each standing member holds on it. Those are what setup gives and what a
// member lacks. `deploy` is what a deployment gives the build identity
// there as well, which may be held or not: the build identity holds no role
// there but those two sets, and no policy among them is open to everyone.
const held = {
  repository: {
    thing: things.repository,
    of: "registry",
    on: `the registry ${names.repository}`,
    build: grants.build.repository,
  },
  source: {
    thing: things.bucket("source"),
    of: "sourceBucket",
    on: "the source bucket",
    build: grants.build.sourceBucket,
    operator: grants.operator.sourceBucket,
  },
  secrets: {
    thing: things.bucket("secrets"),
    of: "secretsBucket",
    on: "the secrets bucket",
    build: grants.build.secretsBucket,
    deploy: [grants.deploy.bucketRead],
    operator: grants.operator.secretsBucket,
  },
  roles: {
    thing: things.bucket("roles"),
    of: "rolesBucket",
    on: "the roles bucket",
    build: grants.build.rolesBucket,
    deploy: [grants.deploy.bucketRead],
  },
  ring: {
    thing: things.ring,
    of: "secretsRing",
    on: `the key ring ${secretsRing.name}`,
    operator: grants.operator.secretsRing,
  },
  build: {
    thing: things.account("build"),
    of: "buildIdentity",
    on: "the build identity",
    operator: grants.operator.buildIdentity,
  },
  push: {
    thing: things.account("push"),
    of: "pushIdentity",
    on: "the push identity",
    build: grants.build.pushIdentity,
  },
  // Each store's password secret.
  ...Object.fromEntries(
    Object.entries(names.stores).map(([store, { passwordSecret }]) => [
      `${store}Secret`,
      {
        thing: things.secret(store),
        of: `${store}Secret`,
        on: `the password secret ${passwordSecret}`,
        build: grants.build.passwordSecret,
      },
    ]),
  ),
  // Each of the two secrets a shared Redis is reached with.
  ...Object.fromEntries(
    Object.values(serviceNetwork.redis.secrets).map((secret) => [
      secret,
      {
        thing: (verb) => () => ["secrets", verb, secret],
        of: `cache:redis-secret:${secret}`,
        on: `the secret ${secret}`,
        build: grants.build.passwordSecret,
      },
    ]),
  ),
};
// What conflicts in one of those policies, whoever's row reads it.
const conflict = (policy, facts, where) => {
  if (
    (policy?.bindings ?? []).some((binding) =>
      (binding.members ?? []).some((member) => everyone.includes(member)),
    )
  )
    return ["DRIFT", "its policy is open to the public"];
  const { build = [], deploy = [] } = held[where];
  const others = strays(policy, members.build(facts), [...build, ...deploy]);
  if (others.length)
    return ["DRIFT", `the build identity holds ${others.join(", ")}`];
};
// What a member holds on one of those things. A role it holds under a
// condition, or through a group, is not held: the role itself is given,
// and what is there is left. The policy of a thing that is still to be
// made is not read: no one holds anything on it. `elsewhere` is another
// policy the role may be held in instead.
const granted = (id, capability, what, where, who, elsewhere) => ({
  capability,
  what: typeof what == "function" ? what : () => what,
  read: held[where].thing("get-iam-policy"),
  of: held[where].of,
  where,
  who,
  roles: held[where][who],
  decide: (policy, facts) => {
    const wrong = conflict(policy, facts, where);
    if (wrong) return wrong;
    const member = members[who](facts);
    let missing = lacking(policy, member, held[where][who]);
    if (missing.length && elsewhere) {
      if (!elsewhere(facts))
        return ["UNKNOWN", "the project's policy could not be read"];
      missing = lacking(elsewhere(facts), member, missing);
    }
    if (missing.length)
      return ["MISSING", `lacks ${missing.join(", ")}`, giving(id, missing)];
  },
});
// What a member holds on the project. The build identity holds nothing
// else there, under a condition or not, but what `excused` lets stand and
// `more` adds. The operator may hold more, but for Owner and Editor.
// `roles` are those asked for, where they are not the member's usual ones.
const onProject = (
  id,
  capability,
  what,
  who,
  { more, excused, roles = grants[who].project } = {},
) => ({
  capability,
  what: () => what,
  read: things.project("get-iam-policy"),
  who,
  roles,
  decide: (policy, facts) => {
    const member = members[who](facts);
    const broad =
      who == "build"
        ? strays(policy, member, [...roles, ...(more?.(facts) ?? [])], excused)
        : grants.operator.never.filter((role) => holds(policy, member, role));
    if (broad.length) return ["DRIFT", `holds ${broad.join(", ")}`];
    const missing = lacking(policy, member, roles);
    if (missing.length)
      return ["MISSING", `lacks ${missing.join(", ")}`, giving(id, missing)];
  },
});

// What every project holds whatever is deployed to it, after the baseline:
// the two fixed identities, the three buckets, the secrets key ring and
// what the build identity and the person deploying hold on each, as the
// rows `blossm project check` and `blossm project setup` read them by,
// in the order setup reads them. Each is worked out from what is known of
// the project: its id and region, the addresses of the two identities as
// `build` and `push`, the `buckets` by which each is, the `repository`,
// the operator's `account`, whether config.yaml names a `loadBalancer`,
// and the project's own number and policy as they were read, as
// `projectNumber` and `projectPolicy`.
//
// A thing that is not there is setup's to make, and a role that is not
// held is setup's to give: one action each, in `actions`, in the order
// they are done. A role is only ever added to what a policy holds, for the
// one member, with no condition: no policy is set whole, and nothing is
// taken from one. A thing that is there and conflicts is in DRIFT, and
// neither it nor its policy is changed.
//
// `agents` are the accounts Google makes, by the service each is for. None
// is made or granted anything here: each is only looked for in the
// project's policy.
const rows = identified({
  buildIdentity: identity("buildIdentity", "build identity", "build"),
  pushIdentity: identity("pushIdentity", "push identity", "push"),
  buildProjectRoles: onProject(
    "buildProjectRoles",
    "buildProjectRoles",
    "build identity's project roles",
    "build",
    {
      // What later steps of setup give it: its leave to grant, held to the
      // one role, and a load balancer's roles where config.yaml names one.
      more: ({ loadBalancer }) =>
        loadBalancer ? grants.build.loadBalancer : [],
      excused: (binding) =>
        binding.role == grants.build.projectIam.role &&
        heldToSqlClient(binding),
    },
  ),
  buildRegistryWrite: granted(
    "buildRegistryWrite",
    "buildRegistryWrite",
    "build identity writes to the registry",
    "repository",
    "build",
  ),
  sourceBucket: bucket("sourceBucket", "source bucket", "source"),
  buildOnSourceBucket: granted(
    "buildOnSourceBucket",
    "buildSourceRead",
    "build identity on the source bucket",
    "source",
    "build",
  ),
  secretsBucket: bucket("secretsBucket", "secrets bucket", "secrets"),
  buildOnSecretsBucket: granted(
    "buildOnSecretsBucket",
    "buildBucketAdmin",
    "build identity on the secrets bucket",
    "secrets",
    "build",
  ),
  rolesBucket: bucket("rolesBucket", "roles bucket", "roles"),
  buildOnRolesBucket: granted(
    "buildOnRolesBucket",
    "buildBucketAdmin",
    "build identity on the roles bucket",
    "roles",
    "build",
  ),
  secretsRing: {
    capability: "secretsRing",
    what: () => `key ring ${secretsRing.name}`,
    read: things.ring("describe"),
    decide: (found, { project }) =>
      found.name ==
      `projects/${project}/locations/${secretsRing.location}/keyRings/${secretsRing.name}`
        ? []
        : ["DRIFT", "not this project's key ring"],
    absent: "secretsRing",
    needs: api("cloudkms"),
  },
  // What `blossm secret create` does as the operator.
  operatorOnSecretsRing: granted(
    "operatorOnSecretsRing",
    "operatorRoles",
    "operator makes and uses a secret's key",
    "ring",
    "operator",
  ),
  operatorProjectRoles: onProject(
    "operatorProjectRoles",
    "operatorRoles",
    "operator's project roles",
    "operator",
  ),
  // Held on the build identity, or on the whole project.
  operatorActsAsBuild: granted(
    "operatorActsAsBuild",
    "operatorRoles",
    "operator acts as the build identity",
    "build",
    "operator",
    ({ projectPolicy }) => projectPolicy,
  ),
  operatorOnSourceBucket: granted(
    "operatorOnSourceBucket",
    "operatorRoles",
    "operator uploads a build's source",
    "source",
    "operator",
  ),
  operatorOnSecretsBucket: granted(
    "operatorOnSecretsBucket",
    "operatorRoles",
    "operator stores a secret",
    "secrets",
    "operator",
  ),
  buildActsAsPush: granted(
    "buildActsAsPush",
    "buildActsAsPush",
    "build identity acts as the push identity",
    "push",
    "build",
  ),
});
// One action for each role a row of `rows` has its member hold: the role added to
// the policy for that member alone, with no condition. `member` is the
// member as whoever runs the command has it said.
const gives = (rows) => (id) => {
  const { who, roles, where } = rows[id];
  const thing = where ? held[where].thing : things.project;
  return roles.map((role) => [
    `${id}:${role}`,
    {
      kind: "gcloud",
      does: `give ${called[who]} ${role} on ${where ? held[where].on : "the project"}`,
      row: id,
      who,
      // The project is the command's own argument.
      ...(!where && { named: true }),
      argv: (facts, member) => [
        ...thing("add-iam-policy-binding")(facts),
        `--member=${member}`,
        `--role=${role}`,
        "--condition=None",
      ],
    },
  ]);
};
const made = (id, does, argv) => [id, { kind: "gcloud", does, row: id, argv }];
const kept = (which) =>
  made(`${which}Bucket`, `create the ${which} bucket`, (facts) => [
    ...things.bucket(which)("create")(facts),
    `--location=${facts.region}`,
    "--uniform-bucket-level-access",
    "--public-access-prevention",
  ]);
export const standing = {
  rows,
  // Not one of these is a command to run twice: each thing is made only
  // when a read has shown it is not there, and a role given only when a
  // read of the policy has shown the member does not hold it. The things
  // come first, since a role is given on one and to one.
  actions: Object.fromEntries([
    made(
      "buildIdentity",
      `create the build identity ${identities.build}`,
      () => [
        "iam",
        "service-accounts",
        "create",
        identities.build,
        "--display-name=Blossm build and deploy",
      ],
    ),
    made("pushIdentity", `create the push identity ${identities.push}`, () => [
      "iam",
      "service-accounts",
      "create",
      identities.push,
      "--display-name=Pub/Sub push delivery",
    ]),
    kept("source"),
    kept("secrets"),
    kept("roles"),
    made("secretsRing", `create the key ring ${secretsRing.name}`, () =>
      things.ring("create")(),
    ),
    ...[
      "buildProjectRoles",
      "buildRegistryWrite",
      "buildOnSourceBucket",
      "buildOnSecretsBucket",
      "buildOnRolesBucket",
      "buildActsAsPush",
      "operatorProjectRoles",
      "operatorActsAsBuild",
      "operatorOnSourceBucket",
      "operatorOnSecretsBucket",
      "operatorOnSecretsRing",
    ].flatMap(gives(rows)),
  ]),
  // What the person running setup holds on the project while it makes or
  // gives any of this, each outright. Setup neither grants nor takes them
  // away, and asks for none of them while nothing here is to change.
  roles: [
    "roles/browser",
    "roles/artifactregistry.admin",
    "roles/iam.serviceAccountAdmin",
    "roles/storage.admin",
    "roles/cloudkms.admin",
    "roles/resourcemanager.projectIamAdmin",
  ],
  authority: {
    id: "standingAuthority",
    capability: "operatorRoles",
    what: () => "slice 4 setup authority",
    read: things.project("get-iam-policy"),
    decide: (policy, { account, changing }) =>
      asked(policy, `user:${account}`, standing.roles, changing),
  },
  // Google makes each of its service agents when the service is first
  // used, so one that is not there yet is not a fault before a first
  // deployment. One that is there without its role is.
  agents: Object.fromEntries(
    Object.entries(serviceAgents).map(([name, { member, role }]) => [
      name,
      {
        id: `${name}Agent`,
        capability: `${name}Agent`,
        what: () => `Google's service agent for ${name}`,
        read: things.project("get-iam-policy"),
        decide: (policy, { projectNumber }) => {
          const agent = `serviceAccount:${member(projectNumber)}`;
          if (holds(policy, agent, role)) return;
          return (policy.bindings ?? []).some((binding) =>
            (binding.members ?? []).includes(agent),
          )
            ? ["MISSING", `without its default role ${role}`]
            : [
                "EXTERNAL",
                "not made yet: Google makes it when the service is first used. After a first deployment it must be there",
              ];
        },
      },
    ]),
  ),
};

// What a project that keeps a store in PostgreSQL holds for it: the one
// Cloud SQL instance, and for each kind of store its database, its login
// and the secret that holds the login's password, with what the build
// identity holds to grant them and the operator to read them, as the rows
// `blossm project check` and `blossm project setup` read them by, in the
// order setup reads them. Each is worked out from the instance as `sql`,
// with its name, its connection and its region, from what each of the
// `stores` has: its `database`, its `user`, its `secret` and the `version`
// of it that is bound, and from the `choices` config.yaml makes for the
// instance.
//
// Setup makes the instance, the databases and the secrets, and gives the
// roles. It never makes a login and never reads what a secret holds. Once
// whoever runs it says the logins are made, as `confirmed`, it gives each
// its password: `flow` is how far this one run has got with each store's,
// which nothing read can say.

// The label a password secret carries, which says how far its pairing with
// its login has got. It is no secret, and is all that is read of it.
export const passwordState = {
  key: "blossm-password-state",
  empty: "empty",
  writing: "writing-v1",
  paired: "paired-v1",
};
// The three states, and nothing else: the label's own name is none.
const passwordStates = [
  passwordState.empty,
  passwordState.writing,
  passwordState.paired,
];
// The only version a password secret ever has.
const passwordVersion = "1";
const databaseVersion = "POSTGRES_17";
// The machine an instance is made as, as its describe names it.
const mebibytes = (memory) =>
  Number.parseInt(memory, 10) * (memory.endsWith("GiB") ? 1024 : 1);
const tier = ({ cpu, memory }) => `db-custom-${cpu}-${mebibytes(memory)}`;
// The states an instance passes through on its way to RUNNABLE, and those
// it does not come back from by waiting.
const passing = ["PENDING_CREATE", "MAINTENANCE"];
const stuck = ["FAILED", "SUSPENDED", "PENDING_DELETE"];

// What an answer says only as what it is to be: nothing is taken for
// another kind of value than it is, and nothing is reached into that is
// not there.
const record = (value) =>
  value != null && typeof value == "object" && !Array.isArray(value);
const within = (value) => (record(value) ? value : {});
const text = (value) => typeof value == "string";
const flag = (value) => typeof value == "boolean";
// Whether an answer is a policy, and whether a secret's labels are labels,
// in the form each is said in. What is searched for in one is found in
// text as well as in a list, so nothing is looked for until the form is
// known: a policy is a record whose bindings, where it has any, are a
// list of records, each with a role, a list of members and, where it has
// one, a condition that says its expression.
export const formed = {
  policy: (found) =>
    record(found) &&
    (found.bindings === undefined ||
      (Array.isArray(found.bindings) &&
        found.bindings.every(
          (binding) =>
            record(binding) &&
            text(binding.role) &&
            Array.isArray(binding.members) &&
            binding.members.every(text) &&
            (binding.condition === undefined ||
              (record(binding.condition) &&
                text(binding.condition.expression))),
        ))),
  labels: (found) =>
    found.labels === undefined ||
    (record(found.labels) && Object.values(found.labels).every(text)),
};
export const unformed = ["UNKNOWN", "the answer is not in the form expected"];
// A row that reads a policy, deciding only from one that is a policy. The
// policy of a thing that is not there is not read, and is none.
const policied = (row) => ({
  ...row,
  decide: (policy, ...rest) =>
    policy === undefined || formed.policy(policy)
      ? row.decide(policy, ...rest)
      : unformed,
});
// A disk's size, which the API says as a string of digits.
const size = (value) =>
  (text(value) && /^[0-9]+$/.test(value)) ||
  (Number.isInteger(value) && value >= 0);
// Whether a name an answer carries is the one asked for, under the
// project's id or its number: Google names a thing under either.
const named = (name, { project, projectNumber }, path) =>
  text(name) &&
  [project, projectNumber]
    .filter((of) => of != null)
    .some((of) => name === `projects/${of}/${path}`);

// Everything an instance is held to, each as its name, the value found,
// the kind of value it is said as, whether it is as it is to be, and what
// is said when it is not. A value that is not there, or is not of its
// kind, says nothing.
//
// Those with no `profile` keep an instance safe and able to be recovered,
// and hold for any instance, whoever made it. Those with one are how setup
// makes an instance and no more than that: an instance that is there and
// differs in one is its owner's choice. One with `chosen` is compared with
// choices config.yaml makes, and is not compared while one is not made.
const settings = (found, { sql, choices }) => {
  const set = within(found.settings);
  const backup = within(set.backupConfiguration);
  const ip = within(set.ipConfiguration);
  const is = (expected) => (value) => value === expected;
  const hard = (name, value, kind, right, said) => ({
    name,
    value,
    kind,
    right,
    said,
  });
  const profile = (name, value, kind, right, said, chosen = []) => ({
    name,
    value,
    kind,
    right,
    said,
    chosen,
    profile: true,
  });
  return [
    hard(
      "connection",
      found.connectionName,
      text,
      is(sql.connection),
      "not the connection config.yaml names",
    ),
    hard("region", found.region, text, is(sql.region), `not in ${sql.region}`),
    hard(
      "version",
      found.databaseVersion,
      text,
      is(databaseVersion),
      "not PostgreSQL 17",
    ),
    // An instance its owner has stopped is still said to be RUNNABLE.
    hard(
      "activation policy",
      set.activationPolicy,
      text,
      is("ALWAYS"),
      "it is stopped: its activation policy is not ALWAYS",
    ),
    profile(
      "edition",
      set.edition,
      text,
      is("ENTERPRISE"),
      "not the Enterprise edition",
    ),
    profile(
      "machine",
      set.tier,
      text,
      (value) => value === tier(choices),
      "not the machine config.yaml chooses",
      ["cpu", "memory"],
    ),
    profile(
      "availability",
      set.availabilityType,
      text,
      (value) => value === choices.availability.toUpperCase(),
      "not the availability config.yaml chooses",
      ["availability"],
    ),
    profile("disk type", set.dataDiskType, text, is("PD_SSD"), "not on SSD"),
    profile(
      "disk size",
      set.dataDiskSizeGb,
      size,
      (value) => Number(value) >= choices.storageSize,
      "smaller than the storage config.yaml chooses",
      ["storageSize"],
    ),
    hard(
      "automatic storage increase",
      set.storageAutoResize,
      flag,
      is(true),
      "its storage does not increase by itself",
    ),
    hard("backups", backup.enabled, flag, is(true), "backups are off"),
    profile(
      "backup time",
      backup.startTime,
      text,
      (value) => value === choices.backupStartTime,
      "not backed up at the time config.yaml chooses",
      ["backupStartTime"],
    ),
    hard(
      "point-in-time recovery",
      backup.pointInTimeRecoveryEnabled,
      flag,
      is(true),
      "point-in-time recovery is off",
    ),
    hard(
      "deletion protection",
      set.deletionProtectionEnabled,
      flag,
      is(true),
      "deletion protection is off",
    ),
    hard(
      "connector enforcement",
      set.connectorEnforcement,
      text,
      is("REQUIRED"),
      "connections outside a connector are allowed",
    ),
    hard(
      "encryption mode",
      ip.sslMode,
      text,
      is("ENCRYPTED_ONLY"),
      "unencrypted connections are allowed",
    ),
    hard(
      "public address",
      ip.ipv4Enabled,
      flag,
      is(true),
      "has no public IPv4 address",
    ),
    // A list that is not there authorizes no network, as one that is empty.
    hard(
      "authorized networks",
      ip.authorizedNetworks ?? [],
      Array.isArray,
      (value) => !value.length,
      "networks are authorized to reach it",
    ),
  ];
};
// Whether a setting is said, and then whether it is as it is to be.
const said = ({ value, kind }) => value != null && kind(value);
const wrong = (setting) => said(setting) && !setting.right(setting.value);
// The choices config.yaml does not make for an instance.
const unchosen = ({ choices }) =>
  Object.keys(setupChoices.cloudSql).filter((key) => choices?.[key] == null);

// Whether an answer is the one secret's that was asked for.
const secretNamed = (found, facts, secret) =>
  record(found) && named(found.name, facts, `secrets/${secret}`);
const ofSecret = (found, facts, store) =>
  secretNamed(found, facts, facts.stores[store].secret);
// The versions of a secret as their numbers and states, or nothing where
// the list does not say one of them as a version of this very secret.
const versionStates = ["ENABLED", "DISABLED", "DESTROYED"];
const versionsOf = (listed, facts, store) =>
  versionsNamed(listed, facts, facts.stores[store].secret);
const versionsNamed = (listed, facts, secret) => {
  if (!Array.isArray(listed)) return undefined;
  const versions = listed.map((version) => {
    const number =
      record(version) && text(version.name)
        ? version.name.split("/").pop()
        : undefined;
    return /^[1-9][0-9]*$/.test(number ?? "") &&
      named(version.name, facts, `secrets/${secret}/versions/${number}`) &&
      versionStates.includes(version.state)
      ? { number, state: version.state }
      : undefined;
  });
  return versions.every(Boolean) ? versions : undefined;
};

// The four steps that give a login its password, by store, in their order.
const pairing = (store, from = 0) =>
  ["writing", "version", "login", "paired"]
    .slice(from)
    .map((step) => `${store}Password:${step}`);

const stored = (store) => ({
  // There, on the instance: nothing else of it is asked.
  [`${store}Database`]: {
    store,
    capability: "sqlDatabases",
    what: ({ stores }) => `database ${stores[store].database}`,
    read: things.database(store)("describe"),
    of: "sqlInstance",
    decide: (found, { project, sql, stores }) =>
      found === undefined
        ? ["MISSING", "not there", [`${store}Database`]]
        : record(found) &&
            found.name === stores[store].database &&
            found.instance === sql.instance &&
            found.project === project
          ? []
          : ["UNKNOWN", "the answer is not this database's"],
    absent: `${store}Database`,
  },
  // A login is made in SQL, and only SQL shows what it may do: no read
  // here reaches it. For the check it is always a person's to confirm. For
  // setup it is READY only for the one run whose owner says, as
  // `confirmed`, that the login was made as setup's own SQL makes it and
  // that the query setup prints answered true throughout, and only once
  // the instance and the database are READY.
  [`${store}Login`]: {
    store,
    capability: "sqlRoles",
    what: ({ stores }) => `database login ${stores[store].user}`,
    decide: (found, { stores, confirmed }, { status }) => {
      if (!confirmed)
        return [
          "EXTERNAL",
          `made and confirmed in SQL by a person: run the verification query project setup prints for ${stores[store].database}, and every value must be true`,
        ];
      // An instance that was adopted is there to be used: how it was
      // made is all that waits on a person.
      const waits = [
        status("sqlInstance") == "EXTERNAL" ? "READY" : status("sqlInstance"),
        status(`${store}Database`),
      ].filter((held) => held != "READY");
      if (!waits.length)
        return ["READY", "confirmed by whoever runs this, for this run alone"];
      return waits.includes("UNKNOWN")
        ? ["UNKNOWN", "the instance or its database could not be read"]
        : [
            "MISSING",
            "confirmed before the instance and its database were READY: run setup without --confirm-sql-roles first",
          ];
    },
  },
  [`${store}Secret`]: {
    store,
    capability: "passwordSecrets",
    what: ({ stores }) => `password secret ${stores[store].secret}`,
    read: things.secret(store)("describe"),
    decide: (found, facts) => {
      if (!ofSecret(found, facts, store))
        return ["UNKNOWN", "the answer is not this secret's"];
      const unsaid = ["UNKNOWN", "the answer does not say where it is kept"];
      const elsewhere = ["DRIFT", `not kept in ${facts.sql.region} alone`];
      const { replication } = found;
      if (!record(replication)) return unsaid;
      // Kept wherever Google chooses.
      if (!("userManaged" in replication)) return elsewhere;
      if (!record(replication.userManaged)) return unsaid;
      const replicas = replication.userManaged.replicas ?? [];
      if (
        !Array.isArray(replicas) ||
        replicas.some((replica) => !record(replica) || !text(replica.location))
      )
        return unsaid;
      if (replicas.length != 1 || replicas[0].location != facts.sql.region)
        return elsewhere;
    },
    absent: `${store}Secret`,
    needs: api("secretmanager"),
  },
  // Whether the secret holds the login's password: its one version, 1,
  // enabled, and the label that says the login was given the same. What it
  // holds is never read. Read from the secret's label and from the list
  // of its versions.
  [`${store}Password`]: {
    store,
    capability: "passwordSecrets",
    what: ({ stores }) =>
      `password secret ${stores[store].secret}, version ${stores[store].version}`,
    read: things.secret(store)("describe"),
    beside: ({ stores }) => [
      "secrets",
      "versions",
      "list",
      stores[store].secret,
    ],
    of: `${store}Secret`,
    decide: (secret, facts, { beside } = {}) => {
      const { stores, confirmed, flow } = facts;
      if (`${stores[store].version}` != passwordVersion)
        return [
          "DRIFT",
          `config.yaml pins a version that is not ${passwordVersion}, the only one project setup makes`,
        ];
      const stage = flow?.[store];
      if (stage == "unsure")
        return [
          "UNKNOWN",
          "a command that gives the password gave no sure answer: nothing shows whether the login has it, and it is not tried again",
        ];
      if (secret !== undefined && !ofSecret(secret, facts, store))
        return ["UNKNOWN", "the answer is not this secret's"];
      if (secret !== undefined && !formed.labels(secret)) return unformed;
      // A secret that is still to be made is empty.
      const label = secret
        ? within(secret.labels)[passwordState.key]
        : passwordState.empty;
      const versions = secret ? versionsOf(beside, facts, store) : [];
      if (!versions)
        return ["UNKNOWN", "the answer does not say what its versions are"];
      if (!passwordStates.includes(label))
        return [
          "DRIFT",
          `its ${passwordState.key} label is not one setup gives`,
        ];
      const one =
        versions.length == 1 &&
        versions[0].number == passwordVersion &&
        versions[0].state == "ENABLED";
      if (versions.length && !one)
        return [
          "DRIFT",
          `it does not hold version ${passwordVersion} alone, enabled`,
        ];
      // What this run has done so far, which only it knows. Only the run
      // that marked a secret from empty goes on to give it a version.
      if (stage == "claimed")
        return label == passwordState.writing && !versions.length
          ? ["MISSING", "being paired with its login", pairing(store, 1)]
          : ["UNKNOWN", "what was read does not show what this run did to it"];
      if (stage == "version-added" || stage == "sql-set") {
        if (label == passwordState.writing && one)
          return [
            "MISSING",
            "being paired with its login",
            pairing(store, stage == "sql-set" ? 3 : 2),
          ];
        if (!(stage == "sql-set" && label == passwordState.paired && one))
          return [
            "UNKNOWN",
            "what was read does not show what this run did to it",
          ];
      }
      const waiting = (from) =>
        confirmed === false
          ? ["EXTERNAL", "empty until its login is made and confirmed in SQL"]
          : [
              "MISSING",
              "holds no password yet",
              ...(confirmed ? [pairing(store, from)] : []),
            ];
      if (label == passwordState.paired)
        return one
          ? []
          : ["DRIFT", `marked as paired without version ${passwordVersion}`];
      if (label == passwordState.empty)
        return one
          ? ["DRIFT", "holds a version it is not marked as holding"]
          : waiting(0);
      // Marked by another run. With a version, nothing shows whether the
      // login was given it. With none, nothing shows that run has stopped:
      // were it taken over, both could store a version.
      return one
        ? [
            "UNKNOWN",
            "a run stopped while it gave the password: nothing shows whether the login has it, and it is not tried again",
          ]
        : [
            "MISSING",
            `marked as being given a password, and holds none: another run may be at work. If none is, label it ${passwordState.key}=${passwordState.empty} and run setup again`,
          ];
    },
  },
});

// The roles whoever runs setup holds on the project while it makes or
// gives any of this.
const postgresRoles = [
  "roles/browser",
  "roles/cloudsql.admin",
  "roles/secretmanager.admin",
  "roles/resourcemanager.projectIamAdmin",
];
const postgresRows = identified({
  sqlInstance: {
    capability: "sqlInstance",
    what: ({ sql }) => `Cloud SQL instance ${sql.instance}`,
    read: things.instance("describe"),
    // `making` is whether this run of setup makes the instance, or was
    // about to: one it makes is held to everything config.yaml chooses.
    // One that was there is adopted as it is, so long as it is safe.
    decide: (found, facts) => {
      const choices = facts.choices ?? {};
      const instance = within(found);
      // A choice config.yaml does not make is not compared.
      const all = settings(instance, { ...facts, choices }).filter(
        ({ chosen = [] }) => chosen.every((key) => choices[key] != null),
      );
      const held = all.filter(({ profile }) => !profile || facts.making);
      const conflicts = held.filter(wrong).map((setting) => setting.said);
      if (stuck.includes(instance.state))
        conflicts.push(`it is ${instance.state}`);
      if (conflicts.length) return ["DRIFT", conflicts.join(", ")];
      if (passing.includes(instance.state))
        return [
          "MISSING",
          `not RUNNABLE yet: it is ${instance.state}`,
          ["sqlInstanceRunning"],
        ];
      if (instance.state !== "RUNNABLE")
        return ["UNKNOWN", "the answer does not say it is RUNNABLE"];
      const unsaid = held
        .filter((setting) => !said(setting))
        .map(({ name }) => name);
      if (unsaid.length)
        return ["UNKNOWN", `the answer does not say its ${unsaid.join(", ")}`];
      // How it was made, where it was not made here: never a conflict,
      // and never said before anything above.
      const doubts = all
        .filter((setting) => !held.includes(setting))
        .filter((setting) => !said(setting) || wrong(setting))
        .map((setting) =>
          said(setting) ? setting.said : `its ${setting.name} is not said`,
        );
      if (doubts.length)
        return [
          "EXTERNAL",
          `not as project setup would make it: ${doubts.join(", ")}. Setup leaves it as it is: confirm it is as intended`,
        ];
    },
    // Made only as config.yaml chooses it: with a choice not made, it is
    // not setup's to make.
    absent: (facts) =>
      unchosen(facts).length
        ? undefined
        : ["sqlInstance", "sqlInstanceRunning"],
    gone: (facts) =>
      unchosen(facts).length
        ? `not there, and config.yaml chooses no ${unchosen(facts).join(", ")} for it: project setup makes an instance only as config.yaml chooses it`
        : "not there",
    needs: api("sqladmin"),
  },
  ...Object.fromEntries(
    Object.keys(names.stores).flatMap((store) => [
      ...Object.entries(stored(store)),
      [
        `${store}SecretAdmin`,
        policied({
          store,
          ...granted(
            `${store}SecretAdmin`,
            "buildSecretAdmin",
            ({ stores }) =>
              `build identity grants the password secret ${stores[store].secret}`,
            `${store}Secret`,
            "build",
          ),
        }),
      ],
    ]),
  ),
  // The build identity's leave to grant on the project, held to the one
  // role by the one condition: its title and its expression both. The same
  // role held any other way, with no condition or with another, conflicts,
  // beside the right one too.
  buildGrantsSqlClient: policied({
    capability: "buildGrantsSqlClient",
    what: () => "build identity grants the Cloud SQL client role",
    read: things.project("get-iam-policy"),
    decide: (policy, facts) => {
      const { role, condition } = grants.build.projectIam;
      const bindings = (policy.bindings ?? []).filter(
        (binding) =>
          binding.role == role &&
          (binding.members ?? []).includes(members.build(facts)),
      );
      if (!bindings.length)
        return ["MISSING", `lacks ${role}`, ["buildGrantsSqlClient"]];
      if (bindings.some((binding) => !heldToSqlClient(binding)))
        return [
          "DRIFT",
          `holds ${role} without the ${condition.title} condition`,
        ];
    },
  }),
  // What reads the instance, its databases and its secrets' labels,
  // versions and policies, and nothing a secret holds.
  operatorDatabaseRoles: policied(
    onProject(
      "operatorDatabaseRoles",
      "operatorRoles",
      "operator reads the database and its secrets",
      "operator",
      { roles: grants.operator.database },
    ),
  ),
});

// The SQL a person runs once for a store, connected to its database as an
// administrator, and the query that then says whether the login is as it
// is to be. Neither holds a password: the login is made with none. The
// first refuses a login that is already there, so none is ever taken over.
const handoff = (store, { stores }) => {
  const { database, user } = stores[store];
  const views = store == "viewStore";
  const can = (who, privilege) =>
    `has_database_privilege(${who}, '${database}', '${privilege}')`;
  return {
    database,
    create: [
      "BEGIN;",
      "DO $blossm$",
      "BEGIN",
      `  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${user}') THEN`,
      `    RAISE EXCEPTION '${user} already exists; do not replace it';`,
      "  END IF;",
      `  EXECUTE 'CREATE ROLE ${user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL';`,
      "END",
      "$blossm$;",
      `REVOKE ALL ON DATABASE ${database} FROM PUBLIC;`,
      `GRANT CONNECT, CREATE ON DATABASE ${database} TO ${user};`,
      ...(views ? ["CREATE EXTENSION IF NOT EXISTS pg_trgm;"] : []),
      "COMMIT;",
    ].join("\n"),
    verify: [
      "SELECT",
      [
        "r.oid IS NOT NULL AS role_exists",
        "COALESCE(r.rolcanlogin, false) AS login",
        "COALESCE(NOT r.rolsuper, false) AS nosuperuser",
        "COALESCE(NOT r.rolcreatedb, false) AS nocreatedb",
        "COALESCE(NOT r.rolcreaterole, false) AS nocreaterole",
        "COALESCE(NOT r.rolreplication, false) AS noreplication",
        "COALESCE(NOT r.rolbypassrls, false) AS nobypassrls",
        "NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) AS member_of_no_role",
        `COALESCE(${can("r.rolname", "CONNECT")}, false) AS connects`,
        `COALESCE(${can("r.rolname", "CREATE")}, false) AS creates`,
        `NOT ${can("'public'", "CONNECT")} AS public_connects_not`,
        `NOT ${can("'public'", "CREATE")} AS public_creates_not`,
        ...(views
          ? [
              "EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS pg_trgm",
            ]
          : []),
      ]
        .map((line) => `  ${line}`)
        .join(",\n"),
      `FROM (SELECT 1) AS one LEFT JOIN pg_roles r ON r.rolname = '${user}';`,
    ].join("\n"),
  };
};

const labelled = (store, state) => (facts) => [
  ...things.secret(store)("update")(facts),
  `--update-labels=${passwordState.key}=${state}`,
];
export const postgres = {
  rows: postgresRows,
  // Everything setup may do for PostgreSQL, in the order it does it. Each
  // `kind` beside `gcloud` is done another way:
  //   wait              reads the instance again until it is RUNNABLE
  //   claim             a command run on a secret only as it was just read
  //   password-version  a command given a password made here, as its input
  //   sql-password      a command given the same password and a new line
  // A password is 64 characters made for the one run, and is in no
  // argument: only whoever runs these two commands ever holds it. The last
  // step is taken `after` the same run has had both succeed, and never
  // otherwise.
  actions: Object.fromEntries([
    // Asked for and not waited on: making an instance takes minutes.
    made(
      "sqlInstance",
      `create the Cloud SQL instance ${names.sqlInstance}`,
      ({ sql, choices }) => [
        ...things.instance("create")({ sql }),
        `--database-version=${databaseVersion}`,
        "--edition=enterprise",
        `--cpu=${choices.cpu}`,
        `--memory=${choices.memory}`,
        `--region=${sql.region}`,
        `--availability-type=${choices.availability}`,
        "--assign-ip",
        "--connector-enforcement=REQUIRED",
        "--ssl-mode=ENCRYPTED_ONLY",
        "--storage-type=SSD",
        `--storage-size=${choices.storageSize}`,
        "--storage-auto-increase",
        "--backup",
        `--backup-start-time=${choices.backupStartTime}`,
        "--enable-point-in-time-recovery",
        "--deletion-protection",
        "--async",
      ],
    ),
    [
      "sqlInstanceRunning",
      {
        kind: "wait",
        does: `wait for ${names.sqlInstance} to be RUNNABLE`,
        row: "sqlInstance",
      },
    ],
    ...Object.entries(names.stores).map(([store, { database }]) =>
      made(`${store}Database`, `create the database ${database}`, (facts) =>
        things.database(store)("create")(facts),
      ),
    ),
    // Empty, and marked so.
    ...Object.entries(names.stores).map(([store, { passwordSecret }]) =>
      made(
        `${store}Secret`,
        `create the password secret ${passwordSecret}, empty`,
        (facts) => [
          ...things.secret(store)("create")(facts),
          "--replication-policy=user-managed",
          `--locations=${facts.sql.region}`,
          `--labels=${passwordState.key}=${passwordState.empty}`,
        ],
      ),
    ),
    ...Object.keys(names.stores).flatMap((store) =>
      gives(postgresRows)(`${store}SecretAdmin`),
    ),
    // The one role given under a condition. Its parts are set apart by a
    // colon, as gcloud takes them where one holds a comma.
    [
      "buildGrantsSqlClient",
      {
        kind: "gcloud",
        does: `give the build identity ${grants.build.projectIam.role} on the project, only to grant roles/cloudsql.client`,
        row: "buildGrantsSqlClient",
        who: "build",
        named: true,
        argv: (facts, member) => [
          ...things.project("add-iam-policy-binding")(facts),
          `--member=${member}`,
          `--role=${grants.build.projectIam.role}`,
          `--condition=^:^title=${grantsSqlClientOnly.title}:expression=${grantsSqlClientOnly.expression}`,
        ],
      },
    ],
    ...gives(postgresRows)("operatorDatabaseRoles"),
    ...Object.entries(names.stores).flatMap(
      ([store, { user, passwordSecret }]) => {
        const row = `${store}Password`;
        const [writing, version, login, paired] = pairing(store);
        return [
          [
            writing,
            {
              // Made on the secret as it was just read, and refused if
              // it has changed since: of two runs, one makes it.
              kind: "claim",
              store,
              does: `mark ${passwordSecret} as being given its password, if it is still as it was read`,
              row,
              read: things.secret(store)("describe"),
              // The etag of a secret that was read as this one, empty,
              // or nothing: an etag is taken only as the kind of thing
              // one is, since it becomes an argument.
              etag: (found, facts) =>
                ofSecret(found, facts, store) &&
                formed.labels(found) &&
                within(found.labels)[passwordState.key] ===
                  passwordState.empty &&
                text(found.etag) &&
                /^"?[A-Za-z0-9+/=_-]+"?$/.test(found.etag)
                  ? found.etag
                  : undefined,
              argv: (facts, member, etag) => [
                ...labelled(store, passwordState.writing)(facts),
                `--etag=${etag}`,
              ],
            },
          ],
          [
            version,
            {
              kind: "password-version",
              store,
              does: `store a new password as version ${passwordVersion} of ${passwordSecret}, given as the command's input and never shown`,
              row,
              argv: (facts) => [
                "secrets",
                "versions",
                "add",
                facts.stores[store].secret,
                "--data-file=-",
              ],
            },
          ],
          [
            login,
            {
              kind: "sql-password",
              store,
              does: `give the login ${user} the same password, as the command's input`,
              row,
              argv: (facts) => [
                "sql",
                "users",
                "set-password",
                facts.stores[store].user,
                `--instance=${facts.sql.instance}`,
                "--prompt-for-password",
              ],
            },
          ],
          [
            paired,
            {
              kind: "gcloud",
              store,
              after: "sql-set",
              does: `mark ${passwordSecret} as paired with its login`,
              row,
              argv: labelled(store, passwordState.paired),
            },
          ],
        ];
      },
    ),
  ]),
  roles: postgresRoles,
  authority: policied({
    id: "postgresAuthority",
    capability: "operatorRoles",
    what: () => "slice 5 setup authority",
    read: things.project("get-iam-policy"),
    decide: (policy, { account, changing }) =>
      asked(policy, `user:${account}`, postgresRoles, changing),
  }),
  // What whoever runs setup types to accept the instance, which is billed
  // from the moment it is made, and what they are shown of it first. No
  // price is said: none is known here.
  acceptance: ({ project, sql }) => `CREATE ${sql.instance} IN ${project}`,
  panel: ({ project, sql, choices }) => [
    "Cloud SQL begins billing as soon as this instance is created.",
    `Project: ${project}`,
    `Instance: ${sql.instance}`,
    `Region: ${sql.region}`,
    "Database: PostgreSQL 17, Enterprise edition",
    `Machine: ${choices.cpu} CPU, ${choices.memory}`,
    `Availability: ${choices.availability} (regional creates a standby)`,
    `Storage: ${choices.storageSize} GB SSD, automatic increase enabled`,
    `Backups: daily at ${choices.backupStartTime} UTC; point-in-time recovery enabled`,
    "Connectivity: public IPv4 through an enforced Cloud SQL connector; encrypted only",
    "Deletion protection: enabled",
    `Apply will require: ${postgres.acceptance({ project, sql })}`,
  ],
  handoff,
};

// Everything these commands know of every project, in the order setup sees
// to it: the baseline first.
export const slices = { baseline, standing, postgres };

// Everything setup may do to any project, in the order it does it.
export const changes = Object.assign(
  {},
  ...Object.values(slices).map(({ actions }) => actions),
);

// What a project holds for the procedures that are deployed to it to be
// reached by name and to sign: the one public DNS zone of the environment's
// domain, with DNSSEC on, the build identity's leave over that zone, and
// the key rings and signing keys the procedures declare. Unlike the slices
// above, what there is of it is the workspace's to say, so it is worked
// out from that: `zone` is the zone's name and its domain where a gateway
// is among the procedures, and `keys` the signing keys they declare, as
// `sharedKeys` gives them.
//
// Setup makes the zone, the rings and the keys, and gives the one role. It
// makes no record, no encryption key, no key of a stored secret and none
// of an event store's own, and gives no role on a key: those are a
// deployment's and `blossm secret create`'s. Nothing here changes, takes
// away or replaces a zone, a ring or a key that is there: a key is
// permanent, and one of another purpose or algorithm is in DRIFT for good.

// What Cloud KMS takes for the name of a ring or a key, and for a location.
// A dash first would read as an option where the name is an argument.
const kmsName = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,62}$/;
const kmsLocation = /^[a-z][a-z0-9-]{0,62}$/;
const nowhere = "global";

// The keys one procedure declares, each held to what a deployment takes:
// a ring, a name, a location where it is not `global`, and a use. `at` is
// where the procedure is in its workspace. What an entry says wrongly is
// never said back, only where it is.
export const declaredKeys = (keys, at) => {
  if (keys == null) return [];
  if (!Array.isArray(keys)) throw new Error(`${at}: keys must be a list.`);
  return keys.map((key, index) => {
    const wrong = (field, must) =>
      new Error(`${at}: keys[${index}]${field} must be ${must}.`);
    if (!record(key)) throw wrong("", "a ring, a name and a use");
    for (const field of ["ring", "name"])
      if (!text(key[field]) || !kmsName.test(key[field]))
        throw wrong(
          `.${field}`,
          "1 to 63 letters, digits, dashes and underscores, not starting with a dash",
        );
    if (
      key.location !== undefined &&
      (!text(key.location) || !kmsLocation.test(key.location))
    )
      throw wrong(".location", "a Cloud KMS location, such as us-east1");
    if (!text(key.use) || !Object.hasOwn(keyShapes, key.use))
      throw wrong(".use", `one of ${Object.keys(keyShapes).join(", ")}`);
    return {
      ring: key.ring,
      name: key.name,
      location: key.location ?? nowhere,
      use: key.use,
    };
  });
};
const tuple = ({ location, ring, name }) => `${location}/${ring}/${name}`;
const signs = ({ use }) => keyShapes[use] == keyShapes.sign;

// The signing keys the procedures given declare between them, each once,
// by location, ring and name, in that order. `procedures` are each where
// one is and the `keys` it declares. A key that one entry signs or
// verifies with and another encrypts or decrypts with is refused, since a
// key is of one purpose for good, and so is one that signs in the ring of
// the stored secrets, or in a ring of `reserved`: the rings, in `global`,
// a deployment makes for the event stores among the procedures, whose
// keys are the deployment's to make.
export const sharedKeys = (procedures, { reserved = [] } = {}) => {
  const declared = procedures.flatMap(({ at, keys }) =>
    declaredKeys(keys, at).map((key, index) => ({ ...key, at, index })),
  );
  const encrypting = new Set(declared.filter((key) => !signs(key)).map(tuple));
  const signing = declared.filter(signs);
  for (const key of signing) {
    const where = `${key.at}: keys[${key.index}]`;
    if (key.ring == secretsRing.name)
      throw new Error(
        `${where}.ring is ${secretsRing.name}, which holds the keys of stored secrets alone: a key that signs or verifies is kept in another ring.`,
      );
    if (key.location == nowhere && reserved.includes(key.ring))
      throw new Error(
        `${where}.ring is the key ring a deployment makes for an event store's own keys: a key that signs or verifies is kept in another ring.`,
      );
    if (encrypting.has(tuple(key)))
      throw new Error(
        `${where}.use signs or verifies with a key another entry encrypts or decrypts with: a key is of one purpose, for good.`,
      );
  }
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return [...new Map(signing.map((key) => [tuple(key), key])).values()]
    .map(({ location, ring, name }) => ({ location, ring, name }))
    .sort(
      (a, b) =>
        order(a.location, b.location) ||
        order(a.ring, b.ring) ||
        order(a.name, b.name),
    );
};

// The zone config.yaml names, with the domain it is of: the environment's
// prefix and the network. Either that is not a name is refused, and a zone
// name that is wrong is not said back.
export const zoneOf = ({ name, domain, env }) => {
  if (!text(domain) || !dnsName.test(domain))
    throw new Error(
      "config.yaml's network, after its environment's prefix, must be a domain name in lower case, such as example.test.",
    );
  if (!text(name) || !zoneName.test(name))
    throw new Error(
      `config.yaml vendors.cloud.gcp.dnsZones.${env || "<env>"} must name the Cloud DNS zone of ${domain}: 1 to 63 lower case letters, digits and dashes, starting with a letter and ending with a letter or a digit.`,
    );
  return { name, domain };
};

// A policy as it is to be set for a member to hold a role outright: all of
// it as it was read, its etag, version, audit configuration, conditions
// and every other binding and member among them, with the member added
// once to the binding of that role that has no condition, or in a binding
// of its own where there is none. `held` where the member holds the role
// already, and nothing for an answer that is not a policy or carries no
// etag: one is set only under the etag it was read with.
export const withRole = (policy, member, role) => {
  if (!formed.policy(policy) || !text(policy.etag) || !policy.etag) return;
  if (holds(policy, member, role)) return { held: true };
  const next = structuredClone(policy);
  const binding = (next.bindings ??= []).find(
    (binding) => binding.role == role && !binding.condition,
  );
  if (binding) binding.members.push(member);
  else next.bindings.push({ role, members: [member] });
  return { policy: next };
};

// What whoever runs setup holds on the project, each outright, while it
// makes or gives any of this: the first for any change, the second for the
// zone and its policy, the third for a ring or a key.
const reachRoles = {
  any: "roles/browser",
  dns: "roles/dns.admin",
  kms: "roles/cloudkms.admin",
};
// What a field of an answer is held to: the value found, whether it is as
// it is to be, and what is said where it is not. One that is not text says
// nothing.
const fields = (found, held) => {
  if (!record(found)) return unformed;
  const wrong = held
    .filter(([, value, right]) => text(value) && !right(value))
    .map(([, , , said]) => said);
  if (wrong.length) return ["DRIFT", wrong.join(", ")];
  const unsaid = held.filter(([, value]) => !text(value)).map(([name]) => name);
  if (unsaid.length)
    return ["UNKNOWN", `the answer does not say its ${unsaid.join(", ")}`];
};
const is = (expected) => (value) => value === expected;

export const dnsAndKeys = ({ zone, keys = [] } = {}) => {
  const dns = zone && zoneOf(zone);
  for (const { location, ring, name } of keys)
    if (
      ![ring, name].every((value) => text(value) && kmsName.test(value)) ||
      !text(location) ||
      !kmsLocation.test(location) ||
      ring == secretsRing.name
    )
      throw new Error("That is not a key project setup makes.");
  const rings = [
    ...new Map(
      keys.map(({ location, ring }) => [
        `${location}/${ring}`,
        { location, ring },
      ]),
    ).values(),
  ];
  const within_ = ({ location }) =>
    location == nowhere ? "" : ` in ${location}`;
  const ringId = ({ location, ring }) => `kms:ring:${location}/${ring}`;
  const keyId = (key) => `kms:key:${tuple(key)}`;
  const ringName = ({ location, ring }, project) =>
    `projects/${project}/locations/${location}/keyRings/${ring}`;
  const keyName = (key, project) =>
    `${ringName(key, project)}/cryptoKeys/${key.name}`;
  const zoned = (verb) => ["dns", "managed-zones", verb, dns.name];
  const ringed = (verb, { location, ring }) => [
    "kms",
    "keyrings",
    verb,
    ring,
    `--location=${location}`,
  ];
  const keyed = (verb, { location, ring, name }) => [
    "kms",
    "keys",
    verb,
    name,
    `--keyring=${ring}`,
    `--location=${location}`,
  ];
  const { purpose, algorithm, create } = keyShapes.sign;

  const rows = identified({
    ...(dns && {
      // Public, of the domain to the letter, and signed. One that is there
      // and is not is in DRIFT: it is never changed or made again.
      "dns:zone": {
        capability: "dnsZone",
        what: () => `DNS zone ${dns.name}`,
        read: () => zoned("describe"),
        decide: (found) =>
          fields(found, [
            ["name", found?.name, is(dns.name), "not the zone asked for"],
            [
              "DNS name",
              found?.dnsName,
              is(`${dns.domain}.`),
              `not the zone of ${dns.domain}`,
            ],
            ["visibility", found?.visibility, is("public"), "not public"],
            [
              "DNSSEC state",
              within(found?.dnssecConfig).state,
              is("on"),
              "DNSSEC is not on",
            ],
          ]),
        absent: "dns:zone",
        needs: api("dns"),
      },
      // The build identity's one role on the zone, outright: under a
      // condition it is not held. It holds no other role there, and the
      // zone's policy is not open to everyone.
      "dns:zoneAdmin": policied({
        capability: "buildZoneAdmin",
        what: () => "build identity administers the zone",
        read: () => zoned("get-iam-policy"),
        of: "dns:zone",
        who: "build",
        roles: grants.build.zone,
        needs: api("dns"),
        decide: (policy, facts) => {
          if (
            (policy?.bindings ?? []).some((binding) =>
              binding.members.some((member) => everyone.includes(member)),
            )
          )
            return ["DRIFT", "its policy is open to the public"];
          const member = members.build(facts);
          const others = strays(policy, member, grants.build.zone);
          if (others.length)
            return ["DRIFT", `the build identity holds ${others.join(", ")}`];
          const missing = lacking(policy, member, grants.build.zone);
          if (missing.length)
            return ["MISSING", `lacks ${missing.join(", ")}`, "dns:zoneAdmin"];
        },
      }),
    }),
    ...Object.fromEntries(
      rings.flatMap((ring) => [
        [
          ringId(ring),
          {
            capability: "applicationKeys",
            what: () => `key ring ${ring.ring}${within_(ring)}`,
            read: () => ringed("describe", ring),
            decide: (found, { project }) =>
              fields(found, [
                [
                  "name",
                  found?.name,
                  is(ringName(ring, project)),
                  "not this project's key ring",
                ],
              ]),
            absent: ringId(ring),
            needs: api("cloudkms"),
          },
        ],
        ...keys
          .filter((key) => ringId(key) == ringId(ring))
          .map((key) => [
            keyId(key),
            {
              capability: "applicationKeys",
              what: () => `key ${key.ring}/${key.name}${within_(key)}`,
              read: () => keyed("describe", key),
              of: ringId(ring),
              // Of a ring that is still to be made, nothing is read.
              decide: (found, { project }) =>
                found === undefined
                  ? ["MISSING", "not there", keyId(key)]
                  : fields(found, [
                      [
                        "name",
                        found?.name,
                        is(keyName(key, project)),
                        "not this project's key",
                      ],
                      [
                        "purpose",
                        found?.purpose,
                        is(purpose),
                        `its purpose is not ${purpose}`,
                      ],
                      [
                        "algorithm",
                        within(found?.versionTemplate).algorithm,
                        is(algorithm),
                        `its algorithm is not ${algorithm}`,
                      ],
                    ]),
              absent: keyId(key),
              needs: api("cloudkms"),
            },
          ]),
      ]),
    ),
  });

  // Everything setup may do here, in the order it does it: the zone, the
  // role on it, and then each ring with its keys after it. `asks` is the
  // role whoever runs setup holds for it. The role on the zone is the one
  // change that sets a policy: Cloud DNS has no command that adds to one.
  // Its `kind` is `zone-policy`: the zone's policy is read afresh, and set
  // as `merged` gives it, from a file `argv` is handed the place of.
  const actions = Object.fromEntries([
    ...(dns
      ? [
          [
            "dns:zone",
            {
              kind: "gcloud",
              does: `create the public DNS zone ${dns.name} of ${dns.domain}, with DNSSEC on`,
              row: "dns:zone",
              asks: reachRoles.dns,
              argv: () => [
                ...zoned("create"),
                `--dns-name=${dns.domain}.`,
                "--visibility=public",
                "--dnssec-state=on",
              ],
            },
          ],
          [
            "dns:zoneAdmin",
            {
              kind: "zone-policy",
              does: `give the build identity ${grants.build.zone[0]} on the DNS zone ${dns.name}: its policy is read again and set under the etag just read, with <build-identity> added and nothing else changed`,
              row: "dns:zoneAdmin",
              who: "build",
              asks: reachRoles.dns,
              read: () => zoned("get-iam-policy"),
              merged: (policy, member) =>
                withRole(policy, member, grants.build.zone[0]),
              argv: (facts, member, file) => [
                ...zoned("set-iam-policy"),
                `--policy-file=${file}`,
              ],
            },
          ],
        ]
      : []),
    ...rings.flatMap((ring) => [
      [
        ringId(ring),
        {
          kind: "gcloud",
          does: `create the key ring ${ring.ring}${within_(ring)}, which is permanent`,
          row: ringId(ring),
          asks: reachRoles.kms,
          argv: () => ringed("create", ring),
        },
      ],
      ...keys
        .filter((key) => ringId(key) == ringId(ring))
        .map((key) => [
          keyId(key),
          {
            kind: "gcloud",
            does: `create the signing key ${key.ring}/${key.name}${within_(key)}, which is permanent`,
            row: keyId(key),
            asks: reachRoles.kms,
            argv: () => [...keyed("create", key), ...create],
          },
        ]),
    ]),
  ]);

  return {
    rows,
    actions,
    roles: Object.values(reachRoles),
    // Asked for by what is to change: `planned` is every action that is.
    authority: policied({
      id: "dnsKeysAuthority",
      capability: "operatorRoles",
      what: () => "slice 6 setup authority",
      read: things.project("get-iam-policy"),
      decide: (policy, { account, changing, planned = [] }) =>
        asked(
          policy,
          `user:${account}`,
          [
            ...new Set([
              reachRoles.any,
              ...planned
                .filter((id) => Object.hasOwn(actions, id))
                .map((id) => actions[id].asks),
            ]),
          ],
          changing,
        ),
    }),
    // What is said before anything is changed, and whenever a plan is
    // made: every ring and key the procedures ask for, there already or
    // not, since none can ever be taken back. It holds nothing but what
    // the workspace says.
    manifest: ({ project }) =>
      keys.length
        ? [
            "Permanent KMS resources:",
            ...rings.flatMap((ring) => [
              `  ring ${ringName(ring, project)}`,
              ...keys
                .filter((key) => ringId(key) == ringId(ring))
                .map(
                  (key) =>
                    `  key  ${keyName(key, project)} purpose ${purpose} algorithm ${algorithm}`,
                ),
            ]),
          ]
        : [],
  };
};

// What a network built around another's core leans on in that core, as
// config.yaml says it for one environment: whether a registry of the
// core's is `named`, its parts as `core` where what is named is the core's
// registry and is in another project than this one, and whether the key
// the core gives the network is `keyed`: a root and the stored secret it
// is kept under, both named. Nothing for a network that is its own core:
// one whose config.yaml has no `core`, or names itself there.
//
// It holds nothing of the core's network, of the root or of the secret's
// name, so nothing made from it can say them. A network or a core's
// network that is not a domain name in lower case is refused, and so is a
// key that is not a root and a secret's name, each text where it is given:
// what was written instead is never said back.
export const satelliteOf = (
  { network, core, dependencies } = {},
  { env, project },
) => {
  if (core == null || (record(core) && core.network === network)) return;
  const domain = (value) => text(value) && dnsName.test(value);
  if (!record(core) || !domain(network) || !domain(core.network))
    throw new Error(
      "config.yaml's network and its core.network must each be a domain name in lower case, such as example.test.",
    );
  const registry = within(core.registries)[env];
  const repository = coreRepositoryOf(registry);
  const key = within(within(within(dependencies)[core.network]).keys)[env];
  const given = (value) => value != null;
  if (
    given(key) &&
    (!record(key) ||
      [key.root, key.secretName].some(
        (value) => given(value) && !(text(value) && value),
      ))
  )
    throw new Error(
      `config.yaml dependencies.<core-network>.keys.${env} must hold a root and a secretName, each text where it is given.`,
    );
  return {
    env,
    named: given(registry) && registry !== "",
    core: repository?.project == project ? undefined : repository,
    keyed: given(key) && given(key.root) && given(key.secretName),
  };
};

// What such a network holds in its core, for what `satelliteOf` gives, as
// the rows `blossm project check` and `blossm project setup` read it by:
// the core's repository, as it is described in the core's own `project`,
// and then the build identity's leave to read it, from the repository's
// policy; and under `key` the key the core gives the network, which no
// read reaches and setup has nothing to do with.
//
// The repository is the core's: nothing here makes or changes it. Its
// answer is held to its whole name and its format, each as text: one that
// is not a record, leaves either out or names another thing proves
// nothing, and only one that is this repository in another format
// conflicts. Its policy is read only `once` the repository is READY, and
// is held to its form whole. One that says no `bindings` holds none, as
// gcloud prints a policy nobody has been given a role in: the role is
// then MISSING, and so is the leave of whoever runs setup to give it.
//
// In that policy the build identity is to hold the one role outright, and
// may hold it under a condition too, which is left and does not count. Any
// other role of its there conflicts, and so does a policy open to
// everyone. What every other member holds there, the core's own build
// identity among them, is the core's and is not judged.
//
// The one action adds that role for that member, with no condition, and
// names the core's project itself: `planned` is its command as a plan says
// it, with nothing of the core's in it. `authority` asks whoever runs
// setup to hold the one role that sets that policy, outright, in the same
// policy, and only while the action is to be run: a role held on the
// core's project, through a group or under a condition is not looked for
// and does not count.
const repositoryAdmin = "roles/artifactregistry.admin";
export const satelliteAttachment = ({ env, named, core, keyed }) => {
  const [role] = grants.build.coreRepository;
  const repository = "satellite:coreRepository";
  const reads = "satellite:coreRegistryRead";
  const of = (verb) => () => things.repository(verb)({ repository: core });
  // The repository's policy, read in the core's project, and only once
  // the repository is READY.
  const policy = core && {
    read: of("get-iam-policy"),
    project: core.project,
    of: repository,
    once: true,
  };
  const giving = (to, member) => [
    ...things.repository("add-iam-policy-binding")({ repository: to }),
    `--project=${to.project}`,
    `--member=${member}`,
    `--role=${role}`,
    "--condition=None",
  ];
  return {
    rows: identified({
      [repository]: {
        capability: "coreRegistry",
        what: () => "core repository",
        ...(core && { read: of("describe"), project: core.project }),
        decide: (found) => {
          if (!named) return ["MISSING", unnamed(`core.registries.${env}`)];
          if (!core)
            return [
              "DRIFT",
              `config.yaml's core registry is not the repository ${names.repository} of another project's Artifact Registry`,
            ];
          if (!record(found) || !text(found.name) || !text(found.format))
            return unformed;
          if (
            found.name !==
            `projects/${core.project}/locations/${core.location}/repositories/${core.repository}`
          )
            return ["UNKNOWN", "the answer is not this repository's"];
          if (found.format !== repositoryFormat.toUpperCase())
            return ["DRIFT", "not Docker"];
        },
      },
      [reads]: {
        capability: "coreRegistryRead",
        what: () => "build identity reads the core registry",
        ...policy,
        who: "build",
        roles: grants.build.coreRepository,
        decide: (found, facts, { status }) => {
          if (found === undefined)
            return [
              status(repository),
              "not read until the core repository is READY",
            ];
          if (!formed.policy(found)) return unformed;
          if (
            (found.bindings ?? []).some((binding) =>
              binding.members.some((member) => everyone.includes(member)),
            )
          )
            return ["DRIFT", "its policy is open to the public"];
          const member = members.build(facts);
          const others = strays(found, member, grants.build.coreRepository);
          if (others.length)
            return ["DRIFT", `the build identity holds ${others.join(", ")}`];
          if (!holds(found, member, role))
            return ["MISSING", `lacks ${role}`, reads];
        },
      },
    }),
    key: {
      id: "satellite:nodeKey",
      capability: "nodeKey",
      what: () => "core node key",
      decide: () =>
        keyed
          ? [
              "EXTERNAL",
              "config names a root and encrypted-secret reference; registration and stored bytes are not read",
            ]
          : ["MISSING", unnamed(`dependencies.<core-network>.keys.${env}`)],
    },
    actions: core
      ? {
          [reads]: {
            kind: "gcloud",
            does: `give the build identity ${role} on the core repository`,
            row: reads,
            who: "build",
            // The project is said in the command itself, and is the core's.
            named: true,
            argv: (facts, member) => giving(core, member),
            planned: () =>
              giving(
                {
                  repository: core.repository,
                  location: "<core-location>",
                  project: "<core-project>",
                },
                "<satellite-build-member>",
              ),
          },
        }
      : {},
    roles: [repositoryAdmin],
    authority: {
      id: "satelliteAuthority",
      capability: "operatorRoles",
      what: () => "slice 8 setup authority",
      ...policy,
      decide: (found, { account, changing }) => {
        if (found !== undefined && !formed.policy(found)) return unformed;
        if (!changing)
          return ["READY", "not needed: there is nothing to change"];
        if (!holds(found, `user:${account}`, repositoryAdmin))
          return ["MISSING", `lacks ${repositoryAdmin} on the core repository`];
      },
    },
  };
};

// An IPv4 range as `<address>/<bits>`, as where it begins and how many
// addresses it holds, or nothing for anything else. `canonical` is whether
// it begins where a range of its size does.
const cidrOf = (value) => {
  const [, address, bits] =
    /^([0-9]{1,3}(?:\.[0-9]{1,3}){3})\/([0-9]{1,2})$/.exec(
      text(value) ? value : "",
    ) ?? [];
  if (!address || !isIPv4(address) || Number(bits) > 32) return;
  const base = address
    .split(".")
    .reduce((sum, part) => sum * 256 + Number(part), 0);
  const size = 2 ** (32 - Number(bits));
  return { base, size, bits: Number(bits), canonical: base % size == 0 };
};
const inside = (inner, outer) =>
  inner.base >= outer.base &&
  inner.base + inner.size <= outer.base + outer.size;
const overlaps = (a, b) => a.base < b.base + b.size && b.base < a.base + a.size;
// The ranges RFC 1918 sets apart for private networks.
const privateRanges = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];
const privately = (cidr) =>
  privateRanges.some((range) => inside(cidr, cidrOf(range)));
// The least a subnet Cloud Run attaches services to may hold: a /26.
const SUBNET_BITS = 26;
const subnetSized = (cidr) =>
  !!cidr && cidr.canonical && privately(cidr) && cidr.bits <= SUBNET_BITS;

// The range whoever runs setup gives for the service subnet, with
// --service-subnet-range: taken as it was given, or as every time the flag
// was given, and answered as the one range or as null for none. One given
// twice, or that is not a private range of /26 or larger written as a range
// begins, is refused, and what was given is never said back. It is in no
// file and in nothing setup prints.
export const subnetRange = (given) => {
  const values = given === undefined ? [] : [given].flat();
  if (values.length > 1)
    throw new Error("--service-subnet-range is given once.");
  if (values.length && !subnetSized(cidrOf(values[0])))
    throw new Error(
      `--service-subnet-range must be a private IPv4 range of /${SUBNET_BITS} or larger, within ${privateRanges.join(", ")}, written as the range begins: 10.20.0.0/24, say.`,
    );
  return values[0] ?? null;
};

// What an answer is held to, each as its name, the value found, the kind of
// value it is said as, whether it is as it is to be, and what is said where
// it is not. A conflict is said before anything that is not said at all.
const checked = (found, held) => {
  if (!record(found)) return unformed;
  const settings = held.map(([name, value, kind, right, told]) => ({
    name,
    value,
    kind,
    right,
    said: told,
  }));
  const conflicts = settings.filter(wrong).map((setting) => setting.said);
  if (conflicts.length) return ["DRIFT", conflicts.join(", ")];
  const unsaid = settings
    .filter((setting) => !said(setting))
    .map(({ name }) => name);
  if (unsaid.length)
    return ["UNKNOWN", `the answer does not say its ${unsaid.join(", ")}`];
};
const whole_ = (value) => Number.isInteger(value);
const texts = (value) => Array.isArray(value) && value.every(text);
const sameSet = (expected) => (value) =>
  value.length == expected.length &&
  expected.every((item) => value.includes(item));
// A link as Compute Engine gives it, and nothing else that ends the same
// way: in full, under its API with or without a version, or from
// `projects/` on. `implicit` also takes what follows the project alone,
// which is then this project: Google gives that form only for a firewall
// rule's network. `path` and `project` are patterns.
const linkOf = (
  path,
  project = "[a-z][-a-z0-9.:]*[a-z0-9]",
  implicit = false,
) =>
  new RegExp(
    `^((https://www\\.googleapis\\.com/compute/(v1/|beta/)?)?projects/${project}/)${implicit ? "?" : ""}${path}$`,
  );
const literally = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Whether a link Compute Engine gives names a thing of this project.
const linked =
  ({ project }, path, implicit) =>
  (value) =>
    text(value) &&
    linkOf(literally(path), literally(`${project}`), implicit).test(value);
const name_ = "[a-z]([-a-z0-9]*[a-z0-9])?";
// Whether an answer is a link at all, of some project: one that is not is
// not in the form expected, where one of another thing is wrong.
const link_ = (value) => text(value) && linkOf(".+").test(value);
const links_ = (value) => Array.isArray(value) && value.every(link_);

// What a project holds for the network its services may share, for the
// switches config.yaml sets, as the rows `blossm project check` and
// `blossm project setup` read it by and the actions setup may take, each in
// the order setup sees to it. With no switches there is nothing: no row, no
// read, no role and no action.
//
// With either switch on: the APIs, what the operator holds to read it all,
// and the VPC network in custom mode and its one subnet, which both share.
//
// With Redis on: the range set apart for Google's services and the
// connection that peers it, the two rules that let a service tagged for
// Redis reach Redis and no other private address, the two secrets a service
// is given and the build identity's leave to grant them, the Redis instance
// itself, and what the two secrets hold.
//
// With fixed outbound on: the network's default route to the internet, the
// router, the regional address and the NAT that sends the subnet out
// through it, and whether the address is seen in use.
//
// With a switch off, in a block that is there, only what it may have left
// that is billed is looked for, and nothing else of it is read. One that is
// there is a person's to remove, and none of those rows holds anything
// else back.
//
// Nothing here changes, replaces or removes a thing that is there. Every
// action makes one thing a read has shown is not there, or adds one role.
// No row and no action says a range, an address, a certificate or what a
// secret holds: what a secret holds is never read at all.
const net = serviceNetwork;
const cache = net.redis;
const egress = net.egress;
// The fewest ports the NAT gives each instance, which is its default.
const ports = 64;
// The ranges no service tagged for Redis may reach but Redis itself: every
// private, shared and reserved range.
const privateDestinations = [...privateRanges, "100.64.0.0/10", "240.0.0.0/4"];
// Either switch on enables the first two: the Redis API is read for what
// an off Redis switch may have left. Private services access is Redis's.
const networkApis = (switches) =>
  ["compute", "redis", ...(switches.redis ? ["servicenetworking"] : [])].map(
    api,
  );
// What whoever runs setup holds on the project, each outright, for the
// actions that are planned and no others.
const networkRoles = {
  apis: "roles/serviceusage.serviceUsageAdmin",
  network: "roles/compute.networkAdmin",
  firewall: "roles/compute.securityAdmin",
  redis: "roles/redis.admin",
  secrets: "roles/secretmanager.admin",
  viewers: "roles/resourcemanager.projectIamAdmin",
};
// The states an instance passes through on its way to READY, and the one
// it does not come back from.
const redisPassing = [
  "CREATING",
  "UPDATING",
  "REPAIRING",
  "MAINTENANCE",
  "IMPORTING",
  "FAILING_OVER",
];
const redisStuck = ["DELETING"];
const ids = {
  apis: "network:apis",
  viewers: "operatorNetworkRoles",
  vpc: "network:services-vpc",
  subnet: "network:services-subnet",
  range: "network:psa-range",
  connection: "network:psa-connection",
  allow: "network:redis-allow",
  deny: "network:private-deny",
  secret: (secret) => `cache:redis-secret:${secret}`,
  admin: (secret) => `cache:redis-secret-admin:${secret}`,
  redis: "cache:redis",
  ready: "cache:redis:ready",
  material: "cache:redis-material",
  version: (which) => `cache:redis-material:${which}`,
  route: "network:internet-route",
  router: "network:egress-router",
  address: "network:egress-address",
  nat: "network:egress-nat",
  observation: "network:egress-observation",
};
const reading = {
  vpc: () => ["compute", "networks", "describe", net.network],
  subnets: () => ["compute", "networks", "subnets", "list"],
  addresses: () => ["compute", "addresses", "list", "--global"],
  range: () => ["compute", "addresses", "describe", net.psaRange, "--global"],
  connection: () => [
    ...["services", "vpc-peerings", "list"],
    `--network=${net.network}`,
    `--service=${net.psaService}`,
  ],
  rule: (name) => () => ["compute", "firewall-rules", "describe", name],
  redis: ({ region }) => [
    ...["redis", "instances", "describe", cache.instance],
    `--region=${region}`,
  ],
  secret: (secret) => () => ["secrets", "describe", secret],
  versions: (secret) => () => ["secrets", "versions", "list", secret],
  routes: () => ["compute", "routes", "list"],
  egressAddress: ({ region }) => [
    ...["compute", "addresses", "describe", egress.address],
    `--region=${region}`,
  ],
  routers: ({ region }) => [
    ...["compute", "routers", "list"],
    `--regions=${region}`,
  ],
  nat: ({ region }) => [
    ...["compute", "routers", "nats", "describe", egress.nat],
    `--router=${egress.router}`,
    `--region=${region}`,
  ],
};
// The range set apart for Google's services, from the address that holds
// it, or nothing for one that is not a private /24.
const servicesRange = (address) => {
  const cidr = cidrOf(
    `${within(address).address}/${within(address).prefixLength}`,
  );
  return cidr && cidr.canonical && cidr.bits == 24 && privately(cidr)
    ? { cidr, text: `${address.address}/24` }
    : undefined;
};
// What a secret's versions come to. `none` is a secret that never held
// one, which is the only one a version is added to: the next would be
// version 1. `empty` is one that holds nothing now, and so is not billed.
// `one` is version 1 alone, enabled. A secret whose version 1 was
// destroyed is none of the three that setup can act on: the next version
// would be 2, which nothing is bound to, so it is a person's to remove.
const versionOne = (versions) => {
  const active = versions.filter(({ state }) => state != "DESTROYED");
  return {
    none: !versions.length,
    empty: !active.length,
    one:
      active.length == 1 &&
      active[0].number == cache.version &&
      active[0].state == "ENABLED",
  };
};

// Every range in use in a project, as the list of its subnets and the list
// of its global addresses give them: each subnet's own range and every
// secondary one, and each range set apart for a service. `own` leaves out
// the one thing a range is being held against the rest for. Nothing is
// answered where either list, or any range in it, cannot be read. This is
// the one place the ranges in use are worked out: a row that says whether
// a range is clear and the action that makes a subnet both ask it.
const rangesInUse = (subnets, addresses, own = {}) => {
  if (![subnets, addresses].every((l) => Array.isArray(l) && l.every(record)))
    return;
  const used = [
    ...subnets
      .filter((subnet) => !own.subnet?.(subnet))
      // One with no IPv4 range has none to overlap.
      .filter((subnet) => subnet.stackType !== "IPV6_ONLY")
      .flatMap((subnet) => [
        subnet.ipCidrRange,
        ...[subnet.secondaryIpRanges ?? []]
          .flat()
          .map((range) => within(range).ipCidrRange),
      ]),
    ...addresses
      .filter((address) => address.purpose == "VPC_PEERING")
      .filter((address) => !own.address?.(address))
      .map(({ address, prefixLength }) => `${address}/${prefixLength}`),
  ].map(cidrOf);
  return used.every(Boolean) ? used : undefined;
};
const clear = (cidr, used) => !used.some((other) => overlaps(cidr, other));
// The service subnet and the range set apart, each as it is found in its
// list.
const serviceSubnet = (facts) => (subnet) =>
  subnet.name === net.subnet &&
  text(subnet.region) &&
  (subnet.region === facts.region ||
    subnet.region.endsWith(`/regions/${facts.region}`));
const servicesAddress = (address) => address.name === net.psaRange;
// Everything a Redis instance is held to but where it is and what it is
// verified with, which wait for it to be READY.
const redisProfile = (found, facts) => [
  [
    "name",
    found.name,
    text,
    (value) =>
      named(
        value,
        facts,
        `locations/${facts.region}/instances/${cache.instance}`,
      ),
    "not this project's instance in this region",
  ],
  [
    "network",
    found.authorizedNetwork,
    text,
    (value) =>
      named(value, facts, `global/networks/${net.network}`) ||
      linked(facts, `global/networks/${net.network}`)(value),
    `not on the network ${net.network}`,
  ],
  [
    "connect mode",
    found.connectMode,
    text,
    is("PRIVATE_SERVICE_ACCESS"),
    "not reached by private services access",
  ],
  ["tier", found.tier, text, is("BASIC"), "not the Basic tier"],
  ["size", found.memorySizeGb, whole_, is(1), "not 1 GiB"],
  ["version", found.redisVersion, text, is("REDIS_7_2"), "not Redis 7.2"],
  ["AUTH", found.authEnabled, flag, is(true), "AUTH is off"],
  [
    "transit encryption",
    found.transitEncryptionMode,
    text,
    is("SERVER_AUTHENTICATION"),
    "TLS is not required",
  ],
  [
    "persistence",
    within(found.persistenceConfig).persistenceMode,
    text,
    is("DISABLED"),
    "persistence is on",
  ],
  ["port", found.port, whole_, is(cache.port), `its port is not ${cache.port}`],
];
// What a service is given to reach a READY instance with: its address, its
// port and every authority its certificate may be signed by, or nothing
// where the instance is not as it is to be, inside the range set apart.
const redisEndpoint = (found, address, facts) => {
  const range = servicesRange(address);
  const instance = within(found);
  const host = cidrOf(`${instance.host}/32`);
  const authorities = instance.serverCaCerts;
  if (
    !range ||
    instance.state !== "READY" ||
    checked(instance, redisProfile(instance, facts)) ||
    !host ||
    !inside(host, range.cidr) ||
    !Array.isArray(authorities) ||
    !authorities.length ||
    !authorities.every(
      (authority) =>
        record(authority) && text(authority.cert) && authority.cert,
    )
  )
    return;
  return {
    host: instance.host,
    port: cache.port,
    ca: authorities.map(({ cert }) => cert),
  };
};
// One of the two firewall rules, held to every part of it.
const ruled = (found, facts, { name, priority, ranges, allowed, denied }) =>
  checked(found, [
    ["name", found?.name, text, is(name), "not the rule asked for"],
    [
      "network",
      found?.network,
      text,
      linked(facts, `global/networks/${net.network}`, true),
      `not of the network ${net.network}`,
    ],
    ["direction", found?.direction, text, is("EGRESS"), "not an egress rule"],
    [
      "priority",
      found?.priority,
      whole_,
      is(priority),
      `its priority is not ${priority}`,
    ],
    [
      "target tags",
      found?.targetTags,
      texts,
      sameSet([cache.tag]),
      `not for the tag ${cache.tag} alone`,
    ],
    [
      "destination ranges",
      found?.destinationRanges,
      texts,
      sameSet(ranges),
      "its destinations are not the ones it is to have",
    ],
    [
      "rules",
      [found?.allowed ?? [], found?.denied ?? []],
      (value) =>
        value.every(
          (rules) =>
            Array.isArray(rules) &&
            rules.every(
              (rule) =>
                record(rule) &&
                text(rule.IPProtocol) &&
                (rule.ports === undefined || texts(rule.ports)),
            ),
        ),
      ([allows, denies]) =>
        JSON.stringify([
          allows.map(({ IPProtocol, ports = [] }) => [IPProtocol, ports]),
          denies.map(({ IPProtocol, ports = [] }) => [IPProtocol, ports]),
        ]) == JSON.stringify([allowed, denied]),
      "it does not allow or deny what it is to",
    ],
    ["disabled", found?.disabled ?? false, flag, is(false), "it is disabled"],
  ]);

// Each action with the role whoever runs setup holds to take it.
const asking = (role) => (entries) =>
  entries.map(([id, action]) => [id, { ...action, asks: role }]);
const made_ = (id, does, asks, argv, more) => [
  id,
  { kind: "gcloud", does, row: id, asks, argv, ...more },
];
// What is said of a thing an off switch may have left that is billed.
const retainedDetail =
  "it is retained while its switch is off, and may still be billed: remove it by hand once no revision uses it";

// What every switch shares, in a block that is there: what the operator
// holds to read it all, whichever way the switches are, since an off
// switch still has what it left looked for, and, while a switch is on,
// the APIs, the VPC network in custom mode and its one subnet.
const sharedNetwork = (switches) => {
  const viewers = [
    ...grants.operator.network,
    "roles/redis.viewer",
    "roles/secretmanager.viewer",
    ...(switches.redis ? ["roles/servicenetworking.viewer"] : []),
  ];
  const reads = {
    [ids.viewers]: policied(
      onProject(
        ids.viewers,
        "operatorRoles",
        "operator reads the service network",
        "operator",
        { roles: viewers },
      ),
    ),
  };
  const giveViewers = asking(networkRoles.viewers)(
    gives(identified(reads))(ids.viewers),
  );
  if (!switches.redis && !switches.fixedEgress)
    return {
      rows: identified(reads),
      actions: Object.fromEntries(giveViewers),
    };
  const rows = identified({
    [ids.apis]: {
      capability: "apis",
      what: () => "service network APIs",
      read: baseline.rows.apis.read,
      decide: (services) =>
        baseline.rows.apis
          .decide(services, { needed: networkApis(switches) })
          ?.with(2, ids.apis),
    },
    ...reads,
    // In custom mode, so that it has no subnet but the one made for it.
    [ids.vpc]: {
      capability: "serviceNetwork",
      what: () => `VPC network ${net.network}`,
      read: reading.vpc,
      decide: (found, facts) =>
        checked(found, [
          [
            "name",
            found?.name,
            text,
            is(net.network),
            "not the network asked for",
          ],
          [
            "self link",
            found?.selfLink,
            link_,
            linked(facts, `global/networks/${net.network}`),
            "not this project's network",
          ],
          [
            "subnet mode",
            found?.autoCreateSubnetworks,
            flag,
            is(false),
            "it makes its own subnets: it is not in custom mode",
          ],
        ]),
      absent: ids.vpc,
      needs: api("compute"),
    },
    // The one subnet services are attached to. Its range is whoever made
    // it's to choose, and is held only to being a private one of a size
    // Cloud Run takes.
    [ids.subnet]: {
      capability: "serviceNetwork",
      what: () => `subnet ${net.subnet}`,
      read: reading.subnets,
      beside: reading.addresses,
      of: ids.vpc,
      decide: (subnets, facts, { beside: addresses } = {}) => {
        if (subnets === undefined) return ["MISSING", "not there", ids.subnet];
        if (!Array.isArray(subnets) || !subnets.every(record)) return unformed;
        const own = serviceSubnet(facts);
        const found = subnets.find(own);
        if (!found) return ["MISSING", "not there", ids.subnet];
        const used = rangesInUse(subnets, addresses, { subnet: own });
        const held = checked(found, [
          [
            "network",
            found.network,
            link_,
            linked(facts, `global/networks/${net.network}`),
            `not of the network ${net.network}`,
          ],
          [
            "purpose",
            found.purpose,
            text,
            is("PRIVATE"),
            "not a regular private subnet",
          ],
          [
            "stack type",
            found.stackType ?? "IPV4_ONLY",
            text,
            is("IPV4_ONLY"),
            "not IPv4 alone",
          ],
          [
            "Private Google Access",
            found.privateIpGoogleAccess,
            flag,
            is(true),
            "Private Google Access is off",
          ],
          [
            "range",
            found.ipCidrRange,
            text,
            (value) => subnetSized(cidrOf(value)),
            `its range is not a private one of /${SUBNET_BITS} or larger`,
          ],
          [
            "range",
            found.ipCidrRange,
            text,
            (value) => !cidrOf(value) || !used || clear(cidrOf(value), used),
            "its range overlaps another in use in the project",
          ],
        ]);
        if (held) return held;
        if (!used)
          return ["UNKNOWN", "the ranges in use in the project were not read"];
      },
      absent: ids.subnet,
      needs: api("compute"),
    },
  });
  const actions = Object.fromEntries([
    made_(
      ids.apis,
      "enable the service network APIs",
      networkRoles.apis,
      () => ["services", "enable", ...networkApis(switches)],
    ),
    ...giveViewers,
    made_(
      ids.vpc,
      `create the VPC network ${net.network}, in custom mode`,
      networkRoles.network,
      () => [
        ...["compute", "networks", "create", net.network],
        "--subnet-mode=custom",
      ],
    ),
    // Made only with the range whoever runs setup gives, and only once
    // every subnet and every range set apart for a service has been read
    // and overlaps none of them.
    made_(
      ids.subnet,
      `create the subnet ${net.subnet}, with the range given and Private Google Access`,
      networkRoles.network,
      ({ region }, member, range) => [
        ...["compute", "networks", "subnets", "create", net.subnet],
        `--network=${net.network}`,
        `--region=${region}`,
        `--range=${range}`,
        "--enable-private-ip-google-access",
      ],
      {
        kind: "checked",
        stood: "<service-subnet-range>",
        reads: () => [reading.subnets(), reading.addresses()],
        given: ([subnets, addresses], { subnetRange: range }) => {
          const asked = cidrOf(range);
          if (!subnetSized(asked))
            return { failed: "no range was given for it" };
          const used = rangesInUse(subnets, addresses);
          if (!used) return { failed: "the ranges in use could not be read" };
          return clear(asked, used)
            ? { beside: range }
            : { failed: "the range given overlaps one in use" };
        },
      },
    ),
  ]);
  return { rows, actions };
};

// The Redis switch's own part. Off, in a block that is there, only what
// may still be billed is looked for, and nothing else is read: the
// instance, and a version of either secret. One that is there is a
// person's to remove, and none of those rows holds anything else back.
const redisPart = (switches) => {
  const secrets = Object.values(cache.secrets);
  if (!switches.redis) {
    const rows = identified({
      [ids.redis]: {
        capability: "redisCache",
        what: () => `Redis instance ${cache.instance}`,
        read: reading.redis,
        vacant: ["READY", "none, as its switch is off"],
        decide: (found, facts) =>
          record(found) &&
          named(
            found.name,
            facts,
            `locations/${facts.region}/instances/${cache.instance}`,
          )
            ? ["EXTERNAL", retainedDetail]
            : ["UNKNOWN", "the answer is not this instance's"],
      },
      ...Object.fromEntries(
        secrets.map((secret) => [
          ids.secret(secret),
          {
            capability: "redisSecrets",
            what: () => `Redis secret ${secret}`,
            read: reading.secret(secret),
            beside: reading.versions(secret),
            vacant: ["READY", "none, as its switch is off"],
            decide: (found, facts, { beside } = {}) => {
              if (!secretNamed(found, facts, secret))
                return ["UNKNOWN", "the answer is not this secret's"];
              const versions = versionsNamed(beside, facts, secret);
              if (!versions)
                return [
                  "UNKNOWN",
                  "the answer does not say what its versions are",
                ];
              return versionOne(versions).empty
                ? ["READY", "an empty secret, which is not billed"]
                : ["EXTERNAL", `a version of ${retainedDetail}`];
            },
          },
        ]),
      ),
    });
    return {
      rows,
      actions: {},
      // Each holds nothing back, whatever it says.
      audits: [ids.redis, ...secrets.map(ids.secret)],
    };
  }

  const rows = identified({
    // The /24 set apart for Google's services, which Redis is given an
    // address in. Read with every other range in the project, none of
    // which it may overlap: Google chose it, and what was there may have
    // changed since.
    [ids.range]: {
      capability: "serviceNetwork",
      what: () => `private services range ${net.psaRange}`,
      read: reading.subnets,
      beside: reading.addresses,
      of: ids.subnet,
      decide: (subnets, facts, { beside: addresses } = {}) => {
        if (subnets === undefined) return ["MISSING", "not there", ids.range];
        if (
          ![subnets, addresses].every(
            (l) => Array.isArray(l) && l.every(record),
          )
        )
          return unformed;
        const found = addresses.find(servicesAddress);
        if (!found) return ["MISSING", "not there", ids.range];
        const used = rangesInUse(subnets, addresses, {
          address: servicesAddress,
        });
        const held = checked(found, [
          [
            "network",
            found.network,
            link_,
            linked(facts, `global/networks/${net.network}`),
            `not of the network ${net.network}`,
          ],
          [
            "address type",
            found.addressType,
            text,
            is("INTERNAL"),
            "not an internal range",
          ],
          [
            "purpose",
            found.purpose,
            text,
            is("VPC_PEERING"),
            "not set apart for peering",
          ],
          ["prefix length", found.prefixLength, whole_, is(24), "not a /24"],
          [
            "address",
            found.address,
            text,
            () => found.prefixLength !== 24 || !!servicesRange(found),
            "its range is not a private one",
          ],
          [
            "address",
            found.address,
            text,
            () =>
              !servicesRange(found) ||
              !used ||
              clear(servicesRange(found).cidr, used),
            "its range overlaps another in use in the project",
          ],
        ]);
        if (held) return held;
        if (!used)
          return ["UNKNOWN", "the ranges in use in the project were not read"];
      },
      absent: ids.range,
      needs: api("compute"),
    },
    // The connection that peers that range with Google's services, and
    // the peering it made, which the network itself says the state of.
    [ids.connection]: {
      capability: "serviceNetwork",
      what: () => "private services connection",
      read: reading.vpc,
      beside: reading.connection,
      of: ids.range,
      decide: (vpc, facts, { beside: listed } = {}) => {
        if (vpc === undefined) return ["MISSING", "not there", ids.connection];
        if (facts.projectNumber == null)
          return ["UNKNOWN", "the project's number could not be read"];
        if (!Array.isArray(listed) || !listed.every(record)) return unformed;
        if (!listed.length) return ["MISSING", "not there", ids.connection];
        if (listed.length > 1)
          return ["DRIFT", "the network has more than the one connection"];
        const [found] = listed;
        const held = checked(found, [
          [
            "service",
            found.service,
            text,
            is(`services/${net.psaService}`),
            "not to Google's service networking",
          ],
          [
            "network",
            found.network,
            text,
            is(
              `projects/${facts.projectNumber}/global/networks/${net.network}`,
            ),
            `not of the network ${net.network}`,
          ],
          [
            "ranges",
            found.reservedPeeringRanges,
            texts,
            sameSet([net.psaRange]),
            `its ranges are not ${net.psaRange} alone`,
          ],
          ["peering", found.peering, text, () => true],
        ]);
        if (held) return held;
        const peerings = within(vpc).peerings ?? [];
        if (!Array.isArray(peerings) || !peerings.every(record))
          return unformed;
        const peering = peerings.find(({ name }) => name === found.peering);
        if (peering && !text(peering.state)) return unformed;
        if (peering?.state !== "ACTIVE")
          return [
            "MISSING",
            "its peering is not ACTIVE yet: run setup again once it is",
          ];
      },
      absent: ids.connection,
      needs: api("servicenetworking"),
    },
    // What lets a service tagged for Redis reach Redis, read beside the
    // range it allows, and what keeps it from every other private address.
    [ids.allow]: {
      capability: "serviceNetwork",
      what: () => `firewall rule ${cache.allow}`,
      read: reading.range,
      beside: reading.rule(cache.allow),
      of: ids.range,
      decide: (address, facts, { beside: found } = {}) => {
        if (address === undefined) return ["MISSING", "not there", ids.allow];
        const range = servicesRange(address);
        if (!range)
          return [
            "UNKNOWN",
            "the private services range is not as it is to be",
          ];
        return ruled(found, facts, {
          name: cache.allow,
          priority: 900,
          ranges: [range.text],
          allowed: [["tcp", [`${cache.port}`]]],
          denied: [],
        });
      },
      absent: ids.allow,
      needs: api("compute"),
    },
    [ids.deny]: {
      capability: "serviceNetwork",
      what: () => `firewall rule ${cache.deny}`,
      read: reading.rule(cache.deny),
      of: ids.vpc,
      decide: (found, facts) =>
        found === undefined
          ? ["MISSING", "not there", ids.deny]
          : ruled(found, facts, {
              name: cache.deny,
              priority: 1000,
              ranges: privateDestinations,
              allowed: [],
              denied: [["all", []]],
            }),
      absent: ids.deny,
      needs: api("compute"),
    },
    // The two secrets, each kept wherever Google chooses, and what the
    // build identity holds to let a service read it.
    ...Object.fromEntries(
      secrets.map((secret) => [
        ids.secret(secret),
        {
          capability: "redisSecrets",
          what: () => `Redis secret ${secret}`,
          read: reading.secret(secret),
          decide: (found, facts) => {
            if (!secretNamed(found, facts, secret))
              return ["UNKNOWN", "the answer is not this secret's"];
            // Exactly as Secret Manager says of one kept wherever Google
            // chooses: `automatic`, a record, and nothing beside it.
            const { replication } = found;
            if (!record(replication))
              return ["UNKNOWN", "the answer does not say where it is kept"];
            if ("userManaged" in replication || !("automatic" in replication))
              return ["DRIFT", "not kept wherever Google chooses"];
            if (
              !record(replication.automatic) ||
              Object.keys(replication).length != 1
            )
              return ["UNKNOWN", "the answer does not say where it is kept"];
          },
          absent: ids.secret(secret),
          needs: api("secretmanager"),
        },
      ]),
    ),
    ...Object.fromEntries(
      secrets.map((secret) => [
        ids.admin(secret),
        policied(
          granted(
            ids.admin(secret),
            "buildSecretAdmin",
            `build identity grants the Redis secret ${secret}`,
            secret,
            "build",
          ),
        ),
      ]),
    ),
    // The instance: read beside the range it is given an address in.
    [ids.redis]: {
      capability: "redisCache",
      what: () => `Redis instance ${cache.instance}`,
      read: reading.range,
      beside: reading.redis,
      of: ids.connection,
      decide: (address, facts, { beside: found } = {}) => {
        if (address === undefined)
          return ["MISSING", "not there", [ids.redis, ids.ready]];
        const instance = within(found);
        const held = checked(found, redisProfile(instance, facts));
        if (held?.[0] == "DRIFT" || !record(found)) return held;
        if (redisStuck.includes(instance.state))
          return ["DRIFT", `it is ${instance.state}`];
        if (redisPassing.includes(instance.state))
          return [
            "MISSING",
            `not READY yet: it is ${instance.state}`,
            [ids.ready],
          ];
        if (instance.state !== "READY")
          return ["UNKNOWN", "the answer does not say it is READY"];
        if (held) return held;
        const range = servicesRange(address);
        if (!range)
          return [
            "UNKNOWN",
            "the private services range is not as it is to be",
          ];
        const host = cidrOf(`${instance.host}/32`);
        if (!host) return ["UNKNOWN", "the answer does not say its host"];
        if (!inside(host, range.cidr))
          return ["DRIFT", "its host is not inside the private services range"];
        if (!redisEndpoint(found, address, facts))
          return ["UNKNOWN", "the answer does not say its server authorities"];
      },
      absent: [ids.redis, ids.ready],
      needs: api("redis"),
    },
    // What the two secrets hold: version 1 of each alone, enabled, which
    // is all that is read of either. What a version holds is not read, so
    // only the run that wrote both knows they are right.
    [ids.material]: {
      capability: "redisSecrets",
      what: () => "Redis connection and AUTH, version 1",
      read: reading.versions(cache.secrets.connection),
      beside: reading.versions(cache.secrets.auth),
      of: ids.secret(cache.secrets.connection),
      decide: (listed, facts, { beside, status, actions } = {}) => {
        const both = Object.keys(cache.secrets).map(ids.version);
        if (listed === undefined)
          return ["MISSING", "holds no version yet", both];
        const held = Object.entries(cache.secrets).map(([which, secret]) => {
          const versions = versionsNamed(
            which == "connection" ? listed : beside,
            facts,
            secret,
          );
          return versions && { which, ...versionOne(versions) };
        });
        if (!held.every(Boolean))
          return ["UNKNOWN", "the answer does not say what its versions are"];
        // Before anything else, and so before an instance is made: a
        // secret that has held a version and does not hold version 1 alone
        // can never be given it. The next version would have another
        // number, which no service is bound to.
        if (held.some(({ none, one }) => !none && !one))
          return [
            "DRIFT",
            held.some(({ empty }) => empty)
              ? `a secret's version ${cache.version} was destroyed, and its next would not be version ${cache.version}: delete the secret by hand, and setup makes it again`
              : `a secret does not hold version ${cache.version} alone, enabled`,
          ];
        // A version written for an instance that is no longer there is
        // never bound to another.
        if (
          held.some(({ one }) => one) &&
          actions?.(ids.redis)?.includes(ids.redis)
        )
          return [
            "DRIFT",
            "a secret holds a version, and there is no Redis instance: remove the version by hand before another instance is made",
          ];
        const missing = held
          .filter(({ none }) => none)
          .map(({ which }) => ids.version(which));
        if (missing.length)
          return ["MISSING", "a secret holds no version yet", missing];
        if (status?.(ids.redis) != "READY")
          return [
            "UNKNOWN",
            "the secrets hold their versions, and the instance is not READY",
          ];
        return Object.keys(cache.secrets).every(
          (which) => facts.flow?.[ids.version(which)] == "written",
        )
          ? ["READY", "written by this run, from the instance as it was read"]
          : [
              "EXTERNAL",
              "what the secrets hold is not read: only a service that connects with them, over TLS and with AUTH, shows they are right",
            ];
      },
      absent: Object.keys(cache.secrets).map(ids.version),
      needs: api("secretmanager"),
    },
  });

  const adding = (secret) => () => [
    "secrets",
    "versions",
    "add",
    secret,
    "--data-file=-",
  ];
  const actions = Object.fromEntries([
    made_(
      ids.range,
      `set apart the private services range ${net.psaRange}, a /24 Google chooses`,
      networkRoles.network,
      () => [
        ...["compute", "addresses", "create", net.psaRange, "--global"],
        "--purpose=VPC_PEERING",
        "--prefix-length=24",
        `--network=${net.network}`,
      ],
    ),
    // Given half an hour: peering a network takes minutes. What it did is
    // read afterwards whatever it answers.
    made_(
      ids.connection,
      "connect the network to Google's services over that range",
      networkRoles.network,
      () => [
        ...["services", "vpc-peerings", "connect"],
        `--network=${net.network}`,
        `--service=${net.psaService}`,
        `--ranges=${net.psaRange}`,
      ],
      { timeout: 30 * 60_000 },
    ),
    made_(
      ids.allow,
      `allow services tagged ${cache.tag} to reach Redis in that range`,
      networkRoles.firewall,
      (facts, member, range) => [
        ...["compute", "firewall-rules", "create", cache.allow],
        `--network=${net.network}`,
        "--direction=EGRESS",
        "--priority=900",
        `--target-tags=${cache.tag}`,
        `--destination-ranges=${range}`,
        "--action=ALLOW",
        `--rules=tcp:${cache.port}`,
      ],
      {
        kind: "checked",
        stood: "<validated-PSA-CIDR>",
        reads: () => [reading.range()],
        given: ([address]) =>
          servicesRange(address)
            ? { beside: servicesRange(address).text }
            : { failed: "the private services range is not as it is to be" },
      },
    ),
    made_(
      ids.deny,
      `keep services tagged ${cache.tag} from every other private address`,
      networkRoles.firewall,
      () => [
        ...["compute", "firewall-rules", "create", cache.deny],
        `--network=${net.network}`,
        "--direction=EGRESS",
        "--priority=1000",
        `--target-tags=${cache.tag}`,
        `--destination-ranges=${privateDestinations.join(",")}`,
        "--action=DENY",
        "--rules=all",
      ],
    ),
    ...secrets.map((secret) =>
      made_(
        ids.secret(secret),
        `create the Redis secret ${secret}, empty`,
        networkRoles.secrets,
        () => ["secrets", "create", secret, "--replication-policy=automatic"],
      ),
    ),
    ...asking(networkRoles.secrets)(
      secrets.flatMap((secret) => gives(rows)(ids.admin(secret))),
    ),
    // Asked for and not waited on. Billed from the moment it is made.
    made_(
      ids.redis,
      `create the Redis instance ${cache.instance}: Redis 7.2, Basic tier, 1 GiB, no persistence, AUTH and TLS required`,
      networkRoles.redis,
      ({ project, region }) => [
        ...["redis", "instances", "create", cache.instance],
        `--region=${region}`,
        "--tier=basic",
        "--size=1",
        "--redis-version=redis_7_2",
        `--network=projects/${project}/global/networks/${net.network}`,
        "--connect-mode=private-service-access",
        "--enable-auth",
        "--transit-encryption-mode=server-authentication",
        "--persistence-mode=disabled",
        "--async",
      ],
    ),
    [
      ids.ready,
      {
        kind: "wait",
        does: `wait for ${cache.instance} to be READY`,
        row: ids.redis,
        // It only reads.
        asks: [],
      },
    ],
    // Each written once, from the instance as it is read then, as the
    // command's input: neither is in an argument, a file or anything said.
    [
      ids.version("connection"),
      {
        kind: "redis-connection",
        does: `store where Redis is and the authorities that verify it as version ${cache.version} of ${cache.secrets.connection}, given as the command's input and never shown`,
        row: ids.material,
        asks: networkRoles.secrets,
        reads: (facts) => [reading.redis(facts), reading.range()],
        document: ([found, address], facts) =>
          redisEndpoint(found, address, facts),
        argv: adding(cache.secrets.connection),
      },
    ],
    [
      ids.version("auth"),
      {
        kind: "redis-auth",
        does: `store the instance's AUTH string as version ${cache.version} of ${cache.secrets.auth}, given as the command's input and never shown`,
        row: ids.material,
        // It reads the string from the instance and writes it to the secret.
        asks: [networkRoles.redis, networkRoles.secrets],
        fetch: ({ region }) => [
          ...["redis", "instances", "get-auth-string", cache.instance],
          `--region=${region}`,
        ],
        argv: adding(cache.secrets.auth),
      },
    ],
  ]);

  return {
    rows,
    actions,
    // What may be left to a person without holding anything else back.
    waits: [ids.material],
    // What whoever runs setup types to accept the instance, which is
    // billed from the moment it is made, and what they are shown of it
    // first. No price is said: none is known here.
    billed: [
      {
        id: ids.redis,
        acceptance: ({ project }) => `CREATE ${cache.instance} IN ${project}`,
        panel: ({ project, region }) => [
          "Memorystore for Redis begins billing as soon as this instance is created, and bills until it is deleted.",
          `Project: ${project}`,
          `Instance: ${cache.instance}`,
          `Region: ${region}`,
          "Profile: Redis 7.2, Basic tier, 1 GiB, no persistence, no standby",
          "Connectivity: private services access only; AUTH and TLS required",
          `Apply will require: CREATE ${cache.instance} IN ${project}`,
        ],
      },
    ],
  };
};

// The fixed outbound switch's own part. On, after what the switches
// share: the network's default route to the internet, which comes with the
// network and is never made here, the router, the regional address every
// service attached leaves by, and the Public NAT that sends the subnet's
// traffic out through that address alone. Off, in a block that is there,
// only the address and the NAT are looked for, which may still be billed:
// one that is there is a person's to remove, and neither row holds
// anything else back.
// What Google takes a setting left out to be. One given as null is not
// left out, and is held to its form like any other.
const leftOut = (value, otherwise) => (value === undefined ? otherwise : value);
const routerLink = ({ region }) => `regions/${region}/routers/${egress.router}`;
// The names of every NAT but fixed outbound's own that leaves no room for
// it: `translating`, each Public NAT on a router of the region on the
// services' network that already translates some range of its subnet, and
// `sharing`, each on any router of the region that already has its address
// among its own or those it drains. Google lets no two NATs do either, and
// the NAT setup would make could never be. Nothing is answered for a list
// or a NAT that is not in the form expected.
const theirNats = (routers, facts) => {
  // The whole list is held to its form before any of it is passed over:
  // a router or NAT that cannot be told apart could be the one in the way.
  const networkLink = (value) =>
    text(value) && linkOf(`global/networks/${name_}`).test(value);
  const subnetLink = (value) =>
    text(value) &&
    linkOf(`regions/[a-z][-a-z0-9]*/subnetworks/${name_}`).test(value);
  const selectors = [
    "ALL_SUBNETWORKS_ALL_IP_RANGES",
    "ALL_SUBNETWORKS_ALL_PRIMARY_IP_RANGES",
    "LIST_OF_SUBNETWORKS",
  ];
  const rangeSelectors = [
    "ALL_IP_RANGES",
    "PRIMARY_IP_RANGE",
    "LIST_OF_SECONDARY_IP_RANGES",
  ];
  const addressLinks = (ips) =>
    ips === undefined ||
    (Array.isArray(ips) &&
      ips.every(
        (ip) =>
          text(ip) &&
          linkOf(`regions/[a-z][-a-z0-9]*/addresses/${name_}`).test(ip),
      ));
  // A rule of a NAT: which traffic it matches, and the addresses or, for
  // a Private NAT, the ranges it sends that traffic from. Anything else
  // in it is not known, and so not passed over.
  const ruleFormed = (rule) =>
    record(rule) &&
    Object.keys(rule).every((key) =>
      ["ruleNumber", "description", "match", "action"].includes(key),
    ) &&
    whole_(rule.ruleNumber) &&
    (rule.match === undefined || text(rule.match)) &&
    (rule.description === undefined || text(rule.description)) &&
    // A rule sends from some pool: one that says none is not understood.
    record(rule.action) &&
    Object.values(rule.action).some(
      (pool) => Array.isArray(pool) && pool.length > 0,
    ) &&
    Object.keys(rule.action).every((key) =>
      [
        "sourceNatActiveIps",
        "sourceNatDrainIps",
        "sourceNatActiveRanges",
        "sourceNatDrainRanges",
      ].includes(key),
    ) &&
    [rule.action.sourceNatActiveIps, rule.action.sourceNatDrainIps].every(
      addressLinks,
    ) &&
    [rule.action.sourceNatActiveRanges, rule.action.sourceNatDrainRanges].every(
      (ranges) =>
        ranges === undefined ||
        (Array.isArray(ranges) && ranges.every(subnetLink)),
    );
  const natFormed = (nat) =>
    record(nat) &&
    text(nat.name) &&
    (nat.type === undefined || ["PUBLIC", "PRIVATE"].includes(nat.type)) &&
    [nat.natIps, nat.drainNatIps].every(addressLinks) &&
    (nat.rules === undefined ||
      (Array.isArray(nat.rules) && nat.rules.every(ruleFormed))) &&
    selectors.includes(nat.sourceSubnetworkIpRangesToNat) &&
    (nat.sourceSubnetworkIpRangesToNat == "LIST_OF_SUBNETWORKS"
      ? Array.isArray(nat.subnetworks)
      : nat.subnetworks === undefined || Array.isArray(nat.subnetworks)) &&
    (nat.subnetworks ?? []).every(
      (subnet) =>
        record(subnet) &&
        subnetLink(subnet.name) &&
        (subnet.sourceIpRangesToNat === undefined ||
          (Array.isArray(subnet.sourceIpRangesToNat) &&
            subnet.sourceIpRangesToNat.every((range) =>
              rangeSelectors.includes(range),
            ))),
    );
  if (
    !Array.isArray(routers) ||
    !routers.every(
      (router) =>
        record(router) &&
        text(router.name) &&
        networkLink(router.network) &&
        (router.nats === undefined ||
          (Array.isArray(router.nats) && router.nats.every(natFormed))),
    )
  )
    return;
  const onNetwork = routers.filter((router) =>
    linked(facts, `global/networks/${net.network}`)(router.network),
  );
  const ours = linked(
    facts,
    `regions/${facts.region}/subnetworks/${net.subnet}`,
  );
  const address = linked(
    facts,
    `regions/${facts.region}/addresses/${egress.address}`,
  );
  const others = (routers, which) =>
    routers.flatMap((router) =>
      (router.nats ?? [])
        .filter(
          (nat) =>
            !(router.name === egress.router && nat.name === egress.nat) &&
            which(nat),
        )
        .map((nat) => `${router.name}/${nat.name}`),
    );
  return {
    translating: others(
      onNetwork,
      (nat) =>
        (nat.type ?? "PUBLIC") == "PUBLIC" &&
        (nat.sourceSubnetworkIpRangesToNat != "LIST_OF_SUBNETWORKS" ||
          (nat.subnetworks ?? []).some(({ name }) => ours(name))),
    ),
    sharing: others(routers, (nat) =>
      [
        ...(nat.natIps ?? []),
        ...(nat.drainNatIps ?? []),
        ...(nat.rules ?? []).flatMap(({ action }) => [
          ...(action?.sourceNatActiveIps ?? []),
          ...(action?.sourceNatDrainIps ?? []),
        ]),
      ].some(address),
    ),
  };
};
const egressPart = (switches) => {
  if (!switches.fixedEgress)
    return {
      rows: identified({
        [ids.address]: {
          capability: "fixedEgress",
          what: () => `outbound address ${egress.address}`,
          read: reading.egressAddress,
          vacant: ["READY", "none, as its switch is off"],
          decide: (found, facts) =>
            record(found) &&
            text(found.selfLink) &&
            linked(
              facts,
              `regions/${facts.region}/addresses/${egress.address}`,
            )(found.selfLink)
              ? ["EXTERNAL", retainedDetail]
              : ["UNKNOWN", "the answer is not this address's"],
        },
        [ids.nat]: {
          capability: "fixedEgress",
          what: () => `Cloud NAT ${egress.nat}`,
          read: reading.nat,
          vacant: ["READY", "none, as its switch is off"],
          decide: (found) =>
            record(found) && found.name === egress.nat
              ? ["EXTERNAL", retainedDetail]
              : ["UNKNOWN", "the answer is not this NAT's"],
        },
      }),
      actions: {},
      audits: [ids.address, ids.nat],
    };
  const network = (facts) => linked(facts, `global/networks/${net.network}`);
  const rows = identified({
    // A route is never made or changed here: a network made in custom
    // mode has its own default route to the internet, and one that has
    // none, or has another taken before it, is a person's to see to.
    [ids.route]: {
      capability: "fixedEgress",
      what: () => `default route of ${net.network} to the internet`,
      read: reading.routes,
      of: ids.vpc,
      decide: (routes, facts) => {
        if (routes === undefined)
          return ["MISSING", "made with the network", ids.vpc];
        if (
          !Array.isArray(routes) ||
          !routes.every(
            (route) =>
              record(route) && link_(route.network) && text(route.destRange),
          )
        )
          return unformed;
        const defaults = routes.filter(
          (route) =>
            network(facts)(route.network) && route.destRange === "0.0.0.0/0",
        );
        if (
          !defaults.every(
            (route) =>
              whole_(route.priority) &&
              (route.tags === undefined || texts(route.tags)) &&
              (route.nextHopGateway === undefined ||
                text(route.nextHopGateway)),
          )
        )
          return unformed;
        const internet = (route) =>
          route.nextHopGateway !== undefined &&
          linked(
            facts,
            "global/gateways/default-internet-gateway",
          )(route.nextHopGateway);
        const open = defaults.filter(
          (route) => internet(route) && !route.tags?.length,
        );
        if (!open.length)
          return [
            "DRIFT",
            "it has no untagged default route to the internet, which setup does not make",
          ];
        const first = Math.min(...open.map(({ priority }) => priority));
        if (
          defaults.some((route) => !internet(route) && route.priority <= first)
        )
          return [
            "DRIFT",
            "another default route is taken before the one to the internet",
          ];
      },
      needs: api("compute"),
    },
    // Free: it holds the NAT and nothing else. It is read among every
    // router of the region, since another NAT that already translates the
    // subnet leaves no room for this one, and nothing is made, or
    // reserved, where one does.
    [ids.router]: {
      capability: "fixedEgress",
      what: () => `Cloud Router ${egress.router}`,
      read: reading.routers,
      of: ids.vpc,
      decide: (routers, facts) => {
        if (routers === undefined) return ["MISSING", "not there", ids.router];
        const theirs = theirNats(routers, facts);
        if (!theirs) return unformed;
        const drift = [
          ...(theirs.translating.length
            ? [
                `another Public NAT already translates ${net.subnet}: ${theirs.translating.join(", ")}`,
              ]
            : []),
          ...(theirs.sharing.length
            ? [
                `another NAT already has the address ${egress.address}: ${theirs.sharing.join(", ")}`,
              ]
            : []),
        ];
        if (drift.length) return ["DRIFT", drift.join("; ")];
        const found = routers.find(({ name }) => name === egress.router);
        return found === undefined
          ? ["MISSING", "not there", ids.router]
          : checked(found, [
              [
                "name",
                found?.name,
                text,
                is(egress.router),
                "not the router asked for",
              ],
              [
                "self link",
                found?.selfLink,
                link_,
                linked(facts, routerLink(facts)),
                "not this project's router in this region",
              ],
              [
                "network",
                found?.network,
                link_,
                network(facts),
                `not of the network ${net.network}`,
              ],
            ]);
      },
      absent: ids.router,
      needs: api("compute"),
    },
    // Billed from the moment it is reserved. Its address is held to being
    // one, and is never said.
    [ids.address]: {
      capability: "fixedEgress",
      what: () => `outbound address ${egress.address}`,
      read: reading.egressAddress,
      decide: (found, facts) => {
        if (found === undefined) return ["MISSING", "not there", ids.address];
        const held = checked(found, [
          [
            "self link",
            found?.selfLink,
            link_,
            linked(
              facts,
              `regions/${facts.region}/addresses/${egress.address}`,
            ),
            "not this project's address in this region",
          ],
          [
            "address type",
            found?.addressType,
            text,
            is("EXTERNAL"),
            "not an external address",
          ],
          [
            "IP version",
            leftOut(found?.ipVersion, "IPV4"),
            text,
            is("IPV4"),
            "not an IPv4 address",
          ],
          [
            "network tier",
            found?.networkTier,
            text,
            is("PREMIUM"),
            "not of the Premium tier",
          ],
          [
            "address",
            found?.address,
            text,
            (value) => isIPv4(value),
            "it holds no IPv4 address",
          ],
          [
            "status",
            found?.status,
            text,
            (value) => ["RESERVING", "RESERVED", "IN_USE"].includes(value),
            "it is neither reserved nor in use",
          ],
          [
            "users",
            leftOut(found?.users, []),
            links_,
            (users) =>
              users.every(linked(facts, routerLink(facts))) &&
              (found?.status == "IN_USE") == !!users.length,
            `it is not used by the router ${egress.router} alone, as its status says`,
          ],
        ]);
        if (held) return held;
        if (found.status == "RESERVING")
          return ["MISSING", "not reserved yet: run setup again once it is"];
      },
      absent: ids.address,
      needs: api("compute"),
    },
    // Public NAT for every range of the subnet, through that address
    // alone. What a person may choose of it besides, logging and more
    // ports for each instance, is said and holds nothing back.
    [ids.nat]: {
      capability: "fixedEgress",
      what: () => `Cloud NAT ${egress.nat}`,
      read: reading.nat,
      of: ids.router,
      decide: (found, facts) => {
        if (found === undefined) return ["MISSING", "not there", ids.nat];
        const held = checked(found, [
          ["name", found?.name, text, is(egress.nat), "not the NAT asked for"],
          [
            "type",
            leftOut(found?.type, "PUBLIC"),
            text,
            is("PUBLIC"),
            "not a Public NAT",
          ],
          [
            "address allocation",
            found?.natIpAllocateOption,
            text,
            is("MANUAL_ONLY"),
            "its addresses are not only those it is given",
          ],
          [
            "addresses",
            found?.natIps,
            links_,
            (value) =>
              value.length == 1 &&
              linked(
                facts,
                `regions/${facts.region}/addresses/${egress.address}`,
              )(value[0]),
            `its address is not ${egress.address} alone`,
          ],
          [
            "draining addresses",
            leftOut(found?.drainNatIps, []),
            links_,
            (value) => !value.length,
            "it drains an address",
          ],
          [
            "subnets translated",
            found?.sourceSubnetworkIpRangesToNat,
            text,
            is("LIST_OF_SUBNETWORKS"),
            "it does not translate the subnets it lists alone",
          ],
          [
            "subnets",
            found?.subnetworks,
            (value) =>
              Array.isArray(value) &&
              value.every(
                (subnet) =>
                  record(subnet) &&
                  link_(subnet.name) &&
                  texts(subnet.sourceIpRangesToNat),
              ),
            (value) =>
              value.length == 1 &&
              linked(
                facts,
                `regions/${facts.region}/subnetworks/${net.subnet}`,
              )(value[0].name) &&
              sameSet(["ALL_IP_RANGES"])(value[0].sourceIpRangesToNat),
            `it does not translate every range of ${net.subnet} alone`,
          ],
          [
            "endpoint types",
            leftOut(found?.endpointTypes, []),
            texts,
            (value) => !value.length || sameSet(["ENDPOINT_TYPE_VM"])(value),
            "its endpoints are not VMs alone",
          ],
          [
            "rules",
            leftOut(found?.rules, []),
            Array.isArray,
            (value) => !value.length,
            "it has rules of its own",
          ],
          [
            "dynamic port allocation",
            leftOut(found?.enableDynamicPortAllocation, false),
            (value) => typeof value == "boolean",
            () => true,
            "",
          ],
          [
            "logging",
            leftOut(found?.logConfig, {}),
            (value) =>
              record(value) &&
              ["undefined", "boolean"].includes(typeof value.enable),
            () => true,
            "",
          ],
          // Left out, Google gives 64, or 32 where ports are given out as
          // they are asked for.
          [
            "ports per instance",
            leftOut(
              found?.minPortsPerVm,
              found?.enableDynamicPortAllocation === true ? 32 : ports,
            ),
            whole_,
            (value) => value >= ports,
            `it gives each instance fewer than ${ports} ports`,
          ],
        ]);
        if (held) return held;
        const chosen = [
          ...(found.minPortsPerVm > ports
            ? [`more than ${ports} ports for each instance`]
            : []),
          ...(found.logConfig?.enable === true ? ["logging"] : []),
        ];
        if (chosen.length)
          return [
            "EXTERNAL",
            `${chosen.join(" and ")}: a person's choice, which setup does not make`,
          ];
      },
      absent: ids.nat,
      needs: api("compute"),
    },
    // Only a deployed service seen leaving through the address shows that
    // it does. Nothing here reads that.
    [ids.observation]: {
      capability: "fixedEgress",
      what: () => `outbound address ${egress.address} seen in use`,
      decide: () => [
        "EXTERNAL",
        `only a deployed service seen leaving through ${egress.address} shows it: compare the source address a request of one arrives with with that address`,
      ],
    },
  });
  const actions = Object.fromEntries([
    made_(
      ids.router,
      `create the Cloud Router ${egress.router} on ${net.network}, which is not billed`,
      networkRoles.network,
      ({ region }) => [
        ...["compute", "routers", "create", egress.router],
        `--region=${region}`,
        `--network=${net.network}`,
      ],
    ),
    // As late as it can be: billed from the moment it is made.
    made_(
      ids.address,
      `reserve the outbound address ${egress.address}, regional and of the Premium tier, billed from then on`,
      networkRoles.network,
      ({ region }) => [
        ...["compute", "addresses", "create", egress.address],
        `--region=${region}`,
        "--network-tier=PREMIUM",
      ],
    ),
    made_(
      ids.nat,
      `create the Public NAT ${egress.nat} on ${egress.router}, for every range of ${net.subnet}, through ${egress.address} alone`,
      networkRoles.network,
      ({ region }) => [
        ...["compute", "routers", "nats", "create", egress.nat],
        `--router=${egress.router}`,
        `--region=${region}`,
        `--nat-external-ip-pool=${egress.address}`,
        `--nat-custom-subnet-ip-ranges=${net.subnet}:ALL`,
        "--endpoint-types=ENDPOINT_TYPE_VM",
        `--min-ports-per-vm=${ports}`,
      ],
    ),
  ]);
  return {
    rows,
    actions,
    // A NAT a person has chosen more of, and the address seen in use.
    waits: [ids.nat, ids.observation],
    billed: [
      {
        id: ids.address,
        thing: "the address",
        acceptance: ({ project }) => `CREATE ${egress.address} IN ${project}`,
        panel: ({ project, region }) => [
          "A regional external address begins billing as soon as it is reserved, and bills until it is released. Cloud NAT adds charges for what it serves.",
          `Project: ${project}`,
          `Address: ${egress.address}`,
          `Region: ${region}`,
          `Profile: one static external IPv4 address, Premium tier, for Public NAT on ${net.subnet}`,
          `Apply will require: CREATE ${egress.address} IN ${project}`,
        ],
      },
    ],
  };
};

// What setup asks of whoever runs it for the actions it plans of the
// service network, and only those.
const networkAuthority = (actions) =>
  policied({
    id: "serviceNetworkAuthority",
    capability: "operatorRoles",
    what: () => "slice 7 setup authority",
    read: things.project("get-iam-policy"),
    decide: (policy, { account, changing, planned = [] }) =>
      asked(
        policy,
        `user:${account}`,
        [
          ...new Set(
            planned
              .filter((id) => Object.hasOwn(actions, id))
              // One role, several or none.
              .flatMap((id) => [actions[id].asks].flat()),
          ),
        ],
        changing,
      ),
  });

// What a project holds for the network its services may share, for the
// switches config.yaml sets: what they share, then each switch's own part,
// as one slice. `audits` are the rows that only say what an off switch has
// left, `waits` those that wait on what only a running service shows, and
// `billed` each thing that is billed from the moment it is made, with
// what whoever runs setup is shown of it and types to accept it.
export const networkSlice = (switches) => {
  if (!switches)
    return {
      rows: {},
      actions: {},
      roles: [],
      audits: [],
      waits: [],
      billed: [],
    };
  const parts = [
    sharedNetwork(switches),
    redisPart(switches),
    egressPart(switches),
  ];
  const actions = Object.assign({}, ...parts.map((part) => part.actions));
  return {
    rows: Object.assign({}, ...parts.map((part) => part.rows)),
    actions,
    roles: Object.values(networkRoles),
    authority: networkAuthority(actions),
    audits: parts.flatMap((part) => part.audits ?? []),
    waits: parts.flatMap((part) => part.waits ?? []),
    billed: parts.flatMap((part) => part.billed ?? []),
  };
};
// Whether any row found says an off switch has left something that may
// still be billed.
export const retained = (rows, switches) => {
  const { audits } = networkSlice(switches);
  return rows.some(
    ({ id, status }) => status == "EXTERNAL" && audits.includes(id),
  );
};
export const RETAINED = "RETAINED RESOURCES MAY STILL BILL";

// What a procedure that is not attached to the cache may still hold on its
// two secrets, in a block that is there: the reading its build gave its
// runtime identity while it was attached. No build takes that back, since
// an older revision may still be serving as that identity, so each is
// looked for here and is a person's to remove once none is. Like what an
// off switch has left, it holds nothing else back. `at` is where the
// procedure is in the workspace and `account` what it runs as, which no
// row says.
export const retainedCacheAccess = ({ at, account }) =>
  Object.values(cache.secrets).map((secret) =>
    policied({
      id: `cache:redis-access:${secret}:${at}`,
      capability: "redisSecrets",
      what: () => `access of ${at} to Redis secret ${secret}`,
      read: () => ["secrets", "get-iam-policy", secret],
      vacant: ["READY", "none: the secret is not there"],
      // Only the binding a build gives, which has no condition, is looked
      // for: one under a condition is someone else's, is left, and is not
      // said to be absent.
      decide: (policy) =>
        holds(policy, `serviceAccount:${account}`, cache.accessor)
          ? [
              "EXTERNAL",
              "its runtime identity may still read this secret: remove that by hand once no revision of it receives traffic",
            ]
          : ["READY", "no unconditional binding given by a deployment remains"],
    }),
  );

// The subnet a procedure names to send its private traffic into, as the row
// `blossm project check` reads it by: there, in the region, and of the
// network the procedure names with it. Nothing here makes or changes one:
// a network a procedure names is its owner's.
export const procedureSubnet = ({ network, subnet }) => ({
  capability: "vpcNetwork",
  what: () => `subnet ${subnet}`,
  read: ({ region }) => [
    "compute",
    "networks",
    "subnets",
    "describe",
    subnet,
    `--region=${region}`,
  ],
  decide: (found) =>
    `${found.network}`.split("/").pop() == network
      ? []
      : ["DRIFT", `not of the network ${network}`],
});

// Everything setup may do to one project, in the order it does it: what it
// may do to any, then what the workspace has it do for the zone and the
// keys given, and last, only where whoever runs it names the core's
// project, the one thing it may do in a core: `satellite` is then what
// `satelliteOf` gives.
// The reads of a core's project there are, each as its arguments: the two
// of `satelliteAttachment`, of the one repository. Whoever reads for a
// satellite holds every read of that project to being one of these.
export const coreReads = (satellite) =>
  satellite?.core
    ? Object.values(satelliteAttachment(satellite).rows).map((row) =>
        row.read(),
      )
    : [];

export const changesFor = (declared, satellite, switches) => ({
  ...changes,
  ...dnsAndKeys(declared).actions,
  ...networkSlice(switches).actions,
  ...(satellite && satelliteAttachment(satellite).actions),
});
