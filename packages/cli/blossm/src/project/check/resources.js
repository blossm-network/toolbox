import {
  keyShapes,
  names,
  pushIdentity,
  repositoryOf,
  secretsRing,
  slices,
  standing,
} from "@blossm/gcp-project-contract";
import { storeKey } from "@blossm/merge-cli-template/src/deployment_config.js";
import gatewayKeys from "@blossm/merge-cli-template/src/gateway_keys.js";
import mainService from "@blossm/merge-cli-template/src/write_compose/main_service.js";

// What the deployments of the procedures loaded rely on that can be named
// with nothing read: from config.yaml and the procedures' blossm.yaml files
// and source alone. The rows of `blossm project check` are decided from
// these, and `blossm deploy --preflight` lists them.

// The project itself, and what is known of it before it is read.
export const knownOf = ({
  config,
  procedures,
  project,
  env,
  region,
  build,
  registry,
  parent,
  billingAccount,
  account,
}) => {
  const gcp = config.vendors.cloud.gcp;
  return {
    project,
    env,
    region,
    number: gcp.computeUrlIds?.[env],
    parent,
    billingAccount,
    account,
    build,
    push: pushIdentity(project),
    buckets: {
      source: names.sourceBucket(project),
      secrets: gcp.secretsBuckets?.[env],
      roles: gcp.rolesBuckets?.[env],
    },
    repository: repositoryOf(registry),
    loadBalancer: !!procedures[0].run.loadBalancer,
  };
};

// A store kept in PostgreSQL, as config.yaml names it: the project its
// instance is of, which of the two stores it is, and what its rows are
// decided from besides the project.
export const storedIn = ({ procedure, postgres }, setup) => {
  const { database, user, cloudSqlInstance, passwordSecret } = postgres;
  const [sqlProject, sqlRegion, instance] = cloudSqlInstance.split(":");
  const [secret, version] = passwordSecret.split(":");
  // The store a procedure that is no store opts into, or the one it is.
  const store = procedure.postgres || storeKey(procedure.procedure);
  return {
    sqlProject,
    store,
    kept: {
      choices: setup?.cloudSql,
      sql: { instance, connection: cloudSqlInstance, region: sqlRegion },
      stores: { [store]: { database, user, secret, version } },
    },
  };
};

// The keys a procedure uses: those it declares, the one a command gateway
// reads, and the key of each stored secret its source reads by name.
export const keysOf = ({ procedure, secrets = [] }, { env, build }) => [
  ...(procedure.keys ?? []),
  ...gatewayKeys({
    procedure: procedure.procedure,
    env,
    runtimeServiceAccounts: procedure.runtimeServiceAccounts,
    buildServiceAccount: build,
    secretBucketKeyRing: secretsRing.name,
    secretBucketKeyLocation: secretsRing.location,
  }),
  ...secrets.map((name) => ({
    ring: secretsRing.name,
    name,
    location: secretsRing.location,
    use: "decrypt",
  })),
];

// The image a procedure's deployment pushes, which the build of whatever
// calls it pulls.
export const imageOf = ({ procedure }, registry) =>
  mainService({ ...procedure, containerRegistery: registry }).image;

// The reads of one thing each that no row of the project contract has.
export const reads = {
  key: ({ location = "global", ring, name }) => [
    "kms",
    "keys",
    "describe",
    name,
    `--keyring=${ring}`,
    `--location=${location}`,
  ],
  // The versions of a key that can be signed with, which is none where
  // every one is disabled or destroyed.
  enabledVersions: ({ location = "global", ring, name }) => [
    "kms",
    "keys",
    "versions",
    "list",
    `--keyring=${ring}`,
    `--key=${name}`,
    `--location=${location}`,
    "--filter=state=ENABLED",
  ],
  // A stored secret, as `@blossm/gcp-secret` names what it wrote: listed,
  // and never read.
  secretObject: (bucket, name) => [
    "storage",
    "ls",
    `gs://${bucket}/${name}.txt.encrypted`,
  ],
  account: (email) => ["iam", "service-accounts", "describe", email],
  image: (image) => ["artifacts", "docker", "images", "describe", image],
};

// Every such thing, each once, as what kind of thing it is, what it is
// called and the read that shows it there: the buckets, the identities,
// Cloud SQL, the keys with the stored secrets, and the images of what is
// called and not deployed.
export default (loaded) => {
  const { procedures, shared, setup, env, build, project, registry } = loaded;
  const known = knownOf(loaded);
  const found = [];
  const add = (kind, what, read) =>
    found.some((known) => known.kind == kind && known.what == what) ||
    found.push({ kind, what, read });
  for (const which of ["source", "secrets", "roles"])
    if (known.buckets[which])
      add(
        "bucket",
        `gs://${known.buckets[which]}`,
        standing.rows[`${which}Bucket`].read(known),
      );
  add("service account", build, standing.rows.buildIdentity.read(known));
  add("service account", known.push, standing.rows.pushIdentity.read(known));
  for (const key of shared.keys) {
    const what = `${key.location}/${key.ring}/${key.name}`;
    add("signing key", what, reads.key(key));
    add("enabled key version", what, reads.enabledVersions(key));
  }
  for (const entry of procedures) {
    if (entry.upstream) {
      const image = imageOf(entry, registry);
      add("upstream image", image, reads.image(image));
      continue;
    }
    add(
      "service account",
      entry.run.serviceAccount,
      reads.account(entry.run.serviceAccount),
    );
    if (entry.postgres) {
      const { sqlProject, store, kept } = storedIn(entry, setup);
      const rows = slices.postgres.rows;
      if (sqlProject == project)
        for (const [kind, row] of [
          ["Cloud SQL instance", rows.sqlInstance],
          ["Cloud SQL database", rows[`${store}Database`]],
        ])
          add(
            kind,
            row.what({ ...known, ...kept }),
            row.read({ ...known, ...kept }),
          );
    }
    for (const key of keysOf(entry, { env, build })) {
      // A key that signs is among those the procedures share, above.
      if (keyShapes[key.use] == keyShapes.sign) continue;
      const stored = key.ring == secretsRing.name;
      add(
        stored ? "secret key" : "key",
        stored
          ? key.name
          : `${key.location ?? "global"}/${key.ring}/${key.name}`,
        reads.key(key),
      );
      if (stored && known.buckets.secrets)
        add(
          "secret ciphertext",
          reads.secretObject(known.buckets.secrets, key.name)[2],
          reads.secretObject(known.buckets.secrets, key.name),
        );
    }
  }
  return found;
};
