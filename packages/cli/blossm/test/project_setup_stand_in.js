import fs from "node:fs";

import {
  apis,
  baseline,
  dnsAndKeys,
  postgres,
  redisNetworking,
  standing,
} from "@blossm/gcp-project-contract";

import {
  networkAnswer,
  networkChange,
  networkState,
} from "./project_network_stand_in.js";

import {
  BILLED,
  BILLING,
  DESCRIBE,
  LEAK,
  N,
  P,
  POLICY,
  R,
  SERVICES,
  bootstrap,
  denied,
  exhausted,
  failure,
  parent,
  shared,
  usageOff,
} from "./project_check_stand_in.js";

// A project as `blossm project setup` reads and changes it, for tests. gcloud
// is stood in for by `run`: it is handed each command's arguments, answers a
// read from what the project holds, and makes a change to what it holds. It
// knows the reads and the changes setup makes, and fails anything else: a
// command it does not know, one given a flag it does not take, and one that
// adds to a policy without saying that no condition is meant. Every name is
// made up, and nothing here reaches Google Cloud.
//
// It holds setup to how a project is read. The first four reads come one at
// a time and in their order, each time the project is looked at afresh. The
// project's own two are charged to the project when, and only when, it has
// both Service Usage and Cloud Resource Manager on. And what needs an API
// fails until the project has it on: the list of its APIs without Service
// Usage, with the words taken for that; the registry, read or made, without
// Artifact Registry; an identity without IAM, a bucket without Cloud
// Storage, a key ring without Cloud KMS. Enabling APIs is taken to work
// with none on: that is an assumption, like the words.
//
// And it holds setup to making its changes one at a time: a command that
// arrives while a change is still being made fails.
//
// What it says of a thing that is not there, the shape of each answer and
// what making a thing twice does are assumptions too, each marked below:
// no real gcloud has been asked.
//
// For a store kept in PostgreSQL it holds the one Cloud SQL instance, as
// the command that made it asked for it and no more, on its way to
// RUNNABLE for as many reads as `creating` says; the databases on it; the
// password secrets, each with where it is kept, its labels, its versions
// and its policy; and the logins a person made in SQL, which nothing here
// makes. The two commands a password is handed to are given it as their
// input. Of that it keeps only what cannot say the password, and nothing
// made from it: how many bytes came, whether they were all lower case
// hexadecimal, where the new lines were, and whether what a login was
// given was, byte for byte, what its secret had been given. For that last
// it holds, outside the project and only until the login is given it, the
// very buffer setup handed over, which setup clears: it copies nothing.
// A secret carries an etag that changes whenever its labels do, and a
// label is changed under an etag only while that is still the secret's.
//
// For what procedures share it holds the managed zones, each with its DNS
// name, its visibility, its DNSSEC state and a policy that carries an etag
// and whatever else it was set with; and the keys, by location, ring and
// name, each with its purpose and algorithm, in the rings it already
// held. A zone's policy is set whole, from the file the command names,
// which is read there and then: the file is to be this user's alone, the
// policy in it to carry the etag the zone's policy has, and what it holds
// becomes the zone's policy, bindings, conditions and all.
//
// For a network built around another's core it holds, apart from the
// project, the one thing of the core's project a command may be of: the
// core's repository, with its format and the bindings of its policy. Of
// that project it knows three commands to the letter, and no other: the
// repository described, its policy read, and the one role added to that
// policy for this project's build identity, with no condition. Any other
// command that names the core's project anywhere fails, and is written
// down under `strangers` for a test to hold to there being none.
export const OPERATOR = "setup-operator@example.test";
export const member = `user:${OPERATOR}`;
// The two identities every project has, as a policy names the first.
export const BUILD = `blossm-build@${P}.iam.gserviceaccount.com`;
export const PUSH = `cloud-run-pubsub-invoker@${P}.iam.gserviceaccount.com`;
export const builder = `serviceAccount:${BUILD}`;
export const SOURCE = `${P}_cloudbuild`;
export const SECRETS = `${P}-secrets`;
export const ROLES = `${P}-roles`;
const RING = "global/secrets-bucket";
const BLOSSM = `${R}/blossm`;
export { BILLING, LEAK, N, P, R };

// The core's project and where its repository is, as config.yaml names
// them in tests, the core's own build identity as a policy names it, and
// the three commands known of it, each without its account and format.
export const CORE = "example-core-development";
export const CORE_R = "europe-west4";
export const coreBuilder = `serviceAccount:blossm-build@${CORE}.iam.gserviceaccount.com`;
const cored = (verb) =>
  `artifacts repositories ${verb} blossm --location=${CORE_R} --project=${CORE}`;
export const CORE_DESCRIBED = cored("describe");
export const CORE_POLICY = cored("get-iam-policy");
export const CORE_GRANT = `${cored("add-iam-policy-binding")} --member=${builder} --role=roles/artifactregistry.reader --condition=None`;
// A project beside the core its network is built around, as the core's
// owner leaves the repository: made, written to by the core's own build
// identity, and with whoever runs setup given the one role that sets its
// policy, on the repository itself.
export const attachable = (state) => {
  state.core = {
    format: "DOCKER",
    bindings: [
      { role: "roles/artifactregistry.writer", members: [coreBuilder] },
      { role: "roles/artifactregistry.admin", members: [member] },
    ],
  };
  return state;
};
// And with the build identity given its one role there, as setup leaves it.
export const attached = (state) => {
  attachable(state).core.bindings.push({
    role: "roles/artifactregistry.reader",
    members: [builder],
  });
  return state;
};

// The APIs of a project that can be charged for its own reads, and has no
// Artifact Registry yet.
const fresh = [
  "logging.googleapis.com",
  "storage.googleapis.com",
  "serviceusage.googleapis.com",
  "cloudresourcemanager.googleapis.com",
];

// The project as its owner hands it over: made, under its parent, paid for,
// with the roles setup is run with granted, and nothing of Blossm's in it
// yet.
export const made = () => ({
  project: { projectId: P, projectNumber: N, lifecycleState: "ACTIVE", parent },
  billing: {
    billingEnabled: true,
    billingAccountName: `billingAccounts/${BILLING}`,
  },
  apis: [...fresh],
  // By `<location>/<name>`, each with the bindings of its own policy.
  repositories: {},
  // By address, by name and by `<location>/<name>`, each likewise.
  accounts: {},
  buckets: {},
  rings: {},
  // What the operator holds on the project outright, and every other
  // binding of the project's policy.
  roles: [
    ...new Set([
      ...baseline.roles,
      ...standing.roles,
      ...postgres.roles,
      ...dnsAndKeys().roles,
      ...redisNetworking({ redis: true, fixedEgress: false }).roles,
    ]),
  ],
  bindings: [
    { role: "roles/owner", members: ["user:project-owner@example.test"] },
  ],
  // What goes wrong, by the words a command begins with: an error to fail
  // with, or what to do in place of answering, given the project and a way
  // to make the change all the same.
  faults: {},
  // By name. An instance is PENDING_CREATE for as many reads of it as its
  // `pending`, which it is made with as `creating` says.
  instances: {},
  creating: 2,
  // By `<instance>/<name>`.
  databases: {},
  // By name, each with its `locations`, `labels`, `versions` and bindings.
  secrets: {},
  // By `<instance>/<name>`: the logins a person made in SQL.
  logins: {},
  // What is known of each input a command was handed, in their order.
  inputs: [],
  // By name, each with its `dnsName`, `visibility`, `dnssec`, the
  // bindings of its policy, that policy's `etag` as a count and whatever
  // `more` the policy holds.
  zones: {},
  // By `<location>/<ring>/<name>`, each with its `purpose` and `algorithm`.
  keys: {},
  // What is known of each file a policy was set from, in their order.
  files: [],
  // Every command that named the core's project and was not one of the
  // three known of it.
  strangers: [],
  // What it holds for the network its services may share.
  ...networkState(),
});

