import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";
import { cliDir } from "./load.js";
import {
  profile,
  deploy,
  deployment,
  workspaceVersion,
  releaseLock,
} from "./postgres_deploy_fixture.js";

// The real deploy command and generator, for a view store. See the fixture:
// no cloud command can run.
const viewStore = {
  domain: "view-store",
  scriptDir: path.join(cliDir, "blossm/src/view_store/deploy"),
  source: "views/stores/sessions/view_store",
  procedure: {
    procedure: "view-store",
    name: "sessions",
    context: "team",
    schema: { device: { ip: "String" } },
    indexes: [[{ "device.ip": 1 }]],
  },
  files: {},
};
const connection = {
  database: "blossm_views",
  user: "blossm_views",
  max: 2,
  cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
  passwordSecret: { name: "blossm-views-password", version: "3" },
};
// The event store is on PostgreSQL in every profile here: a view store is
// selected on its own.
const selecting = (viewStore, vendor) => {
  const config = profile();
  if (viewStore) config.defaults.viewStore = viewStore;
  if (vendor) config.vendors.viewStore = vendor;
  return config;
};
const onPostgres = () =>
  selecting("postgres", {
    postgres: { connections: { development: connection } },
  });
const mongodb = {
  mongodb: {
    users: { development: "blossm" },
    hosts: { development: "mongo.example.test" },
    protocol: "mongodb+srv",
  },
};

describe("PostgreSQL view-store deployment", function () {
  this.timeout(30000);
  let root;
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-pg-views-"));
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (config, args = []) => deploy(root, config, args, {}, viewStore);

  it("assembles and submits a PostgreSQL view store from blossm.yaml", () => {
    const { result, read, calls } = run(onPostgres());
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      calls.at(-1),
      "beta builds submit . --config=build.yaml --project=blossm-network-development",
    );

    const manifest = JSON.parse(read("package.json"));
    assert.equal(
      manifest.dependencies["@blossm/postgres-view-store"],
      workspaceVersion("procedures/view_stores/postgres"),
    );
    assert.equal(
      read("package-lock.json"),
      releaseLock("locks/view-store.postgres.package-lock.json"),
    );
    for (const name of Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    }))
      assert(!name.includes("mongo"), name);
    assert.match(read("index.js"), /from "@blossm\/postgres-view-store"/);
    assert.doesNotMatch(read("index.js"), /mongodb|gcp-secret/);
    assert.deepEqual(
      JSON.parse(read("config.json")).schema,
      viewStore.procedure.schema,
    );
    // With the status this store gives a value a field does not take.
    assert.match(read("base_test/expectations.js"), /invalidValueStatus: 400/);
    // The shared base suite still ships with the service.
    assert.equal(
      read("base_test/integration/index.js"),
      fs.readFileSync(
        path.join(viewStore.scriptDir, "src/base_test/integration/index.js"),
        "utf8",
      ),
    );

    const build = yaml.parse(read("build.yaml"));
    const { args, variables } = deployment(build);
    assert(
      args.includes(
        "--add-cloudsql-instances=blossm-network-development:us-east1:blossm-pg",
      ),
    );
    assert(
      args.includes("--update-secrets=PG_PASSWORD=blossm-views-password:3"),
    );
    assert(
      args.includes(
        "--service-account=blossm-session@blossm-network-development.iam.gserviceaccount.com",
      ),
    );
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(variables).filter(([key]) => /^(PG|MONGODB)_/.test(key)),
      ),
      {
        PG_HOST: "/cloudsql/blossm-network-development:us-east1:blossm-pg",
        PG_DATABASE: "blossm_views",
        PG_USER: "blossm_views",
        PG_MAX: "2",
        PG_NAMESPACE: "team_sessions",
      },
    );
    // Its identity is given the database and the secret before it starts.
    const steps = build.steps.map((step) => (step.args ?? []).join(" "));
    const started = steps.findIndex((step) => step.startsWith("run deploy"));
    assert.deepEqual(
      steps
        .slice(0, started)
        .filter((step) => step.includes("add-iam-policy-binding"))
        .map((step) => step.match(/--role=(\S+)/)[1]),
      ["roles/cloudsql.client", "roles/secretmanager.secretAccessor"],
    );
    // The event store's database and secret are not this store's.
    assert(!read("build.yaml").includes("blossm-postgres-password"));

    const compose = yaml.parse(read("docker-compose.yaml"));
    // The fixture it keeps its rows in, and no MongoDB.
    assert.ok(compose.services.postgres);
    assert.equal(compose.services.db, undefined);
    assert.equal(
      compose.services.main.environment.PG_NAMESPACE,
      "team_sessions",
    );
  });

  it("leaves a view store on MongoDB when only the event store is on PostgreSQL", () => {
    const { result, read } = run(selecting(undefined, mongodb));
    assert.equal(result.status, 0, result.stderr);
    assert.match(read("index.js"), /from "@blossm\/mongodb-view-store"/);
    assert.match(read("base_test/expectations.js"), /invalidValueStatus: 500/);
    assert.equal(
      JSON.parse(read("package.json")).dependencies[
        "@blossm/mongodb-view-store"
      ],
      workspaceVersion("procedures/view_stores/mongodb"),
    );
    assert.equal(
      read("package-lock.json"),
      releaseLock("locks/view-store.mongodb.package-lock.json"),
    );
    const { args, variables } = deployment(yaml.parse(read("build.yaml")));
    assert(!args.some((arg) => arg.startsWith("--add-cloudsql-instances")));
    assert.equal(variables.MONGODB_DATABASE, "team_sessions");
    assert.equal(variables.PG_HOST, undefined);
    const { services } = yaml.parse(read("docker-compose.yaml"));
    assert.ok(services.db);
    assert.equal(services.postgres, undefined);
  });

  for (const [name, config, message] of [
    [
      "no view store backend configured",
      selecting(),
      /vendors\.viewStore\.mongodb must be configured to deploy a MongoDB view store, or defaults\.viewStore set to postgres/,
    ],
    [
      "PostgreSQL selected with no connection",
      selecting("postgres"),
      /vendors\.viewStore\.postgres\.connections\.development must be configured to deploy a PostgreSQL view store/,
    ],
    [
      "an unknown backend",
      selecting("sqlite"),
      /defaults\.viewStore must be one of mongodb, postgres/,
    ],
  ])
    it(`rejects ${name} before any gcloud command`, () => {
      const { result, calls } = run(config);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, message);
      assert.deepEqual(calls, []);
    });

  it("keeps a test-only build away from the deployment profile", () => {
    const { result, read } = run(selecting("postgres"), ["--dry-run"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(read("index.js"), /from "@blossm\/postgres-view-store"/);
    const build = read("build.yaml");
    assert(!build.includes("add-iam-policy-binding"));
    assert(!build.includes("cloudsql"));
  });
});
