import postgresEnv, { postgresPasswordEnv } from "../postgres_env.js";

// What a store that keeps its data in PostgreSQL needs from a deployment,
// whichever kind of store it is: the grants its identity holds before its
// first revision starts, and how Cloud Run connects it.

// It reaches its instance through the Cloud SQL socket and reads its
// password from Secret Manager. Cloud SQL has no policy per instance, so
// that role is bound on the project the instance is in, which need not be
// the one deployed to. Both policies can hold conditional bindings, so the
// unconditional choice is stated.
export const postgresBindings = ({ postgres }) => [
  {
    group: ["projects"],
    name: postgres.cloudSqlInstance.split(":")[0],
    flags: ["--condition=None"],
    role: "roles/cloudsql.client",
  },
  {
    group: ["secrets"],
    name: postgres.passwordSecret.split(":")[0],
    flags: ["--condition=None"],
    role: "roles/secretmanager.secretAccessor",
  },
];

// `namespace` is the store's own PostgreSQL schema within the database.
export const postgresRun = ({ postgres, namespace }) => ({
  env: postgresEnv({
    // Cloud Run mounts the instance's Unix socket here.
    host: `/cloudsql/${postgres.cloudSqlInstance}`,
    database: postgres.database,
    user: postgres.user,
    max: postgres.max,
    namespace,
  }),
  cloudSqlInstance: postgres.cloudSqlInstance,
  secrets: { [postgresPasswordEnv]: postgres.passwordSecret },
});