// The same project with no API on at all.
export const bare = () => ({ ...made(), apis: [] });

export { BILLED, DESCRIBE, POLICY, SERVICES, exhausted, shared, usageOff };
export const REPOSITORY = `artifacts repositories describe blossm --location=${R} --project=${P}`;
// In the order they are made, of a project charged for its own reads.
export const reads = [...bootstrap, REPOSITORY];
// And every read of one look at a project, in the order they are made, for
// what the project then has on and holds: the policy of a thing that is not
// there is not read, nor anything of an API that is off.
export const looks = (state, stores = [], reach = {}) => {
  const known = state.apis.includes(apis.quota[0]);
  const on = (name) => known && state.apis.includes(name);
  const of = (line) => `${line} --project=${P}`;
  const bucket = (name) =>
    on("storage.googleapis.com")
      ? [
          of(`storage buckets describe gs://${name} --raw`),
          ...(state.buckets[name]
            ? [of(`storage buckets get-iam-policy gs://${name}`)]
            : []),
        ]
      : [];
  const policyOf = (address) =>
    on("iam.googleapis.com") && state.accounts[address]
      ? [of(`iam service-accounts get-iam-policy ${address}`)]
      : [];
  return [
    ...(apis.quota.every((name) => state.apis.includes(name))
      ? bootstrap
      : bootstrap.map(shared)),
    ...(on("artifactregistry.googleapis.com") ? [REPOSITORY] : []),
    ...(on("iam.googleapis.com")
      ? [BUILD, PUSH].map((address) =>
          of(`iam service-accounts describe ${address}`),
        )
      : []),
    ...(on("artifactregistry.googleapis.com") &&
    state.repositories[`${R}/blossm`]
      ? [of(`artifacts repositories get-iam-policy blossm --location=${R}`)]
      : []),
    ...[SOURCE, SECRETS, ROLES].flatMap(bucket),
    ...(on("cloudkms.googleapis.com")
      ? [
          of("kms keyrings describe secrets-bucket --location=global"),
          ...(state.rings["global/secrets-bucket"]
            ? [
                of(
                  "kms keyrings get-iam-policy secrets-bucket --location=global",
                ),
              ]
            : []),
        ]
      : []),
    ...policyOf(BUILD),
    ...policyOf(PUSH),
    ...(stores.length && on(SQL) ? [of(`sql instances describe ${PG}`)] : []),
    ...stores.flatMap((store) => {
      const { database, secret } = STORES[store];
      const instance = state.instances[PG];
      return [
        // Not of an instance that is still to be made, or on its way.
        ...(on(SQL) &&
        instance &&
        !["PENDING_CREATE", "MAINTENANCE"].includes(instance.state)
          ? [of(`sql databases describe ${database} --instance=${PG}`)]
          : []),
        ...(on(SECRETMANAGER)
          ? [
              of(`secrets describe ${secret}`),
              ...(state.secrets[secret]
                ? [
                    of(`secrets versions list ${secret}`),
                    of(`secrets get-iam-policy ${secret}`),
                  ]
                : []),
            ]
          : []),
      ];
    }),
    // The zone and its policy, and then each ring with its keys after it.
    ...(reach.zone && on(DNS)
      ? [
          of(`dns managed-zones describe ${reach.zone}`),
          ...(state.zones[reach.zone]
            ? [of(`dns managed-zones get-iam-policy ${reach.zone}`)]
            : []),
        ]
      : []),
    ...(on(KMS)
      ? ringsOf(reach.keys ?? []).flatMap(([location, ring]) => [
          of(`kms keyrings describe ${ring} --location=${location}`),
          ...(state.rings[`${location}/${ring}`]
            ? reach.keys
                .filter((key) => key.startsWith(`${location}/${ring}/`))
                .map((key) =>
                  of(
                    `kms keys describe ${key.split("/")[2]} --keyring=${ring} --location=${location}`,
                  ),
                )
            : []),
        ])
      : []),
    // Last, only where setup was told the core's project: its repository,
    // and that repository's policy only once the repository is READY.
    ...(reach.core
      ? [
          CORE_DESCRIBED,
          ...(state.core?.format == "DOCKER" && state.core.name === undefined
            ? [CORE_POLICY]
            : []),
        ]
      : []),
  ];
};
// The rings of some keys, each said as `<location>/<ring>/<name>`, once
// each and in the keys' order.
const ringsOf = (keys) =>
  [...new Set(keys.map((key) => key.split("/").slice(0, 2).join("/")))].map(
    (ring) => ring.split("/"),
  );
const DNS = "dns.googleapis.com";
const SQL = "sqladmin.googleapis.com";
const SECRETMANAGER = "secretmanager.googleapis.com";
// The instance, and what each kind of store has on it, written out here
// and not worked out from the contract.
export const PG = "blossm-pg";
export const STORES = {
  eventStore: {
    database: "blossm",
    login: "blossm_runtime",
    secret: "blossm-postgres-password",
  },
  viewStore: {
    database: "blossm_views",
    login: "blossm_views_runtime",
    secret: "blossm-views-postgres-password",
  },
};
// What an instance is made with here, as config.yaml chooses it in tests.
export const CHOSEN = {
  cpu: 2,
  memory: "7680MiB",
  availability: "zonal",
  storageSize: 20,
  backupStartTime: "07:30",
};
export const LABEL = "blossm-password-state";
export const CONDITION =
  "--condition=^:^title=grant-cloudsql-client-only:expression=api.getAttribute('iam.googleapis.com/modifiedGrantsByRole', []).hasOnly(['roles/cloudsql.client'])";
