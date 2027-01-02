import { apis, grants, serviceAgents } from "@blossm/gcp-project-contract";

// A project as `blossm project check` reads it, for tests: gcloud is stood in
// for by `run`, which is handed each command's arguments and answers from a
// table of what a project holds. Every name is made up.
export const P = "example-network-development";
export const N = "123456789012";
export const R = "us-east1";
const BUILD = `blossm-build@${P}.iam.gserviceaccount.com`;
const PUSH = `cloud-run-pubsub-invoker@${P}.iam.gserviceaccount.com`;
export const OPERATOR = "operator@example.com";
export const builder = `serviceAccount:${BUILD}`;
export const BILLING = "0A1B2C-3D4E5F-6A7B8C";
// What the project is under, as config.yaml says it and as a read gives it.
export const PARENT = "organizations/987654321098";
export const parent = { type: "organization", id: "987654321098" };
export const QUOTA = `beta quotas info list --service=run.googleapis.com --project=${P} --billing-project=${P}`;
export const VERSIONS = `secrets versions list blossm-postgres-password --project=${P}`;
export const RING = `kms keyrings get-iam-policy secrets-bucket --location=global --project=${P}`;
// The four reads everything else waits for. The project's own two are
// written here as they are made of a project with Service Usage and Cloud
// Resource Manager on: charged to the project itself.
export const SERVICES = `services list --enabled --project=${P}`;
export const DESCRIBE = `projects describe ${P} --billing-project=${P}`;
export const BILLED = `billing projects describe ${P}`;
export const POLICY = `projects get-iam-policy ${P} --billing-project=${P}`;
export const bootstrap = [SERVICES, DESCRIBE, BILLED, POLICY];
// The same two as they are made of any other project: charged to the
// project gcloud shares among everyone.
export const shared = (line) => line.replace(` --billing-project=${P}`, "");
export const ORG = `resource-manager org-policies describe run.managed.requireInvokerIam --effective --project=${P} --billing-project=${P}`;
// The region's CPU limit as the quota read gives it, in thousandths.
export const quota = (value, region = R) => [
  { metric: "run.googleapis.com/memory_allocation", dimensionsInfos: [] },
  {
    metric: "run.googleapis.com/cpu_allocation",
    dimensionsInfos: [
      { dimensions: { region: "elsewhere" }, details: { value: "1" } },
      {
        dimensions: { region },
        details: { value },
        applicableLocations: [region],
      },
    ],
  },
];

export const bind = (member, roles) =>
  roles.map((role) => ({ role, members: [member] }));
export const policy = (...bindings) => ({
  bindings: bindings.flat(2),
  etag: "etag",
});
// As the Cloud Storage API has a bucket, which `--raw` asks for.
const bucket = {
  location: R.toUpperCase(),
  iamConfiguration: {
    uniformBucketLevelAccess: { enabled: true },
    publicAccessPrevention: "enforced",
  },
  projectNumber: `${N}`,
};
const account = { email: "some-account", projectId: P, disabled: false };
// The identity a procedure of the fixture runs as, as it is read.
export const RUNTIME = (name) =>
  `iam service-accounts describe ${name}@${P}.iam.gserviceaccount.com --project=${P}`;

