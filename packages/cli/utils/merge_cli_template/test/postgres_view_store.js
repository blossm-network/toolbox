import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import yaml from "yaml";

import loadServices from "./load_services.js";
import { load } from "../../../blossm/test/load.js";
import viewStoreBuild from "../src/write_build/view_store.js";
import mainService from "../src/write_compose/main_service.js";
import databaseService from "../src/write_compose/database_service.js";
import postgresService, {
  postgresServiceKey,
  postgresReady,
  onPostgres,
} from "../src/write_compose/postgres_service.js";
import databaseName from "../src/database_name.js";
import {
  storeKind,
  storeKey,
  eventStoreKind,
  viewStoreKind,
  mongodbConfigured,
  postgresConnection,
  cloudRun,
} from "../src/deployment_config.js";

// These generators only describe builds and Compose files. Nothing here runs
// gcloud, Docker or a database.
const env = "development";
const connection = (overrides) => ({
  database: "blossm_views",
  user: "blossm_views",
  max: 2,
  cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
  passwordSecret: { name: "blossm-views-password", version: "3" },
  ...overrides,
});
// The view store deployed: it names the identity it alone runs as.
const procedure = {
  runtimeServiceAccounts: {
    development:
      "blossm-views@blossm-network-development.iam.gserviceaccount.com",
  },
};
const profile = () => ({
  defaults: { viewStore: "postgres" },
  vendors: {
    viewStore: { postgres: { connections: { development: connection() } } },
    cloud: {
      gcp: {},
    },
  },
});

describe("Store selection", () => {
  it("selects each kind of store on its own, MongoDB where none is named", () => {
    assert.equal(storeKey("event-store"), "eventStore");
    assert.equal(storeKey("view-store"), "viewStore");
    assert.equal(storeKey("command"), undefined);
    const config = { defaults: { eventStore: "postgres" } };
    assert.equal(eventStoreKind(config), "postgres");
    assert.equal(viewStoreKind(config), "mongodb");
    assert.equal(
      viewStoreKind({ defaults: { viewStore: "postgres" } }),
      "postgres",
    );
    assert.equal(
      eventStoreKind({ defaults: { viewStore: "postgres" } }),
      "mongodb",
    );
    assert.equal(viewStoreKind({}), "mongodb");
    // A procedure that keeps no data has no backend.
    assert.equal(storeKind(profile(), "command"), undefined);
    assert.throws(
      () => viewStoreKind({ defaults: { viewStore: "sqlite" } }),
      /defaults\.viewStore must be one of mongodb, postgres/,
    );
  });

  it("says what to configure where a MongoDB store has no settings", () => {
    assert.throws(
      () =>
        mongodbConfigured({
          config: { vendors: { eventStore: { postgres: {} } } },
          procedure: "view-store",
        }),
      /vendors\.viewStore\.mongodb must be configured to deploy a MongoDB view store, or defaults\.viewStore set to postgres/,
    );
    mongodbConfigured({
      config: { vendors: { viewStore: { mongodb: { users: {} } } } },
      procedure: "view-store",
    });
  });

  it("reads a view store's connection from its own vendor", () => {
    const config = profile();
    assert.deepEqual(postgresConnection({ env, config, store: "viewStore" }), {
      database: "blossm_views",
      user: "blossm_views",
      max: 2,
      cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
      passwordSecret: "blossm-views-password:3",
    });
    // Never the event store's.
    assert.throws(
      () => postgresConnection({ env, config }),
      /vendors\.eventStore\.postgres\.connections\.development/,
    );
  });
});

const store = {
  procedure: "view-store",
  name: "sessions",
  context: "team",
  region: "us-east1",
  project: "blossm-network-development",
  serviceName: "us-east1-views-hash",
  containerRegistery: "registry",
  checkInPath: "check-in",
  checkInSchedule: "0 5 * * *",
  uri: "views.example.test",
  mongodbUser: "mongo-user",
  mongodbHost: "mongo-host",
  mongodbProtocol: "mongodb+srv",
};
const deployment = (steps) => {
  const flat = steps.flat();
  const deploy = flat.find((step) => step.args?.includes("deploy"));
  const variables = JSON.parse(
    Buffer.from(
      flat[flat.indexOf(deploy) - 1].args.at(-1),
      "base64",
    ).toString(),
  );
  return { flat, deploy, variables };
};
const flag = (step, name) =>
  step.args.filter((arg) => arg == name || arg.startsWith(`${name}=`));
const grants = (flat) =>
  flat
    .filter((step) => step.args?.includes("add-iam-policy-binding"))
    .map((step) => step.args.join(" "));