// Every change setup may make for PostgreSQL, each as the command that
// does it without its project, account and format, in the order it makes
// them: the things, the roles, and then each store's password.
export const POSTGRES = [
  `sql instances create ${PG} --database-version=POSTGRES_17 --edition=enterprise --cpu=2 --memory=7680MiB --region=${R} --availability-type=zonal --assign-ip --connector-enforcement=REQUIRED --ssl-mode=ENCRYPTED_ONLY --storage-type=SSD --storage-size=20 --storage-auto-increase --backup --backup-start-time=07:30 --enable-point-in-time-recovery --deletion-protection --async`,
  `sql databases create blossm --instance=${PG}`,
  `sql databases create blossm_views --instance=${PG}`,
  `secrets create blossm-postgres-password --replication-policy=user-managed --locations=${R} --labels=${LABEL}=empty`,
  `secrets create blossm-views-postgres-password --replication-policy=user-managed --locations=${R} --labels=${LABEL}=empty`,
  `secrets add-iam-policy-binding blossm-postgres-password --member=${builder} --role=roles/secretmanager.admin --condition=None`,
  `secrets add-iam-policy-binding blossm-views-postgres-password --member=${builder} --role=roles/secretmanager.admin --condition=None`,
  `projects add-iam-policy-binding ${P} --member=${builder} --role=roles/resourcemanager.projectIamAdmin ${CONDITION}`,
  `projects add-iam-policy-binding ${P} --member=${member} --role=roles/cloudsql.viewer --condition=None`,
  `projects add-iam-policy-binding ${P} --member=${member} --role=roles/secretmanager.viewer --condition=None`,
];
// The first of them is made under the etag of a secret setup made and
// nothing has changed since.
export const PAIRING = Object.values(STORES).flatMap(({ login, secret }) => [
  `secrets update ${secret} --update-labels=${LABEL}=writing-v1 --etag="e1"`,
  `secrets versions add ${secret} --data-file=-`,
  `sql users set-password ${login} --instance=${PG} --prompt-for-password`,
  `secrets update ${secret} --update-labels=${LABEL}=paired-v1`,
]);
const REGISTRY = "artifactregistry.googleapis.com";
const IAM = "iam.googleapis.com";
const STORAGE = "storage.googleapis.com";
const KMS = "cloudkms.googleapis.com";
// The key every signing key is made as, written out here.
export const SIGNING = {
  purpose: "ASYMMETRIC_SIGN",
  algorithm: "PQ_SIGN_ML_DSA_65",
};
// A zone as setup makes one, and its policy's etag as a read says it.
export const zoned = (dnsName) => ({
  dnsName,
  visibility: "public",
  dnssec: "on",
  bindings: [],
  etag: 1,
});
export const zoneEtag = (zone) => `ZETAG${zone.etag}`;
// A project given the zone, the build identity's role on it and the keys,
// each said as `<location>/<ring>/<name>`, as setup would leave it.
export const reached = (state, { zone, dnsName, keys = [] }) => {
  if (zone)
    state.zones[zone] = {
      ...zoned(dnsName),
      bindings: [{ role: "roles/dns.admin", members: [builder] }],
      etag: 2,
    };
  for (const [location, ring] of ringsOf(keys))
    state.rings[`${location}/${ring}`] = { bindings: [] };
  for (const key of keys) state.keys[key] = { ...SIGNING };
  return state;
};
const off = (name) =>
  failure(
    `PERMISSION_DENIED: An API has not been used in project ${P} before or it is disabled. reason: SERVICE_DISABLED service: ${name}`,
  );
const registryOff = off(REGISTRY);

// Each thing setup makes after the baseline, and each role it gives, as the
// command that does it without its project, account and format: written
// out here and not worked out from the contract, so that the two can be
// held against each other. `GIVES` is every member and role pair setup may
// add to a policy, with the thing whose policy it is, in the order it adds
// them, and there is no other.
export const MAKES = [
  "iam service-accounts create blossm-build --display-name=Blossm build and deploy",
  "iam service-accounts create cloud-run-pubsub-invoker --display-name=Pub/Sub push delivery",
  `storage buckets create gs://${SOURCE} --location=${R} --uniform-bucket-level-access --public-access-prevention`,
  `storage buckets create gs://${SECRETS} --location=${R} --uniform-bucket-level-access --public-access-prevention`,
  `storage buckets create gs://${ROLES} --location=${R} --uniform-bucket-level-access --public-access-prevention`,
  "kms keyrings create secrets-bucket --location=global",
];
const ON = {
  project: `projects add-iam-policy-binding ${P}`,
  repository: `artifacts repositories add-iam-policy-binding blossm --location=${R}`,
  source: `storage buckets add-iam-policy-binding gs://${SOURCE}`,
  secrets: `storage buckets add-iam-policy-binding gs://${SECRETS}`,
  roles: `storage buckets add-iam-policy-binding gs://${ROLES}`,
  push: `iam service-accounts add-iam-policy-binding ${PUSH}`,
  build: `iam service-accounts add-iam-policy-binding ${BUILD}`,
  ring: "kms keyrings add-iam-policy-binding secrets-bucket --location=global",
};
export const GIVES = [
  ["project", builder, "roles/logging.logWriter"],
  ["project", builder, "roles/run.admin"],
  ["project", builder, "roles/cloudtasks.queueAdmin"],
  ["project", builder, "roles/pubsub.admin"],
  ["project", builder, "roles/cloudscheduler.admin"],
  ["project", builder, "roles/cloudkms.admin"],
  ["repository", builder, "roles/artifactregistry.writer"],
  ["source", builder, "roles/storage.objectViewer"],
  ["secrets", builder, "roles/storage.admin"],
  ["roles", builder, "roles/storage.admin"],
  ["push", builder, "roles/iam.serviceAccountUser"],
  ["project", member, "roles/cloudbuild.builds.editor"],
  ["project", member, "roles/serviceusage.serviceUsageConsumer"],
  ["project", member, "roles/logging.viewer"],
  ["project", member, "roles/iam.serviceAccountAdmin"],
  ["project", member, "roles/cloudquotas.viewer"],
  ["project", member, "roles/storage.bucketViewer"],
  ["build", member, "roles/iam.serviceAccountUser"],
  ["source", member, "roles/storage.objectAdmin"],
  ["secrets", member, "roles/storage.objectAdmin"],
  ["ring", member, "roles/cloudkms.admin"],
  ["ring", member, "roles/cloudkms.cryptoKeyEncrypter"],
];
// One of them as its command.
export const giving = ([on, who, role]) =>
  `${ON[on]} --member=${who} --role=${role} --condition=None`;
// Each as it is run but for the account: of the project, and saying nothing.
export const whole = (line) =>
  `${line}${line.startsWith(`projects add-iam-policy-binding ${P} `) ? "" : ` --project=${P}`} --format=none`;
export const STANDING = [...MAKES, ...GIVES.map(giving)].map(whole);