// A project that holds everything Dia's session event store asks for, as
// the exact reads the check makes of it and what each answers. It has been
// deployed to, as Dia's has: the build identity holds the read of the
// secrets and roles buckets that a deployment gives it.
export const ready = () => ({
  [DESCRIBE]: {
    projectId: P,
    projectNumber: N,
    lifecycleState: "ACTIVE",
    parent,
  },
  [BILLED]: {
    billingEnabled: true,
    billingAccountName: `billingAccounts/${BILLING}`,
  },
  [SERVICES]: apis.baseline.map((name) => ({
    config: { name },
  })),
  [POLICY]: policy(
    Object.values(serviceAgents).map(({ member, role }) =>
      bind(`serviceAccount:${member(N)}`, [role]),
    ),
    bind(builder, grants.build.project),
    {
      role: grants.build.projectIam.role,
      members: [builder],
      condition: grants.build.projectIam.condition,
    },
    bind(`user:${OPERATOR}`, [
      ...grants.operator.project,
      ...grants.operator.database,
      // As Dia's record has it: on the project, not on the build identity.
      "roles/iam.serviceAccountUser",
    ]),
  ),
  [`artifacts repositories describe blossm --location=${R} --project=${P}`]: {
    format: "DOCKER",
  },
  [`iam service-accounts describe ${BUILD} --project=${P}`]: account,
  [`artifacts repositories get-iam-policy blossm --location=${R} --project=${P}`]:
    policy(bind(builder, grants.build.repository)),
  [`storage buckets describe gs://${P}_cloudbuild --raw --project=${P}`]:
    bucket,
  [`storage buckets get-iam-policy gs://${P}_cloudbuild --project=${P}`]:
    policy(
      bind(builder, grants.build.sourceBucket),
      bind(`user:${OPERATOR}`, grants.operator.sourceBucket),
    ),
  [`storage buckets describe gs://${P}-secrets --raw --project=${P}`]: bucket,
  [`storage buckets get-iam-policy gs://${P}-secrets --project=${P}`]: policy(
    bind(builder, [...grants.build.secretsBucket, grants.deploy.bucketRead]),
    bind(`user:${OPERATOR}`, grants.operator.secretsBucket),
  ),
  [RING]: policy(bind(`user:${OPERATOR}`, grants.operator.secretsRing)),
  [QUOTA]: quota("20000"),
  [`storage buckets describe gs://${P}-roles --raw --project=${P}`]: bucket,
  [`storage buckets get-iam-policy gs://${P}-roles --project=${P}`]: policy(
    bind(builder, [...grants.build.rolesBucket, grants.deploy.bucketRead]),
  ),
  [`kms keyrings describe secrets-bucket --location=global --project=${P}`]: {
    name: `projects/${P}/locations/global/keyRings/secrets-bucket`,
  },
  [`iam service-accounts describe ${PUSH} --project=${P}`]: account,
  [`iam service-accounts get-iam-policy ${PUSH} --project=${P}`]: policy(
    bind(builder, grants.build.pushIdentity),
  ),
  // As the Cloud SQL Admin API documents an instance, made as the
  // fixture's config.yaml chooses it.
  [`sql instances describe blossm-pg --project=${P}`]: {
    connectionName: `${P}:${R}:blossm-pg`,
    region: R,
    databaseVersion: "POSTGRES_17",
    state: "RUNNABLE",
    settings: {
      activationPolicy: "ALWAYS",
      tier: "db-custom-2-7680",
      edition: "ENTERPRISE",
      availabilityType: "ZONAL",
      dataDiskType: "PD_SSD",
      dataDiskSizeGb: "20",
      storageAutoResize: true,
      backupConfiguration: {
        enabled: true,
        startTime: "07:30",
        pointInTimeRecoveryEnabled: true,
      },
      deletionProtectionEnabled: true,
      connectorEnforcement: "REQUIRED",
      ipConfiguration: {
        ipv4Enabled: true,
        sslMode: "ENCRYPTED_ONLY",
        authorizedNetworks: [],
      },
    },
  },
  [`sql databases describe blossm --instance=blossm-pg --project=${P}`]: {
    name: "blossm",
    instance: "blossm-pg",
    project: P,
  },
  [`secrets describe blossm-postgres-password --project=${P}`]: {
    name: `projects/${N}/secrets/blossm-postgres-password`,
    replication: { userManaged: { replicas: [{ location: R }] } },
    labels: { "blossm-password-state": "paired-v1" },
  },
  [VERSIONS]: [
    {
      name: `projects/${N}/secrets/blossm-postgres-password/versions/1`,
      state: "ENABLED",
    },
  ],
  [`secrets get-iam-policy blossm-postgres-password --project=${P}`]: policy(
    bind(builder, grants.build.passwordSecret),
  ),
  [`iam service-accounts get-iam-policy ${BUILD} --project=${P}`]: policy(),
  [RUNTIME("blossm-session")]: account,
});