describe("PostgreSQL view-store build", () => {
  const generate = (overrides = {}) => {
    const config = profile();
    return viewStoreBuild({
      ...store,
      strict: true,
      postgres: postgresConnection({ env, config, store: "viewStore" }),
      cloudRun: cloudRun({ env, config, procedure }),
      ...overrides,
    });
  };

  it("deploys with the Cloud SQL socket, secret binding and identity", () => {
    const { flat, deploy, variables } = deployment(generate());
    assert.deepEqual(flag(deploy, "--add-cloudsql-instances"), [
      "--add-cloudsql-instances=blossm-network-development:us-east1:blossm-pg",
    ]);
    assert.deepEqual(flag(deploy, "--update-secrets"), [
      "--update-secrets=PG_PASSWORD=blossm-views-password:3",
    ]);
    assert.deepEqual(flag(deploy, "--service-account"), [
      "--service-account=blossm-views@blossm-network-development.iam.gserviceaccount.com",
    ]);
    assert.deepEqual(variables, {
      ...variables,
      PG_HOST: "/cloudsql/blossm-network-development:us-east1:blossm-pg",
      PG_DATABASE: "blossm_views",
      PG_USER: "blossm_views",
      PG_MAX: "2",
      // The store's own schema, named as its MongoDB database would be.
      PG_NAMESPACE: "team_sessions",
      NAME: "sessions",
      CONTEXT: "team",
    });
    // The password is bound by Cloud Run and never enters the build.
    assert.equal(Object.hasOwn(variables, "PG_PASSWORD"), false);
    assert(!Object.keys(variables).some((key) => key.startsWith("MONGODB_")));
    assert(!JSON.stringify(flat).includes("local-fixture-only"));
  });

  it("grants its identity the database and the secret before the service starts", () => {
    const { flat, deploy } = deployment(generate());
    const made = grants(flat);
    assert.equal(made.length, 2);
    assert.match(
      made[0],
      /^projects add-iam-policy-binding blossm-network-development /,
    );
    assert.match(made[0], /--role=roles\/cloudsql\.client/);
    assert.match(
      made[1],
      /^secrets add-iam-policy-binding blossm-views-password /,
    );
    assert.match(made[1], /--role=roles\/secretmanager\.secretAccessor/);
    for (const grant of made)
      assert.match(
        grant,
        /--member=serviceAccount:blossm-views@blossm-network-development\.iam\.gserviceaccount\.com/,
      );
    const last = flat.findLast((step) =>
      step.args?.includes("add-iam-policy-binding"),
    );
    assert(flat.indexOf(last) < flat.indexOf(deploy));
  });

  it("touches no cloud resource in a test-only build", () => {
    const flat = generate({ strict: false, postgres: undefined }).flat();
    assert.deepEqual(grants(flat), []);
    assert(!flat.some((step) => step.args?.includes("deploy")));
  });

  it("leaves a Mongo deployment on its database and without grants", () => {
    const { flat, deploy, variables } = deployment(
      generate({ postgres: undefined }),
    );
    assert.deepEqual(grants(flat), []);
    assert.deepEqual(flag(deploy, "--add-cloudsql-instances"), []);
    assert.deepEqual(flag(deploy, "--update-secrets"), []);
    assert.equal(variables.MONGODB_DATABASE, "team_sessions");
    assert.equal(variables.MONGODB_USER, "mongo-user");
    assert(!Object.keys(variables).some((key) => key.startsWith("PG_")));
  });
});