// What a bucket's policy holds when it is made: Google's own bindings for
// the project's owners, editors and viewers, which are none of setup's.
const legacy = () => [
  {
    role: "roles/storage.legacyBucketOwner",
    members: [`projectEditor:${P}`, `projectOwner:${P}`],
  },
  { role: "roles/storage.legacyBucketReader", members: [`projectViewer:${P}`] },
];
// A member given a role outright, in the binding that has no condition.
const bind = (bindings, who, role) => {
  const held = bindings.find(
    (binding) => binding.role == role && !binding.condition,
  );
  if (!held) bindings.push({ role, members: [who] });
  else if (!held.members.includes(who)) held.members.push(who);
};
// Where the policy of each thing is kept, for a project that has the thing.
export const policies = (state) => ({
  repository: state.repositories[BLOSSM],
  source: state.buckets[SOURCE],
  secrets: state.buckets[SECRETS],
  roles: state.buckets[ROLES],
  push: state.accounts[PUSH],
  build: state.accounts[BUILD],
  ring: state.rings[RING],
});
// A project given everything setup makes and gives after the baseline, as
// setup would leave it. It has its APIs on and its registry already.
export const settled = (state) => {
  state.accounts[BUILD] = { bindings: [] };
  state.accounts[PUSH] = { bindings: [] };
  for (const name of [SOURCE, SECRETS, ROLES])
    state.buckets[name] = {
      location: R,
      uniform: true,
      prevention: "enforced",
      owner: state.project.projectNumber,
      bindings: legacy(),
    };
  state.rings[RING] = { bindings: [] };
  state.repositories[BLOSSM].bindings = [];
  for (const [on, who, role] of GIVES)
    if (on != "project") bind(policies(state)[on].bindings, who, role);
    else if (who != member) bind(state.bindings, who, role);
    else if (!state.roles.includes(role)) state.roles.push(role);
  return state;
};
// The instance as setup asks for it, once it is RUNNABLE.
export const instance = () => ({
  region: R,
  version: "POSTGRES_17",
  edition: "ENTERPRISE",
  tier: "db-custom-2-7680",
  availability: "ZONAL",
  diskType: "PD_SSD",
  diskSize: 20,
  autoResize: true,
  backup: true,
  backupStartTime: "07:30",
  recovery: true,
  protected: true,
  connector: "REQUIRED",
  sslMode: "ENCRYPTED_ONLY",
  ipv4: true,
  networks: [],
  activation: "ALWAYS",
  state: "RUNNABLE",
  pending: 0,
});
// A project given everything setup makes and gives for PostgreSQL before
// a person makes the logins, as setup would leave it.
export const provisioned = (state) => {
  state.instances[PG] = instance();
  for (const { database, secret } of Object.values(STORES)) {
    state.databases[`${PG}/${database}`] = {};
    state.secrets[secret] = {
      locations: [R],
      labels: { [LABEL]: "empty" },
      etag: 1,
      versions: [],
      bindings: [{ role: "roles/secretmanager.admin", members: [builder] }],
    };
  }
  state.bindings.push({
    role: "roles/resourcemanager.projectIamAdmin",
    members: [builder],
    condition: {
      title: "grant-cloudsql-client-only",
      expression:
        "api.getAttribute('iam.googleapis.com/modifiedGrantsByRole', []).hasOnly(['roles/cloudsql.client'])",
    },
  });
  state.roles.push("roles/cloudsql.viewer", "roles/secretmanager.viewer");
  return state;
};
// The logins, as a person makes them in SQL.
export const logged = (state) => {
  for (const { login } of Object.values(STORES))
    state.logins[`${PG}/${login}`] = { set: 0 };
  return state;
};
// And each given its password, as setup would leave it.
export const paired = (state) => {
  for (const { login, secret } of Object.values(STORES)) {
    state.logins[`${PG}/${login}`] = { set: 1, same: true };
    state.secrets[secret].labels[LABEL] = "paired-v1";
    state.secrets[secret].etag = 3;
    state.secrets[secret].versions = [{ number: 1, state: "ENABLED" }];
  }
  return state;
};
// A secret's etag as its describe says it, quotes and all.
export const etag = (secret) => `"e${secret.etag}"`;

// A read refused so many times for asking too often, and then answered.
export const limited = (times) => (state, make, usual) => {
  if (times-- > 0) throw exhausted;
  return usual();
};
export const ENABLE = "services enable";
export const CREATE = "artifacts repositories create";

const absent = failure("NOT_FOUND: Requested entity was not found");
export const exists = failure("ALREADY_EXISTS: the repository already exists");
// Assumed: what gcloud says of an identity, a bucket and a key ring that is
// not there, and of one that is there when it is made again.
const noAccount = failure("NOT_FOUND: Unknown service account");
const noBucket = failure("gs://bucket not found: 404");
const noRing = failure("NOT_FOUND: KeyRing secrets-bucket not found");
// Assumed likewise of an instance, a database, a secret and a login.
const noInstance = failure(
  "HTTPError 404: The Cloud SQL instance does not exist.",
);
const noDatabase = failure("HTTPError 404: Not Found");
const noSecret = failure("NOT_FOUND: Secret not found");
export const instanceExists = failure(
  "HTTPError 409: The Cloud SQL instance already exists.",
);
export const databaseExists = failure("HTTPError 400: database already exists");
export const secretExists = failure("ALREADY_EXISTS: Secret already exists");
export const stale = failure(
  "FAILED_PRECONDITION: the etag provided does not match the current etag",
);
export const accountExists = failure(
  "ALREADY_EXISTS: Service account already exists within project",
);
export const bucketExists = failure(
  "HTTPError 409: Your previous request to create the named bucket succeeded and you already own it",
);
export const ringExists = failure("ALREADY_EXISTS: KeyRing already exists");
// Assumed likewise of a zone and a key.
const noZone = failure(
  "HTTPError 404: The 'parameters.managedZone' resource named 'zone' does not exist.",
);
const noKey = failure("NOT_FOUND: CryptoKey not found");
export const zoneExists = failure(
  "HTTPError 409: The resource 'entity.managedZone' named 'zone' already exists",
);
export const keyExists = failure("ALREADY_EXISTS: CryptoKey already exists");
// As a policy says it when another changed it first.
export const aborted = failure(
  "ABORTED: There were concurrent policy changes. HTTPError 409",
);
// gcloud stopped for giving no answer in time.
export const silent = () =>
  Object.assign(new Error("killed"), { killed: true, stderr: LEAK });

// The faults a project kept in a file can name, as the faults they are.
const named = { denied, nonsense: () => JSON.stringify({ leak: LEAK }) };
export const faulty = (faults) =>
  Object.fromEntries(
    Object.entries(faults).map(([words, name]) => [words, named[name]]),
  );

const flag = (args, name) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

