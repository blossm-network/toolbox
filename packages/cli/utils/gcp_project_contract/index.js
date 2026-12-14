import { createHash } from "node:crypto";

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
  return read(value, setupChoices, path);
};

// What a project is under and the account that pays for it, as whoever
// runs `blossm project check` or `blossm project setup` gives them with
// --parent and --billing-account. config.yaml never holds either, and
// nothing else is a source for them: a workspace can be public, and these
// are not said in it or in anything these commands print. Each is taken as
// it was given, or as every time its flag was given, and answered as the
// one value or as null for none. One given twice, or not in its one form,
// is refused, and what was given is never said back.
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
      // Sets who may call a service, which run.developer may not.
      "roles/run.admin",
      // Queues and their policies, and nothing of the tasks in them.
      "roles/cloudtasks.queueAdmin",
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
      // Reads the region's CPU limit, for `blossm project check`.
      "roles/cloudquotas.viewer",
    ],
    buildIdentity: ["roles/iam.serviceAccountUser"],
    sourceBucket: ["roles/storage.objectAdmin"],
    secretsBucket: ["roles/storage.objectAdmin"],
    secretsRing: ["roles/cloudkms.admin", "roles/cloudkms.cryptoKeyEncrypter"],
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
    "parent",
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
      "--clear-vpc-connector",
      "--clear-network",
      "--subnet",
      "--vpc-egress",
      "--no-allow-unauthenticated",
      "--invoker-iam-check",
    ],
    {
      "--image": ["registry"],
      "--service-account": ["runtimeIdentity", "buildActsAsRuntime"],
      "--add-cloudsql-instances": ["sqlInstance", "sqlDatabases", "sqlRoles"],
      "--set-secrets": ["passwordSecrets"],
      "--vpc-connector": ["vpcConnector"],
      "--network": ["vpcNetwork"],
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
  ]),
  "gcloud compute backend-services add-backend": operation(
    ["compute"],
    balancer,
    ["--network-endpoint-group", "--network-endpoint-group-region"],
  ),
  "gcloud compute backend-services update": operation(["compute"], balancer, [
    "--security-policy",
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

// The words a command begins with, before its first flag, and the names of
// the flags it is given.
const command = (tool, args) => {
  const strings = args.filter((arg) => typeof arg == "string");
  const index = strings.findIndex((arg) => arg.startsWith("-"));
  return {
    words: [tool, ...(index == -1 ? strings : strings.slice(0, index))].join(
      " ",
    ),
    flags: strings
      .filter((arg) => arg.startsWith("--"))
      .map((arg) => arg.split("=")[0]),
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
export const prerequisites = (step) =>
  stepCommands(step).map(({ words, flags }) => {
    const key = Object.keys(operations)
      .filter((key) => words == key || words.startsWith(`${key} `))
      .sort((a, b) => b.length - a.length)[0];
    if (!key)
      throw new Error(
        `No one has said what \`${words}\` asks of a project: add it to the operations of @blossm/gcp-project-contract.`,
      );
    const { apis: called, needs, flags: known, asks } = operations[key];
    const unknown = flags.filter(
      (flag) => !plain.includes(flag) && !known.includes(flag) && !asks[flag],
    );
    if (unknown.length)
      throw new Error(
        `No one has said what \`${key} ${unknown.join(" ")}\` asks of a project: add the flag to the operations of @blossm/gcp-project-contract.`,
      );
    return {
      command: key,
      apis: called,
      needs: [
        ...new Set([...needs, ...flags.flatMap((flag) => asks[flag] ?? [])]),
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
// A row that is MISSING names the action that would make it READY, as a
// third answer or as `absent` for a thing a read shows is not there. Only
// those are setup's to change. A project that is not there, billing that is
// off and anything in DRIFT name none, and are never changed.
const repositoryFormat = "docker";
// What is said of a thing config.yaml does not name, with where to name it.
export const unnamed = (path) => `config.yaml names none: ${path}`;
export const baseline = {
  rows: {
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
      read: ({ repository }) => [
        "artifacts",
        "repositories",
        "describe",
        repository.repository,
        `--location=${repository.location}`,
      ],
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
      read: ({ project }) => ["projects", "get-iam-policy", project],
      decide: (policy, { account, changing }) => {
        const member = `user:${account}`;
        const broad = grants.operator.never.filter((role) =>
          holds(policy, member, role),
        );
        if (broad.length) return ["DRIFT", `holds ${broad.join(", ")}`];
        const missing = lacking(policy, member, baseline.roles);
        if (missing.length)
          return changing
            ? ["MISSING", `lacks ${missing.join(", ")}`]
            : ["READY", "not needed: there is nothing to change"];
      },
    },
  },
  // The rows whose reads everything else waits for, in the order they are
  // made, one at a time. The APIs come first: what is on decides what the
  // project's own two reads are charged to.
  bootstrap: ["apis", "project", "billing", "authority"],
  actions: {
    // Every baseline API in one command, which enabling again does not fail.
    apis: {
      does: "enable the baseline APIs",
      argv: () => ["services", "enable", ...apis.baseline],
    },
    // Not a command to run twice: it is run only for a repository a read
    // has shown is not there.
    registry: {
      does: `create the registry ${names.repository}`,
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
    number: { does: "write the project's number to config.yaml" },
  },
  // What the person running setup holds on the project while it changes
  // anything, each outright. Setup neither grants nor takes them away.
  roles: [
    "roles/browser",
    "roles/serviceusage.serviceUsageAdmin",
    "roles/artifactregistry.admin",
  ],
};