describe("PostgreSQL view-store local fixture", () => {
  let directory;
  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "blossm-pg-views-"));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));
  const generate = async (overrides = {}) => {
    const write = await load(
      "utils/merge_cli_template/src/write_compose/index.js",
      {
        fs: { writeFileSync },
        yaml,
        path,
        mainService,
        databaseService,
        postgresService,
        postgresServiceKey,
        postgresReady,
        onPostgres,
        databaseName,
        procedureServices: await loadServices(directory, {
          network: "test.network",
        }),
      },
    );
    write({
      config: { procedure: "view-store", testing: { dependencies: [] } },
      procedure: "view-store",
      name: "sessions",
      context: "team",
      workingDir: directory,
      containerRegistery: "registry",
      network: "test.network",
      mainContainerName: "main",
      project: "blossm-network-development",
      eventStore: "mongodb",
      viewStore: "postgres",
      ...overrides,
    });
    return yaml.parse(
      readFileSync(path.join(directory, "docker-compose.yaml"), "utf8"),
    );
  };

  it("runs the store against the disposable PostgreSQL service", async () => {
    const { services } = await generate();
    assert.deepEqual(Object.keys(services).sort(), ["main", "postgres"]);
    const fixture = services.postgres.environment;
    const main = services.main.environment;
    assert.equal(main.PG_HOST, services.postgres.container_name);
    assert.equal(main.PG_DATABASE, fixture.POSTGRES_DB);
    assert.equal(main.PG_USER, fixture.POSTGRES_USER);
    assert.equal(main.PG_PASSWORD, fixture.POSTGRES_PASSWORD);
    assert.equal(main.PG_NAMESPACE, "team_sessions");
    assert.equal(main.NAME, "sessions");
    assert.equal(main.CONTEXT, "team");
    assert.deepEqual(services.main.depends_on, {
      postgres: { condition: "service_healthy" },
    });
    assert(!Object.keys(main).some((key) => key.startsWith("MONGODB_")));
  });

  it("gives each kind of dependent store the backend selected for it", async () => {
    const dependencies = [
      { procedure: "event-store", service: "core", domain: "session" },
      { procedure: "view-store", context: "team", name: "summary" },
    ];
    const pairing = async (eventStore, viewStore) => {
      const { services } = await generate({
        procedure: "projection",
        name: "sessions",
        config: { procedure: "projection", testing: { dependencies } },
        eventStore,
        viewStore,
      });
      const of = (procedure) =>
        Object.values(services).find(
          (service) => service.environment?.PROCEDURE == procedure,
        );
      return {
        services,
        events: of("event-store"),
        views: of("view-store"),
      };
    };
    const onFixture = (service, namespace) => {
      assert.equal(service.environment.PG_NAMESPACE, namespace);
      assert.equal(service.environment.MONGODB_DATABASE, undefined);
      assert.deepEqual(service.depends_on, {
        postgres: { condition: "service_healthy" },
      });
    };
    const onMongo = (service, database) => {
      assert.equal(service.environment.MONGODB_DATABASE, database);
      assert.equal(service.environment.PG_HOST, undefined);
      assert.deepEqual(service.depends_on, ["db"]);
    };

    let made = await pairing("mongodb", "postgres");
    onMongo(made.events, "core_session");
    onFixture(made.views, "team_summary");
    assert.deepEqual(
      JSON.parse(made.services.db.environment.MONGODB_DATABASES),
      ["core_session"],
    );
    assert.ok(made.services.postgres);

    made = await pairing("postgres", "postgres");
    onFixture(made.events, "core_session");
    onFixture(made.views, "team_summary");
    assert.equal(made.services.db, undefined);

    made = await pairing("postgres", "mongodb");
    onFixture(made.events, "core_session");
    onMongo(made.views, "team_summary");

    made = await pairing("mongodb", "mongodb");
    onMongo(made.events, "core_session");
    onMongo(made.views, "team_summary");
    assert.equal(made.services.postgres, undefined);
  });

  it("keeps the Mongo fixture for a view store when Mongo is selected", async () => {
    const { services } = await generate({ viewStore: "mongodb" });
    assert.deepEqual(Object.keys(services).sort(), ["db", "main"]);
    assert.equal(services.main.environment.MONGODB_DATABASE, "team_sessions");
    assert.deepEqual(services.main.depends_on, ["db"]);
  });

  it("gives a dependency command that opts into PostgreSQL the fixture", async () => {
    const command = {
      procedure: "command",
      service: "updates",
      domain: "stream",
      name: "push",
    };
    const folder = path.join(directory, "push");
    mkdirSync(folder);
    writeFileSync(
      path.join(folder, "blossm.yaml"),
      yaml.stringify({ ...command, postgres: "viewStore" }),
    );
    const gateway = (dependencies) =>
      generate({
        procedure: "command-gateway",
        service: "updates",
        domain: "stream",
        name: undefined,
        context: undefined,
        config: { procedure: "command-gateway", testing: { dependencies } },
        viewStore: "mongodb",
      });

    const { services } = await gateway([command]);
    const push = Object.values(services).find(
      (service) => service.environment?.PROCEDURE == "command",
    );
    assert.ok(services.postgres);
    assert.deepEqual(push.depends_on, {
      postgres: { condition: "service_healthy" },
    });
    assert.equal(push.environment.PG_HOST, services.postgres.container_name);
    assert.equal(push.environment.PG_NAMESPACE, "public");
    assert.equal(
      push.environment.PG_PASSWORD,
      services.postgres.environment.POSTGRES_PASSWORD,
    );

    // A command without the opt-in stays off the fixture.
    const plain = await gateway([{ ...command, name: "other" }]);
    assert.deepEqual(Object.keys(plain.services).length, 2);
    assert.equal(plain.services.postgres, undefined);
  });
});