// A command that names the core's project, anywhere in it. Only the three
// known of that project are answered or done, each to the letter, and the
// one that changes anything only as it is run for a change: saying nothing.
// Any other is written down and fails. Assumed: a repository is described
// with its whole name and its format, and its policy read with its etag,
// its version and no bindings at all where it holds none.
const foreign = (args) => args.some((arg) => `${arg}`.includes(CORE));
const stranger = (state, line) => {
  state.strangers.push(line);
  return new Error(
    "The stand-in was asked wrongly: a command of the core's project it does not know",
  );
};
const coreAnswer = (state, args, line) => {
  const { core } = state;
  if (line == CORE_DESCRIBED) {
    if (!core) throw absent;
    return JSON.stringify({
      name:
        core.name ?? `projects/${CORE}/locations/${CORE_R}/repositories/blossm`,
      format: core.format,
      createTime: "2026-01-01T00:00:00Z",
    });
  }
  if (line == CORE_POLICY) {
    if (!core) throw absent;
    return JSON.stringify({
      ...(core.bindings.length && { bindings: core.bindings }),
      etag: `CETAG${JSON.stringify(core.bindings).length}`,
      version: 1,
    });
  }
  throw stranger(state, line);
};
const coreChange = (state, args, line) => {
  if (/ (describe|get-iam-policy)( |$)/.test(line)) return;
  if (line != `${CORE_GRANT} --format=none`) throw stranger(state, line);
  return () => {
    if (!state.core) throw absent;
    if (!state.accounts[BUILD])
      throw failure("INVALID_ARGUMENT: Service account does not exist");
    bind(state.core.bindings, builder, "roles/artifactregistry.reader");
  };
};

const answer = (state, args, line) => {
  if (foreign(args)) return coreAnswer(state, args, line);
  const networked = networkAnswer(state, args);
  if (networked !== undefined) return networked;
  const found = (value) => {
    if (value === undefined) throw absent;
    return JSON.stringify(value);
  };
  if (line == DESCRIBE) return found(state.project);
  if (line == BILLED) return found(state.project && state.billing);
  if (line == SERVICES) {
    // By its number, as Google documents the refusal.
    if (!state.apis.includes(apis.quota[0]))
      throw usageOff(state.project?.projectNumber);
    return found(state.apis.map((name) => ({ config: { name } })));
  }
  if (line == POLICY)
    return found({
      bindings: [
        ...state.roles.map((role) => ({ role, members: [member] })),
        ...state.bindings,
      ],
      etag: "etag",
    });
  if (flag(args, "project") == P) {
    const [, , verb, name] = args;
    const words = `${args.slice(0, 2).join(" ")} `;
    const needs = (api) => {
      if (!state.apis.includes(api)) throw off(api);
    };
    // A policy as it is read: no bindings at all where it holds none.
    const policy = (thing, gone) => {
      if (!thing) throw gone;
      const { bindings = [] } = thing;
      return JSON.stringify({
        ...(bindings.length && { bindings }),
        etag: `etag-${JSON.stringify(bindings).length}`,
      });
    };
    if (words == "artifacts repositories ") {
      needs(REGISTRY);
      const repository =
        state.repositories[`${flag(args, "location")}/${name}`];
      if (verb == "get-iam-policy") return policy(repository, absent);
      if (verb == "describe")
        return found(repository && { format: repository.format });
    }
    if (words == "iam service-accounts ") {
      needs(IAM);
      const account = state.accounts[name];
      if (verb == "get-iam-policy") return policy(account, noAccount);
      if (verb == "describe") {
        if (!account) throw noAccount;
        // Assumed: `projectId` says whose it is, and `disabled` is there
        // only for one that is.
        return found({
          email: name,
          name: `projects/${P}/serviceAccounts/${name}`,
          // One whose `projectId` is null here is one the answer says
          // nothing of.
          ...(account.projectId !== null && {
            projectId: account.projectId ?? P,
          }),
          ...(account.disabled && { disabled: true }),
        });
      }
    }
    if (words == "storage buckets ") {
      needs(STORAGE);
      const bucket = state.buckets[`${name}`.slice("gs://".length)];
      if (verb == "get-iam-policy") return policy(bucket, noBucket);
      // Only as the API has it: the standardized answer is not modelled,
      // and is not asked for.
      if (verb == "describe" && args.includes("--raw")) {
        if (!bucket) throw noBucket;
        // Assumed: what the Cloud Storage API documents for a bucket, the
        // number of its project a string of digits. A bucket whose `owner`
        // is null here is one the answer says nothing of.
        return found({
          kind: "storage#bucket",
          name: name.slice("gs://".length),
          location: bucket.location.toUpperCase(),
          iamConfiguration: {
            uniformBucketLevelAccess: { enabled: bucket.uniform },
            publicAccessPrevention: bucket.prevention,
          },
          ...(bucket.owner != null && { projectNumber: `${bucket.owner}` }),
        });
      }
    }
    if (words == "sql instances " && verb == "describe") {
      needs(SQL);
      const made = state.instances[name];
      if (!made) throw noInstance;
      // On its way for so many reads, and RUNNABLE for the one after.
      const said = made.state;
      if (said == "PENDING_CREATE" && --made.pending <= 0)
        made.state = "RUNNABLE";
      // Assumed: what the Cloud SQL Admin API documents for an instance,
      // the size of its disk a string of digits.
      return found({
        kind: "sql#instance",
        name,
        project: P,
        region: made.region,
        connectionName: `${P}:${made.region}:${name}`,
        databaseVersion: made.version,
        state: said,
        settings: {
          activationPolicy: made.activation,
          tier: made.tier,
          edition: made.edition,
          availabilityType: made.availability,
          dataDiskType: made.diskType,
          dataDiskSizeGb: `${made.diskSize}`,
          storageAutoResize: made.autoResize,
          backupConfiguration: {
            enabled: made.backup,
            startTime: made.backupStartTime,
            pointInTimeRecoveryEnabled: made.recovery,
          },
          deletionProtectionEnabled: made.protected,
          connectorEnforcement: made.connector,
          ipConfiguration: {
            ipv4Enabled: made.ipv4,
            sslMode: made.sslMode,
            authorizedNetworks: made.networks,
          },
        },
      });
    }
    if (words == "sql databases " && verb == "describe") {
      needs(SQL);
      const on = flag(args, "instance");
      if (!state.instances[on]) throw noInstance;
      if (!state.databases[`${on}/${name}`]) throw noDatabase;
      return found({ kind: "sql#database", name, instance: on, project: P });
    }
    if (args[0] == "secrets") {
      needs(SECRETMANAGER);
      const versions = args[1] == "versions";
      const secret = state.secrets[versions ? args[3] : args[2]];
      const path = `projects/${N}/secrets/${versions ? args[3] : args[2]}`;
      if (args[1] == "get-iam-policy") return policy(secret, noSecret);
      if (!secret) throw noSecret;
      // Assumed: what the Secret Manager API documents. A secret with no
      // label has no `labels` at all, and every version is listed, the
      // newest first, whatever its state.
      if (args[1] == "describe")
        return found({
          name: path,
          etag: etag(secret),
          // `replication` is for a test to say it any other way.
          replication: secret.replication
            ? secret.replication
            : secret.locations
              ? {
                  userManaged: {
                    replicas: secret.locations.map((location) => ({
                      location,
                    })),
                  },
                }
              : { automatic: {} },
          ...(Object.keys(secret.labels ?? {}).length && {
            labels: secret.labels,
          }),
        });
      if (versions && args[2] == "list")
        return found(
          secret.versions
            .map(({ number, state }) => ({
              name: `${path}/versions/${number}`,
              state,
            }))
            .reverse(),
        );
    }
    if (words == "kms keyrings ") {
      needs(KMS);
      const location = flag(args, "location");
      const ring = state.rings[`${location}/${name}`];
      if (verb == "get-iam-policy") return policy(ring, noRing);
      if (verb == "describe") {
        if (!ring) throw noRing;
        // One whose `project` is null here is one the answer does not name.
        return found({
          ...(ring.project !== null && {
            name: `projects/${ring.project ?? P}/locations/${location}/keyRings/${name}`,
          }),
        });
      }
    }
    // Assumed: what the Cloud KMS API documents for a key. One whose
    // `project`, `purpose` or `algorithm` is null here is one the answer
    // says nothing of.
    if (words == "kms keys " && verb == "describe") {
      needs(KMS);
      const [location, ring] = [flag(args, "location"), flag(args, "keyring")];
      if (!state.rings[`${location}/${ring}`]) throw noRing;
      const key = state.keys[`${location}/${ring}/${name}`];
      if (!key) throw noKey;
      return found({
        ...(key.project !== null && {
          name: `projects/${key.project ?? P}/locations/${location}/keyRings/${ring}/cryptoKeys/${name}`,
        }),
        ...(key.purpose !== null && { purpose: key.purpose }),
        createTime: "2026-01-01T00:00:00Z",
        versionTemplate: {
          protectionLevel: "SOFTWARE",
          ...(key.algorithm !== null && { algorithm: key.algorithm }),
        },
      });
    }
    // Assumed: what the Cloud DNS API documents for a managed zone, and a
    // policy that always carries its etag and version. A zone whose
    // `dnssec` is null here is one that says nothing of DNSSEC.
    if (words == "dns managed-zones ") {
      needs(DNS);
      const zone = state.zones[name];
      if (!zone) throw noZone;
      if (verb == "get-iam-policy")
        return JSON.stringify({
          ...zone.more,
          ...(zone.bindings.length && { bindings: zone.bindings }),
          etag: zoneEtag(zone),
          version: zone.version ?? 1,
        });
      if (verb == "describe")
        return found({
          kind: "dns#managedZone",
          name: zone.name ?? name,
          dnsName: zone.dnsName,
          visibility: zone.visibility,
          ...(zone.dnssec !== null && {
            dnssecConfig: {
              kind: "dns#managedZoneDnsSecConfig",
              state: zone.dnssec,
            },
          }),
          nameServers: ["ns-cloud-a1.googledomains.com."],
        });
    }
  }
  throw new Error(`The stand-in has no answer for: gcloud ${line}`);
};