// What a gateway asks for besides, with the command it routes to.
export const ACCESS = `kms keys describe access --keyring=jwt --location=global --project=${P}`;
// Read for the project given, whatever the command's name suggests.
export const VERIFIED = `domains list-user-verified --project=${P}`;
// The ring that key is kept in, and both as Cloud KMS names them.
export const JWT = `kms keyrings describe jwt --location=global --project=${P}`;
export const jwt = `projects/${P}/locations/global/keyRings/jwt`;
// The versions of that key that can be signed with.
export const ENABLED = `kms keys versions list --keyring=jwt --key=access --location=global --filter=state=ENABLED --project=${P}`;
// The secret a command gateway reads, as it is kept.
export const STORED = `storage ls gs://${P}-secrets/caller-hmac-key.txt.encrypted --project=${P}`;
export const ZONE = `dns managed-zones describe example-development --project=${P}`;
export const ZONE_POLICY = `dns managed-zones get-iam-policy example-development --project=${P}`;
// What a command that signs asks for: its ring and its key.
export const signing = () => ({
  [JWT]: { name: jwt },
  [ACCESS]: {
    name: `${jwt}/cryptoKeys/access`,
    purpose: "ASYMMETRIC_SIGN",
    versionTemplate: { algorithm: "PQ_SIGN_ML_DSA_65" },
  },
  [ENABLED]: [{ name: `${jwt}/cryptoKeys/access/cryptoKeyVersions/1` }],
});
export const gateway = () => ({
  ...ready(),
  ...signing(),
  [`kms keys describe caller-hmac-key --keyring=secrets-bucket --location=global --project=${P}`]:
    { purpose: "ENCRYPT_DECRYPT" },
  [ZONE]: {
    name: "example-development",
    dnsName: "development.example.network.",
    visibility: "public",
    dnssecConfig: { state: "on" },
  },
  [ZONE_POLICY]: policy(bind(builder, grants.build.zone)),
  [VERIFIED]: [{ id: "example.network" }],
  [ORG]: { constraint: "constraints/run.managed.requireInvokerIam" },
  [RUNTIME("blossm-session-gateway")]: account,
  [RUNTIME("blossm-session-start")]: account,
  [STORED]: [{ url: `gs://${P}-secrets/caller-hmac-key.txt.encrypted` }],
});

// What gcloud prints when it fails, with what must never be repeated.
export const LEAK = "operator-address@example.com token-ya29.secret";
export const failure = (stderr) =>
  Object.assign(new Error("Command failed"), {
    stderr: `ERROR: (gcloud) ${stderr} for ${LEAK}`,
  });
export const denied = failure(
  "PERMISSION_DENIED: Permission denied on resource",
);
const notFound = failure("NOT_FOUND: Requested entity was not found");

// As Resource Manager says it of the project gcloud charges by default.
export const exhausted = failure(
  "RESOURCE_EXHAUSTED: Quota exceeded for quota metric 'Read requests' and limit 'Read requests per minute' of service 'cloudresourcemanager.googleapis.com' for consumer 'project_number:1'. reason: RATE_LIMIT_EXCEEDED",
);
// As Service Usage says it of a project that has it off. The words are an
// assumption: no real gcloud has been asked.
export const usageOff = (project = P) =>
  failure(
    `PERMISSION_DENIED: Service Usage API has not been used in project ${project} before or it is disabled. reason: SERVICE_DISABLED service: serviceusage.googleapis.com consumer: projects/${project}`,
  );

// gcloud, stood in for. It holds the reader to how the four first reads are
// made: one at a time, in their order, the project's own two charged to the
// project only when the answer for its APIs has both Service Usage and Cloud
// Resource Manager on, and the other two never. A read made any other way
// fails, as nothing a row could take for an answer. `limits` is how many
// times a read, by its line as it is run, is first refused for asking too
// often.
export const stand = (answers, { limits = {} } = {}) => {
  const ran = [];
  let busy = false;
  let next = 0;
  const wrong = (why) => new Error(`The stand-in was asked wrongly: ${why}`);
  const charges = () =>
    Array.isArray(answers[SERVICES]) &&
    apis.quota.every((name) =>
      answers[SERVICES].some((service) => service.config?.name == name),
    );
  const run = async (args) => {
    ran.push(args);
    const line = args
      .filter((arg) => !/^--(format|account)=/.test(arg))
      .join(" ");
    const at = bootstrap.findIndex(
      (known) => known == line || shared(known) == line,
    );
    if (at != -1) {
      if (busy) throw wrong("two of the first reads at once");
      busy = true;
      await new Promise((resolve) => setImmediate(resolve));
      busy = false;
      if (limits[line] > 0) {
        limits[line]--;
        throw exhausted;
      }
      if (at != next) throw wrong(`${line} out of its order`);
      next++;
      if ([DESCRIBE, POLICY].includes(bootstrap[at])) {
        const own = line == bootstrap[at];
        if (own && !charges()) throw denied;
        if (!own && charges())
          throw wrong(`${line} not charged to the project`);
      }
    }
    const answer = answers[at == -1 ? line : bootstrap[at]];
    if (answer === undefined) throw notFound;
    if (answer instanceof Error) throw answer;
    return JSON.stringify(answer);
  };
  return { run, ran };
};