// The flags each change takes, besides its project, account and format: one
// given any other is not a command setup makes.
const takes = (args, ...known) =>
  args
    .filter((arg) => arg.startsWith("-"))
    .every((arg) =>
      ["project", "account", "format", ...known].includes(
        /^--([a-z-]+)(=|$)/.exec(arg)?.[1],
      ),
    );
// A role added to a policy for one member, outright. Assumed: gcloud adds
// to what is there, leaves every other binding and member as it was, and
// does the same again without failing. A service account that is not there
// cannot be named in a policy.
const given = (state, args, thing, needs) => {
  const [who, role] = [flag(args, "member"), flag(args, "role")];
  // The one role given under a condition: on the project, to the build
  // identity, with the condition as it is written out here, to the letter.
  // Assumed: gcloud adds it beside whatever else the member holds.
  if (
    args.includes(CONDITION) &&
    thing() == state &&
    who == builder &&
    role == "roles/resourcemanager.projectIamAdmin" &&
    takes(args, "member", "role", "condition")
  )
    return () => {
      if (!state.accounts[BUILD])
        throw failure("INVALID_ARGUMENT: Service account does not exist");
      const [, title, expression] = /title=(.*?):expression=(.*)$/.exec(
        CONDITION,
      );
      const held = state.bindings.find(
        (binding) =>
          binding.role == role &&
          binding.condition?.title == title &&
          binding.condition?.expression == expression,
      );
      if (!held)
        state.bindings.push({
          role,
          members: [who],
          condition: { title, expression },
        });
      else if (!held.members.includes(who)) held.members.push(who);
    };
  if (
    !takes(args, "member", "role", "condition", "location") ||
    !who ||
    !role ||
    !args.includes("--condition=None")
  )
    return;
  return () => {
    if (needs && !state.apis.includes(needs)) throw off(needs);
    const on = thing();
    if (!on) throw absent;
    const held = (on.bindings ??= []);
    const [, address] = /^serviceAccount:(.*)$/.exec(who) ?? [];
    if (address && !state.accounts[address])
      throw failure("INVALID_ARGUMENT: Service account does not exist");
    if (held == state.bindings && who == member)
      return state.roles.includes(role) || state.roles.push(role);
    bind(held, who, role);
  };
};

// What is known of an input a command was handed, which cannot say what
// the input was.
const hexadecimal = (byte) =>
  (byte >= 48 && byte <= 57) || (byte >= 97 && byte <= 102);
const known = (line, input) => ({
  line,
  bytes: input.length,
  hexadecimal: input.every(
    (byte, at) => hexadecimal(byte) || (byte == 10 && at == input.length - 1),
  ),
  // Where its new lines are, counted from its end.
  newlines: [...input.entries()]
    .filter(([, byte]) => byte == 10)
    .map(([at]) => at - input.length),
});
// The buffer each secret was handed, by project and then by secret, until
// its login is handed one to hold against it.
const handed = new WeakMap();

// The changes, each as what it does to the project. `input` is what the
// command was handed to read, where it was handed anything.
const change = (state, args, line, input) => {
  if (foreign(args))
    return coreChange(
      state,
      args,
      args.filter((arg) => !arg.startsWith("--account=")).join(" "),
    );
  const [, , verb, name] = args;
  const words = `${args.slice(0, 2).join(" ")} `;
  const kept = database(state, args, line, input);
  const networked = networkChange(state, args, line, input, kept);
  if (networked) return networked;
  if (kept || input) return kept;
  if (line.startsWith(`projects add-iam-policy-binding ${P} `))
    return given(state, args, () => state);
  if (flag(args, "project") != P) return;
  if (verb == "add-iam-policy-binding") {
    if (words == "artifacts repositories ")
      return given(
        state,
        args,
        () => state.repositories[`${flag(args, "location")}/${name}`],
        REGISTRY,
      );
    if (words == "storage buckets ")
      return given(
        state,
        args,
        () => state.buckets[name.slice("gs://".length)],
        STORAGE,
      );
    if (words == "iam service-accounts ")
      return given(state, args, () => state.accounts[name], IAM);
    if (words == "kms keyrings ")
      return given(
        state,
        args,
        () => state.rings[`${flag(args, "location")}/${name}`],
        KMS,
      );
  }
  // Assumed: none of these three can be made twice.
  if (
    line.startsWith("iam service-accounts create ") &&
    takes(args, "display-name")
  )
    return () => {
      if (!state.apis.includes(IAM)) throw off(IAM);
      const address = `${name}@${P}.iam.gserviceaccount.com`;
      if (state.accounts[address]) throw accountExists;
      state.accounts[address] = { bindings: [] };
    };
  // A bucket is as private as the command asks, and no more.
  if (
    line.startsWith("storage buckets create gs://") &&
    takes(
      args,
      "location",
      "uniform-bucket-level-access",
      "public-access-prevention",
    )
  )
    return () => {
      if (!state.apis.includes(STORAGE)) throw off(STORAGE);
      const bucket = name.slice("gs://".length);
      if (state.buckets[bucket]) throw bucketExists;
      state.buckets[bucket] = {
        location: flag(args, "location") ?? "us",
        uniform: args.includes("--uniform-bucket-level-access"),
        prevention: args.includes("--public-access-prevention")
          ? "enforced"
          : "inherited",
        owner: state.project.projectNumber,
        bindings: legacy(),
      };
    };
  if (line.startsWith("kms keyrings create ") && takes(args, "location"))
    return () => {
      if (!state.apis.includes(KMS)) throw off(KMS);
      const key = `${flag(args, "location")}/${name}`;
      if (state.rings[key]) throw ringExists;
      state.rings[key] = { bindings: [] };
    };
  // A key is of the purpose and the algorithm the command asks for, in a
  // ring that is there. Assumed: it cannot be made twice.
  if (
    line.startsWith("kms keys create ") &&
    takes(args, "keyring", "location", "purpose", "default-algorithm")
  )
    return () => {
      if (!state.apis.includes(KMS)) throw off(KMS);
      const ring = `${flag(args, "location")}/${flag(args, "keyring")}`;
      if (!state.rings[ring]) throw noRing;
      if (state.keys[`${ring}/${name}`]) throw keyExists;
      const purpose = {
        "asymmetric-signing": "ASYMMETRIC_SIGN",
        encryption: "ENCRYPT_DECRYPT",
      }[flag(args, "purpose")];
      if (!purpose) throw failure("INVALID_ARGUMENT: a purpose is required");
      state.keys[`${ring}/${name}`] = {
        purpose,
        algorithm:
          flag(args, "default-algorithm")?.toUpperCase().replaceAll("-", "_") ??
          "GOOGLE_SYMMETRIC_ENCRYPTION",
      };
    };
  // A zone is as the command asks for it, and no more: public unless it
  // says otherwise, and unsigned unless it says to sign. Assumed: it
  // cannot be made twice.
  if (
    line.startsWith("dns managed-zones create ") &&
    takes(args, "dns-name", "visibility", "dnssec-state")
  )
    return () => {
      if (!state.apis.includes(DNS)) throw off(DNS);
      if (state.zones[name]) throw zoneExists;
      state.zones[name] = {
        ...zoned(flag(args, "dns-name")),
        visibility: flag(args, "visibility") ?? "public",
        dnssec: flag(args, "dnssec-state") ?? "off",
      };
    };
  // A zone's policy, set whole from a file. Assumed: Cloud DNS refuses one
  // whose etag is not the policy's own, and takes what it is handed as the
  // whole of the policy. One with no etag would be taken whatever had
  // changed, which setup is never to ask.
  if (
    line.startsWith("dns managed-zones set-iam-policy ") &&
    takes(args, "policy-file")
  )
    return () => {
      if (!state.apis.includes(DNS)) throw off(DNS);
      const zone = state.zones[name];
      if (!zone) throw noZone;
      const file = flag(args, "policy-file");
      const mode = fs.statSync(file).mode & 0o777;
      state.files.push({ file, mode });
      if (mode != 0o600)
        throw new Error(
          "The stand-in was asked wrongly: a policy others can read",
        );
      const {
        bindings = [],
        etag,
        version,
        ...more
      } = JSON.parse(fs.readFileSync(file, "utf8"));
      if (etag === undefined)
        throw new Error(
          "The stand-in was asked wrongly: a policy with no etag",
        );
      if (etag != zoneEtag(zone)) throw aborted;
      Object.assign(zone, { bindings, version, more, etag: zone.etag + 1 });
    };
  if (line.startsWith(`${ENABLE} `))
    return () => {
      const names = args.slice(2).filter((arg) => !arg.startsWith("--"));
      state.apis = [...new Set([...state.apis, ...names])];
    };
  if (line.startsWith(`${CREATE} `))
    return () => {
      const key = `${flag(args, "location")}/${args[3]}`;
      if (!state.apis.includes(REGISTRY)) throw registryOff;
      if (state.repositories[key]) throw exists;
      state.repositories[key] = {
        format: flag(args, "repository-format").toUpperCase(),
        bindings: [],
      };
    };
};

// What setup may do for PostgreSQL. A command handed an input it does not
// take is not one setup makes, and neither is one that takes an input and
// is handed none.
const database = (state, args, line, input) => {
  if (flag(args, "project") != P) return;
  const name = args[3];
  const needs = (api) => {
    if (!state.apis.includes(api)) throw off(api);
  };
  // An instance is as the command asks for it, and no more: what a flag
  // that is left off would have given is what Google gives without it.
  // Assumed: it is asked for and not waited on, and cannot be made twice.
  if (
    line.startsWith("sql instances create ") &&
    !input &&
    args.includes("--async") &&
    takes(
      args,
      "database-version",
      "edition",
      "cpu",
      "memory",
      "region",
      "availability-type",
      "assign-ip",
      "connector-enforcement",
      "ssl-mode",
      "storage-type",
      "storage-size",
      "storage-auto-increase",
      "backup",
      "backup-start-time",
      "enable-point-in-time-recovery",
      "deletion-protection",
      "async",
    )
  )
    return () => {
      needs(SQL);
      if (state.instances[name]) throw instanceExists;
      const [, amount, unit] =
        /^([0-9]+)(MiB|GiB)$/.exec(flag(args, "memory") ?? "") ?? [];
      state.instances[name] = {
        region: flag(args, "region") ?? "us-central1",
        version: flag(args, "database-version") ?? "MYSQL_8_0",
        edition: (flag(args, "edition") ?? "enterprise-plus")
          .toUpperCase()
          .replace("-", "_"),
        tier: `db-custom-${flag(args, "cpu")}-${amount * (unit == "GiB" ? 1024 : 1)}`,
        availability: (
          flag(args, "availability-type") ?? "zonal"
        ).toUpperCase(),
        diskType: flag(args, "storage-type") == "SSD" ? "PD_SSD" : "PD_HDD",
        diskSize: Number(flag(args, "storage-size") ?? 10),
        autoResize: args.includes("--storage-auto-increase"),
        backup: args.includes("--backup"),
        backupStartTime: flag(args, "backup-start-time") ?? "00:00",
        recovery: args.includes("--enable-point-in-time-recovery"),
        protected: args.includes("--deletion-protection"),
        connector: flag(args, "connector-enforcement") ?? "NOT_REQUIRED",
        sslMode: flag(args, "ssl-mode") ?? "ALLOW_UNENCRYPTED_AND_ENCRYPTED",
        ipv4: args.includes("--assign-ip"),
        networks: [],
        activation: "ALWAYS",
        state: "PENDING_CREATE",
        pending: state.creating,
      };
    };
  // Assumed: only on an instance that is RUNNABLE, and not twice.
  if (
    line.startsWith("sql databases create ") &&
    !input &&
    takes(args, "instance")
  )
    return () => {
      needs(SQL);
      const on = flag(args, "instance");
      if (state.instances[on]?.state != "RUNNABLE")
        throw failure("HTTPError 409: the instance is not running");
      if (state.databases[`${on}/${name}`]) throw databaseExists;
      state.databases[`${on}/${name}`] = {};
    };
  if (args[0] != "secrets" && !line.startsWith("sql users set-password "))
    return;
  const secret = args[1] == "versions" ? args[3] : args[2];
  // A secret is kept where the command says, and labelled as it says.
  if (
    args[1] == "create" &&
    !input &&
    takes(args, "replication-policy", "locations", "labels")
  )
    return () => {
      needs(SECRETMANAGER);
      if (state.secrets[secret]) throw secretExists;
      const [key, value] = (flag(args, "labels") ?? "").split("=");
      state.secrets[secret] = {
        ...(flag(args, "replication-policy") == "user-managed" && {
          locations: (flag(args, "locations") ?? "").split(","),
        }),
        labels: key ? { [key]: value } : {},
        etag: 1,
        versions: [],
        bindings: [],
      };
    };
  // Assumed: one label set, and every other left as it was. Given an
  // etag, only while it is the secret's own, and the secret then has
  // another. A secret is marked as being written only under one.
  if (args[1] == "update" && !input && takes(args, "update-labels", "etag"))
    return () => {
      needs(SECRETMANAGER);
      const held = state.secrets[secret];
      if (!held) throw noSecret;
      const [key, value] = flag(args, "update-labels").split("=");
      const under = flag(args, "etag");
      if (value == "writing-v1" && under === undefined)
        throw new Error("The stand-in was asked wrongly: a mark with no etag");
      if (under !== undefined && under != etag(held)) throw stale;
      held.labels[key] = value;
      held.etag++;
    };
  if (args[1] == "add-iam-policy-binding" && !input)
    return given(state, args, () => state.secrets[secret], SECRETMANAGER);
  // A version holds every byte it was handed, and is the next in number.
  if (
    line.startsWith("secrets versions add ") &&
    input &&
    args.includes("--data-file=-") &&
    takes(args, "data-file")
  )
    return () => {
      needs(SECRETMANAGER);
      if (!state.secrets[secret]) throw noSecret;
      state.secrets[secret].versions.push({
        number: state.secrets[secret].versions.length + 1,
        state: "ENABLED",
      });
      if (!handed.has(state)) handed.set(state, {});
      handed.get(state)[secret] = input;
    };
  // Assumed: asked for a password, gcloud takes what it is handed up to
  // the first new line, of a login that is there: it makes none.
  if (
    line.startsWith("sql users set-password ") &&
    input &&
    args.includes("--prompt-for-password") &&
    takes(args, "instance", "prompt-for-password")
  )
    return () => {
      needs(SQL);
      const login = state.logins[`${flag(args, "instance")}/${name}`];
      if (!login) throw failure("HTTPError 404: the user does not exist");
      const end = input.indexOf(10);
      const { secret: its } = Object.values(STORES).find(
        (store) => store.login == name,
      );
      // Whether it is what the secret was handed, and still is.
      const kept = handed.get(state)?.[its];
      login.same =
        !!kept &&
        kept.some((byte) => byte != 0) &&
        kept.equals(end == -1 ? input : input.subarray(0, end));
      delete handed.get(state)?.[its];
      login.set++;
    };
};

// `ran` holds every command as it was given, and `changes` those that were
// not reads, each as one line without its account. A fault is found by a
// read's line as it is made when charged to the project, however it was
// charged. `ordered` is left off only where each command is a stand-in of
// its own, which cannot know what came before it.
export const gcloud = (state, { ordered = true } = {}) => {
  const ran = [];
  const wrong = (why) => new Error(`The stand-in was asked wrongly: ${why}`);
  let busy = false;
  // How many of the first four reads this look at the project has made, and
  // whether the last was refused for asking too often.
  let next = 0;
  let again = false;
  // Whether this look at the project was told what it has on: only then
  // can it be held to charging the project.
  let told = false;
  // Whether a change is being made.
  let changing = false;
  const run = async (args, input) => {
    ran.push(args);
    if (changing) throw wrong("a command while a change was being made");
    if (input !== undefined && !Buffer.isBuffer(input))
      throw wrong("an input that is not bytes");
    const asked = args
      .filter((arg) => !/^--(format|account)=/.test(arg))
      .join(" ");
    const at = bootstrap.findIndex(
      (known) => known == asked || shared(known) == asked,
    );
    const line = at == -1 ? asked : bootstrap[at];
    if (at != -1) {
      if (busy) throw wrong("two of the first reads at once");
      busy = true;
      await new Promise((resolve) => setImmediate(resolve));
      busy = false;
    }
    if (ordered) {
      if (at == 0 && next == bootstrap.length) next = 0;
      const repeated = again && at == next - 1;
      if (!repeated && (at == -1 ? next % bootstrap.length : at != next))
        throw wrong(`${asked} out of its order`);
      if (at != -1 && !repeated) next++;
    }
    again = false;
    if ([DESCRIBE, POLICY].includes(line)) {
      const charges = apis.quota.every((name) => state.apis.includes(name));
      if (asked == line && !charges) throw denied;
      if (asked != line && charges && told)
        throw wrong(`${asked} not charged to the project`);
    }
    const make = change(state, args, line, input);
    if (input && !make) throw wrong(`an input for ${asked}`);
    // Whatever then becomes of the command.
    if (input) state.inputs.push(known(asked, input));
    if (make) {
      changing = true;
      await new Promise((resolve) => setImmediate(resolve));
      changing = false;
    }
    const usual = () => {
      if (!make) return answer(state, args, line);
      make();
      return "";
    };
    const fault = Object.entries(state.faults).find(
      ([words]) => line == words || line.startsWith(`${words} `),
    )?.[1];
    if (at == 0) told = false;
    try {
      if (fault instanceof Error) throw fault;
      const said = fault ? (fault(state, make, usual) ?? "") : usual();
      if (at == 0) told = ordered;
      return said;
    } catch (error) {
      again = /RESOURCE_EXHAUSTED/.test(error?.stderr);
      throw error;
    }
  };
  const changes = () =>
    ran
      .filter(
        (args) => !/ (describe|list|get-iam-policy)( |$)/.test(args.join(" ")),
      )
      .map((args) =>
        args.filter((arg) => !arg.startsWith("--account=")).join(" "),
      );
  return { run, ran, changes };
};
