import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import yaml from "yaml";

import loadServices from "./load_services.js";
import { load } from "../../../blossm/test/load.js";
import eventStoreBuild from "../src/write_build/event_store.js";
import { postgresBindings } from "../src/write_build/postgres_runtime.js";
import writeBuild from "../src/write_build/index.js";
import mainService from "../src/write_compose/main_service.js";
import databaseService from "../src/write_compose/database_service.js";
import postgresService, {
  postgresServiceKey,
  postgresReady,
  onPostgres,
} from "../src/write_compose/postgres_service.js";
import databaseName from "../src/database_name.js";
import {
  eventStoreKind,
  postgresConnection,
  registry,
  buildServiceAccount,
  cloudRun,
  ownRuntimeAccounts,
  reservedVariables,
} from "../src/deployment_config.js";

// These generators only describe builds and Compose files. Nothing here runs
// gcloud, Docker or a database.
const env = "development";
// The procedure deployed: it names the identity it alone runs as.
const session =
  "blossm-session@blossm-network-development.iam.gserviceaccount.com";
const procedure = { runtimeServiceAccounts: { development: session } };
const profile = () => ({
  defaults: { eventStore: "postgres" },
  vendors: {
    eventStore: {
      postgres: {
        connections: {
          development: {
            database: "blossm",
            user: "blossm_runtime",
            max: 2,
            cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
            passwordSecret: { name: "blossm-postgres-password", version: "1" },
          },
        },
      },
    },
    cloud: {
      gcp: {
        defaults: { region: "us-east1" },
        registries: {
          development:
            "us-east1-docker.pkg.dev/blossm-network-development/blossm",
        },
        buildServiceAccounts: {
          development:
            "blossm-build@blossm-network-development.iam.gserviceaccount.com",
        },
        ingress: { development: "all" },
        maxInstances: { development: 1 },
        minInstances: { development: 0 },
        cpu: { development: 0.25 },
      },
    },
  },
});

const store = {
  procedure: "event-store",
  service: "core",
  domain: "session",
  actions: ["start"],
  region: "us-east1",
  project: "blossm-network-development",
  serviceName: "us-east1-store-hash",
  blockSchedule: "0 5 * * *",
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

describe("PostgreSQL event-store deployment profile", () => {
  it("reads another kind of store's connection from its own vendor, and refuses one it does not know", () => {
    const config = profile();
    const connection = {
      database: "blossm_views",
      user: "blossm_view_runtime",
      max: 2,
      cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
      passwordSecret: { name: "blossm-views-password", version: 1 },
    };
    assert.throws(
      () => postgresConnection({ env, config, store: "viewStore" }),
      /vendors\.viewStore\.postgres\.connections\.development must be configured to deploy a PostgreSQL view store/,
    );
    config.vendors.viewStore = {
      postgres: { connections: { [env]: connection } },
    };
    assert.deepEqual(postgresConnection({ env, config, store: "viewStore" }), {
      ...connection,
      passwordSecret: "blossm-views-password:1",
    });
    assert.throws(
      () => postgresConnection({ env, config, store: "cache" }),
      /No kind of store is configured under vendors\.cache/,
    );
  });
  it("grants the database role on the project the instance is in", () => {
    const [sql, secret] = postgresBindings({
      postgres: {
        cloudSqlInstance: "another-project:us-east1:some-instance",
        passwordSecret: "some-secret:3",
      },
    });
    assert.deepEqual(sql, {
      group: ["projects"],
      name: "another-project",
      flags: ["--condition=None"],
      role: "roles/cloudsql.client",
    });
    assert.equal(secret.name, "some-secret");
  });
  it("refuses two procedures of a workspace that run as one account, by where they are", () => {
    const at = (dir, account) => ({
      file: `/workspace/${dir}/blossm.yaml`,
      config: { runtimeServiceAccounts: { [env]: account, other: "shared" } },
    });
    const own = (procedures) =>
      ownRuntimeAccounts({ env, root: "/workspace", procedures });
    // Another environment's is not this deployment's to refuse, and one
    // that names none is refused where it is deployed.
    assert.doesNotThrow(() =>
      own([
        at("a", "one"),
        at("b", "two"),
        { file: "/workspace/c", config: {} },
      ]),
    );
    assert.throws(
      () => own([at("a", "one"), at("b/c", "two"), at("d", "one")]),
      {
        message: `a and d name the same runtime service account for ${env}. Each procedure names the one it alone runs as under runtimeServiceAccounts in its own blossm.yaml.`,
      },
    );
  });

  it("reads the development profile", () => {
    const config = profile();
    assert.equal(eventStoreKind(config), "postgres");
    assert.deepEqual(postgresConnection({ env, config }), {
      database: "blossm",
      user: "blossm_runtime",
      max: 2,
      cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
      passwordSecret: "blossm-postgres-password:1",
    });
    assert.deepEqual(cloudRun({ env, config, procedure }), {
      serviceAccount:
        "blossm-session@blossm-network-development.iam.gserviceaccount.com",
      vpcNetwork: undefined,
      redis: false,
      egress: false,
      redisDetached: false,
      ingress: "all",
      maxInstances: 1,
      minInstances: 0,
      cpu: 0.25,
      loadBalancer: undefined,
    });
    assert.equal(
      registry({ env, config }),
      "us-east1-docker.pkg.dev/blossm-network-development/blossm",
    );
    assert.equal(
      buildServiceAccount({ env, config }),
      "blossm-build@blossm-network-development.iam.gserviceaccount.com",
    );
  });

  it("has no default for the store, and refuses a profile that leaves out what it cannot be without", () => {
    assert.equal(
      eventStoreKind({ vendors: { cloud: { gcp: {} } } }),
      "mongodb",
    );
    const without = (key) => {
      const config = profile();
      delete config.vendors.cloud.gcp[key];
      return config;
    };
    assert.throws(
      () => registry({ env, config: without("registries") }),
      /config\.yaml vendors\.cloud\.gcp\.registries\.development must be an Artifact Registry path/,
    );
    assert.throws(
      () =>
        buildServiceAccount({ env, config: without("buildServiceAccounts") }),
      /config\.yaml vendors\.cloud\.gcp\.buildServiceAccounts\.development must be the email/,
    );
    // Another environment's choice is not this one's.
    for (const read of [registry, buildServiceAccount])
      assert.throws(
        () => read({ env: "production", config: profile(), procedure }),
        /config\.yaml vendors\.cloud\.gcp\.\w+\.production must be /,
      );
  });

  const own =
    "blossm-session-start@blossm-network-development.iam.gserviceaccount.com";
  const identity = (procedure, config = profile()) =>
    cloudRun({ env, config, procedure }).serviceAccount;

  it("runs a procedure as the identity its blossm.yaml names for the environment", () => {
    assert.equal(
      identity({ runtimeServiceAccounts: { development: own } }),
      own,
    );
    assert.equal(
      identity({
        runtimeServiceAccounts: { development: own, production: session },
      }),
      own,
    );
  });

  it("refuses a procedure that names no identity for the environment", () => {
    assert.throws(
      () => identity({}),
      /blossm\.yaml runtimeServiceAccounts must be a map/,
    );
    assert.throws(
      () => identity({ runtimeServiceAccounts: { production: own } }),
      /blossm\.yaml runtimeServiceAccounts\.development must be the email of the service account this procedure alone runs as/,
    );
  });

  // It would read as the account every procedure runs as, and none does.
  it("refuses a config.yaml that names an account for procedures to share, whatever it holds", () => {
    for (const value of [{ development: session }, {}, null]) {
      const shared = profile();
      shared.vendors.cloud.gcp.runtimeServiceAccounts = value;
      for (const procedure of [
        {},
        { runtimeServiceAccounts: { development: own } },
      ])
        assert.throws(
          () => identity(procedure, shared),
          /config\.yaml vendors\.cloud\.gcp\.runtimeServiceAccounts must be removed.*its own blossm\.yaml/,
        );
    }
  });

  for (const [name, runtimeServiceAccounts] of [
    ["null", null],
    ["empty", {}],
    ["text", own],
    ["list", [own]],
    ["null entry", { development: null }],
    ["empty entry", { development: "" }],
    ["public member", { development: "allUsers" }],
    ["non-service account", { development: "someone@example.com" }],
    // A name Google makes no account under.
    ["a name that starts with a digit", { development: `1${own}` }],
    ["a name that starts with a dash", { development: `-${own}` }],
    ["a name that ends with a dash", { development: own.replace("@", "-@") }],
    [
      "a name under six characters",
      { development: own.replace(/^[^@]+/, "short") },
    ],
    [
      "a name over thirty characters",
      { development: own.replace(/^[^@]+/, "a".repeat(31)) },
    ],
    [
      "a project's default account",
      { development: "123456789012-compute@developer.gserviceaccount.com" },
    ],
    // Every entry is checked, not only the selected environment.
    ["invalid other environment", { development: own, production: "" }],
  ]) {
    it(`rejects a procedure runtime identity override: ${name}`, () => {
      assert.throws(
        () => identity({ runtimeServiceAccounts }),
        /blossm\.yaml runtimeServiceAccounts.* must be /,
      );
    });
  }

  const connection = (config) =>
    config.vendors.eventStore.postgres.connections.development;
  for (const [name, mutate, read = postgresConnection] of [
    [
      "unknown event store",
      (c) => (c.defaults.eventStore = "mysql"),
      ({ config }) => eventStoreKind(config),
    ],
    ["missing connection", (c) => delete c.vendors.eventStore.postgres],
    [
      "another environment only",
      (c) => {
        c.vendors.eventStore.postgres.connections = {
          production: connection(c),
        };
      },
    ],
    ["missing database", (c) => delete connection(c).database],
    ["unsafe database", (c) => (connection(c).database = "blossm;drop")],
    ["missing user", (c) => delete connection(c).user],
    ["zero pool", (c) => (connection(c).max = 0)],
    ["text pool", (c) => (connection(c).max = "2")],
    ["missing instance", (c) => delete connection(c).cloudSqlInstance],
    ["bare instance", (c) => (connection(c).cloudSqlInstance = "blossm-pg")],
    [
      "instance injection",
      (c) => (connection(c).cloudSqlInstance = "a:b:c,d:e:f"),
    ],
    ["missing secret", (c) => delete connection(c).passwordSecret],
    [
      "secret path injection",
      (c) => (connection(c).passwordSecret.name = "a:1,B=c"),
    ],
    [
      "unpinned secret",
      (c) => (connection(c).passwordSecret.version = "latest"),
    ],
    [
      "missing secret version",
      (c) => delete connection(c).passwordSecret.version,
    ],
    [
      "invalid registry",
      (c) => (c.vendors.cloud.gcp.registries.development = "bad registry"),
      registry,
    ],
    [
      "invalid build account",
      (c) =>
        (c.vendors.cloud.gcp.buildServiceAccounts.development =
          "someone@example.com"),
      buildServiceAccount,
    ],
    [
      "a registry that is not Artifact Registry",
      (c) => (c.vendors.cloud.gcp.registries.development = "us.gcr.io/p"),
      registry,
    ],
    [
      "invalid ingress",
      (c) => (c.vendors.cloud.gcp.ingress.development = "public"),
      cloudRun,
    ],
    [
      "zero max instances",
      (c) => (c.vendors.cloud.gcp.maxInstances.development = 0),
      cloudRun,
    ],
    [
      "negative min instances",
      (c) => (c.vendors.cloud.gcp.minInstances.development = -1),
      cloudRun,
    ],
    ...[0.05, 3, "1", 1.5].map((cpu) => [
      `a CPU of ${JSON.stringify(cpu)}`,
      (c) => (c.vendors.cloud.gcp.cpu.development = cpu),
      cloudRun,
    ]),
    [
      "min above max",
      (c) => (c.vendors.cloud.gcp.minInstances.development = 2),
      cloudRun,
    ],
  ]) {
    it(`rejects ${name}`, () => {
      const config = profile();
      mutate(config);
      assert.throws(
        () => read({ env, config, procedure }),
        /config\.yaml .* must be /,
      );
    });
  }
});

describe("PostgreSQL event-store build", () => {
  const generate = (overrides = {}) => {
    const config = profile();
    return eventStoreBuild({
      ...store,
      strict: true,
      eventStoreKind: "postgres",
      postgres: postgresConnection({ env, config }),
      cloudRun: cloudRun({ env, config, procedure }),
      containerRegistery: registry({ env, config }),
      ...overrides,
    });
  };

  it("deploys with the Cloud SQL socket, secret binding and identity", () => {
    const { flat, deploy, variables } = deployment(generate());
    assert.deepEqual(deploy.args.slice(0, 3), [
      "run",
      "deploy",
      "us-east1-store-hash",
    ]);
    assert.deepEqual(flag(deploy, "--image"), [
      "--image=us-east1-docker.pkg.dev/blossm-network-development/blossm/event-store",
    ]);
    assert.deepEqual(flag(deploy, "--add-cloudsql-instances"), [
      "--add-cloudsql-instances=blossm-network-development:us-east1:blossm-pg",
    ]);
    // Its password is added to what the service is bound, by name. With
    // no switches in config.yaml the cache's secrets are never named.
    assert.deepEqual(flag(deploy, "--update-secrets"), [
      "--update-secrets=PG_PASSWORD=blossm-postgres-password:1",
    ]);
    assert.deepEqual(flag(deploy, "--remove-secrets"), []);
    assert.deepEqual(flag(deploy, "--set-secrets"), []);
    assert.deepEqual(flag(deploy, "--service-account"), [
      "--service-account=blossm-session@blossm-network-development.iam.gserviceaccount.com",
    ]);
    assert.deepEqual(flag(deploy, "--max-instances"), ["--max-instances=1"]);
    assert.deepEqual(flag(deploy, "--min-instances"), ["--min-instances=0"]);
    // A fraction of a CPU serves one request at a time.
    assert.deepEqual(flag(deploy, "--cpu"), ["--cpu=0.25"]);
    assert.deepEqual(flag(deploy, "--concurrency"), ["--concurrency=1"]);
    assert.deepEqual(variables, {
      ...variables,
      PG_HOST: "/cloudsql/blossm-network-development:us-east1:blossm-pg",
      PG_DATABASE: "blossm",
      PG_USER: "blossm_runtime",
      PG_MAX: "2",
      PG_NAMESPACE: "core_session",
      GCP_REGION: "us-east1",
      DOMAIN: "session",
      SERVICE: "core",
    });
    // The password is bound by Cloud Run and never enters the build.
    assert.equal(Object.hasOwn(variables, "PG_PASSWORD"), false);
    assert(!Object.keys(variables).some((key) => key.startsWith("MONGODB_")));
    assert(!JSON.stringify(flat).includes("local-fixture-only"));
  });

  it("denies public access and clears the network of a service that has none", () => {
    const { deploy } = deployment(generate());
    assert.deepEqual(flag(deploy, "--ingress"), ["--ingress=all"]);
    assert.deepEqual(flag(deploy, "--no-allow-unauthenticated"), [
      "--no-allow-unauthenticated",
    ]);
    assert.deepEqual(flag(deploy, "--allow-unauthenticated"), []);
    // Cloud Run keeps a previous revision's network unless it is cleared,
    // and gcloud takes that alone: no tag is cleared beside it.
    assert.deepEqual(flag(deploy, "--clear-network"), ["--clear-network"]);
    for (const name of [
      ...["--network", "--subnet", "--vpc-egress", "--network-tags"],
      ...["--clear-network-tags", "--vpc-connector", "--clear-vpc-connector"],
    ])
      assert.deepEqual(flag(deploy, name), [], name);
    assert(!JSON.stringify(deploy).includes("allUsers"));
  });

  const blossm = (kind) => ({ ...procedure, procedure: kind });
  const switched = (redis, fixedEgress = false) => {
    const config = profile();
    config.vendors.cloud.gcp.projectSetup = {
      development: { serviceNetworking: { redis, fixedEgress } },
    };
    return config;
  };
  const consumers = [
    ...["command", "fact", "projection"],
    ...["command-gateway", "fact-gateway", "view-gateway"],
  ];
  const others = ["event-store", "view-store", "job", "view-composite"];
  const attached = (deploy) =>
    [
      ...["--network", "--subnet", "--vpc-egress", "--network-tags"],
      ...["--clear-network", "--clear-network-tags"],
      ...["--update-secrets", "--remove-secrets"],
    ].flatMap((name) => flag(deploy, name));
  const cleared = [
    "--clear-network",
    "--remove-secrets=REDIS_CONNECTION,REDIS_PASSWORD",
  ];

  it("attaches exactly the six kinds that use the cache, and only with its switch on", () => {
    for (const kind of [...consumers, ...others]) {
      const run = (config) =>
        deployment(
          generate({
            postgres: undefined,
            cloudRun: cloudRun({ env, config, procedure: blossm(kind) }),
          }),
        ).deploy;
      assert.deepEqual(
        attached(run(switched(true))),
        consumers.includes(kind)
          ? [
              "--network=blossm-services",
              "--subnet=blossm-services",
              "--vpc-egress=private-ranges-only",
              "--network-tags=blossm-redis",
              "--update-secrets=REDIS_CONNECTION=blossm-redis-connection:1,REDIS_PASSWORD=blossm-redis-auth:1",
            ]
          : cleared,
        kind,
      );
      // Off, every kind has the cache's two secrets unbound by name. With
      // no switches at all the cache is never named: absent is not off.
      assert.deepEqual(attached(run(switched(false))), cleared, kind);
      assert.deepEqual(attached(run(profile())), ["--clear-network"], kind);
      // The three states: attached, detached where the switches are there,
      // and neither where they are not.
      const detached = (config) =>
        cloudRun({ env, config, procedure: blossm(kind) }).redisDetached;
      assert.equal(detached(switched(true)), !consumers.includes(kind), kind);
      assert.equal(detached(switched(false)), true, kind);
      assert.equal(detached(profile()), false, kind);
    }
  });

  it("sends all of every kind's traffic but a store's out by the one address with fixed outbound on, tagged for the cache only where it uses it", () => {
    const stores = ["event-store", "view-store"];
    const secrets =
      "--update-secrets=REDIS_CONNECTION=blossm-redis-connection:1,REDIS_PASSWORD=blossm-redis-auth:1";
    for (const kind of [...consumers, ...others]) {
      const run = (config) =>
        deployment(
          generate({
            postgres: undefined,
            cloudRun: cloudRun({ env, config, procedure: blossm(kind) }),
          }),
        ).deploy;
      const out = [
        "--network=blossm-services",
        "--subnet=blossm-services",
        "--vpc-egress=all-traffic",
      ];
      // A store is deployed as with the switch off: it reaches its
      // database by the connector over a public address, which a service
      // that sends all its traffic into a network is not to.
      if (stores.includes(kind)) {
        for (const redis of [false, true])
          assert.deepEqual(attached(run(switched(redis, true))), cleared, kind);
        continue;
      }
      // Alone: no tag, and the cache's secrets taken off.
      assert.deepEqual(
        attached(run(switched(false, true))),
        [...out, "--clear-network-tags", cleared[1]],
        kind,
      );
      // With the cache: its tag and secrets only where the kind uses it.
      assert.deepEqual(
        attached(run(switched(true, true))),
        consumers.includes(kind)
          ? [...out, "--network-tags=blossm-redis", secrets]
          : [...out, "--clear-network-tags", cleared[1]],
        kind,
      );
    }
    // A store on PostgreSQL keeps its connector and is on no network.
    const { deploy } = deployment(
      generate({
        cloudRun: cloudRun({ env, config: switched(true, true), procedure }),
      }),
    );
    assert.deepEqual(flag(deploy, "--vpc-egress"), []);
    assert.equal(flag(deploy, "--add-cloudsql-instances").length, 1);
    // A procedure's own network still wins, and only its private traffic
    // goes through it.
    const own = cloudRun({
      env,
      config: switched(true, true),
      procedure: {
        ...blossm("command"),
        vpcEgress: {
          development: { network: "some-network", subnet: "some-subnet" },
        },
      },
    });
    assert.equal(own.egress, false);
    assert.deepEqual(
      attached(
        deployment(generate({ postgres: undefined, cloudRun: own })).deploy,
      ).slice(0, 4),
      [
        "--network=some-network",
        "--subnet=some-subnet",
        "--vpc-egress=private-ranges-only",
        "--clear-network-tags",
      ],
    );
  });

  it("refuses, named where it is, a procedure on the services' network in a region other than the default", () => {
    for (const [kind, redis, fixedEgress] of [
      ["command", true, false],
      ["job", false, true],
      ["command", true, true],
    ])
      assert.throws(
        () =>
          cloudRun({
            env,
            config: switched(redis, fixedEgress),
            procedure: { ...blossm(kind), region: "europe-west1" },
            at: "services/animals/domains/bird/commands/land",
          }),
        /^Error: services\/animals\/domains\/bird\/commands\/land: blossm\.yaml region must be left out, or be the default region of config\.yaml/,
      );
    // Its own region is fine where it is on no shared network: a store
    // under fixed outbound, a kind that is not the cache's, or no switches.
    for (const [kind, config] of [
      ["event-store", switched(true, true)],
      ["job", switched(true, false)],
      ["command", profile()],
    ])
      cloudRun({
        env,
        config,
        procedure: { ...blossm(kind), region: "europe-west1" },
      });
    // Nor is the default region named outright.
    cloudRun({
      env,
      config: switched(true, true),
      procedure: {
        ...blossm("command"),
        region: profile().vendors.cloud.gcp.defaults.region,
      },
    });
  });

  it("sends a procedure's private traffic into the network it names, which always wins", () => {
    const vpcEgress = {
      development: { network: "some-network", subnet: "some-subnet" },
    };
    for (const config of [profile(), switched(true)])
      for (const kind of ["command", "event-store"]) {
        const run = cloudRun({
          env,
          config,
          procedure: { ...blossm(kind), vpcEgress },
        });
        assert.equal(run.redis, false);
        // Detached with the switches there, since its own network wins.
        assert.equal(
          run.redisDetached,
          !!config.vendors.cloud.gcp.projectSetup,
        );
        const { deploy, flat } = deployment(
          generate({ postgres: undefined, cloudRun: run }),
        );
        // Its own network, with no tag of the cache and neither secret.
        assert.deepEqual(attached(deploy), [
          "--network=some-network",
          "--subnet=some-subnet",
          "--vpc-egress=private-ranges-only",
          "--clear-network-tags",
          ...(run.redisDetached
            ? ["--remove-secrets=REDIS_CONNECTION,REDIS_PASSWORD"]
            : []),
        ]);
        assert(!JSON.stringify(flat).includes("blossm-redis"));
      }
    const config = switched(true);
    // An environment the map does not name is as one that names none.
    assert.equal(
      cloudRun({
        env,
        config,
        procedure: {
          ...blossm("command"),
          vpcEgress: { production: vpcEgress.development },
        },
      }).redis,
      true,
    );
    for (const invalid of [
      null,
      {},
      { development: "some-network" },
      { development: { network: "some-network" } },
      { production: { network: "Some Network", subnet: "some-subnet" } },
    ])
      assert.throws(
        () =>
          cloudRun({
            env,
            config,
            procedure: { ...procedure, vpcEgress: invalid },
          }),
        /blossm\.yaml vpcEgress.* must be /,
      );
  });

  it("keeps a store's password beside the cache's removal, and never replaces what a service is bound", () => {
    const { deploy } = deployment(
      generate({
        cloudRun: cloudRun({ env, config: switched(true), procedure }),
      }),
    );
    assert.deepEqual(attached(deploy), [
      "--clear-network",
      "--update-secrets=PG_PASSWORD=blossm-postgres-password:1",
      "--remove-secrets=REDIS_CONNECTION,REDIS_PASSWORD",
    ]);
    assert.deepEqual(flag(deploy, "--set-secrets"), []);
    assert.deepEqual(flag(deploy, "--add-cloudsql-instances"), [
      "--add-cloudsql-instances=blossm-network-development:us-east1:blossm-pg",
    ]);
  });

  it("refuses a connector and a cache that config.yaml still names, whatever each says", () => {
    for (const value of [
      null,
      {},
      { development: null },
      { development: "c" },
    ]) {
      const config = profile();
      config.vendors.cloud.gcp.vpcConnectors = value;
      assert.throws(
        () => cloudRun({ env, config, procedure }),
        /^Error: config\.yaml vendors\.cloud\.gcp\.vpcConnectors must be removed: no service is attached through a VPC connector\./,
      );
    }
    for (const value of [
      null,
      {},
      { redis: { host: { development: "cache.example.test" } } },
    ]) {
      const config = profile();
      config.vendors.cache = value;
      assert.throws(
        () => cloudRun({ env, config, procedure }),
        (error) =>
          /^config\.yaml vendors\.cache must be removed/.test(error.message) &&
          !error.message.includes("example.test"),
      );
    }
  });

  it("lets no procedure set what a service is told of the cache", () => {
    for (const name of [
      ...["REDIS_CONNECTION", "REDIS_PASSWORD"],
      ...["REDIS_HOST", "REDIS_PORT"],
    ])
      for (const key of ["env", "devEnv"])
        assert.throws(
          () =>
            reservedVariables({ [key]: { OTHER: "x", [name]: "Sentinel" } }),
          (error) =>
            error.message ==
              `blossm.yaml ${key} must not set ${name}: a deployment sets what a service is told of the cache.` &&
            !error.message.includes("Sentinel"),
        );
    reservedVariables({ env: { OTHER: "x" }, devEnv: undefined });
  });

  it("provisions both task queues in the service region", () => {
    const { flat } = deployment(generate());
    for (const name of [
      "event-store-core-session",
      "event-store-core-session-create-block",
    ]) {
      const create = flat.filter((step) =>
        JSON.stringify(step.args).includes(
          `"tasks","queues","create","${name}"`,
        ),
      );
      const update = flat.filter((step) =>
        JSON.stringify(step.args).includes(
          `"tasks","queues","update","${name}"`,
        ),
      );
      assert.equal(create.length, 1, name);
      assert.equal(update.length, 1, name);
      // Describe and create target the same location as the runtime enqueue.
      assert.equal(flag(create[0], "--location").length, 2);
      for (const step of [...create, ...update])
        for (const location of flag(step, "--location"))
          assert.equal(location, "--location=us-east1");
    }
    assert(!JSON.stringify(flat).includes("us-central1"));
    // The Scheduler job that drives block creation remains its own resource.
    assert.equal(
      flat.filter((step) =>
        JSON.stringify(step.args).includes(
          `"scheduler","jobs","create","http","event-store-core-session-create-block"`,
        ),
      ).length,
      1,
    );
  });

  it("keeps deployment keys but touches no cloud resource in a test-only build", () => {
    const kms = (steps) =>
      steps
        .flat()
        .filter(
          (step) =>
            step.args?.includes("kms") &&
            !step.args.includes("add-iam-policy-binding"),
        );
    assert.equal(kms(generate()).length, 3);
    const local = generate({ strict: false, postgres: undefined }).flat();
    assert.deepEqual(
      local.filter((step) => step.name == "gcr.io/cloud-builders/gcloud"),
      [],
    );
    assert(!JSON.stringify(local).includes("blossm-postgres-password"));
    // Mongo's local block creation still signs with KMS.
    assert.equal(kms(eventStoreBuild({ ...store, strict: false })).length, 3);
  });

  it("leaves a Mongo deployment on its ingress and database, with no connector or account of its own making", () => {
    const { flat, deploy, variables } = deployment(
      eventStoreBuild({
        ...store,
        strict: true,
        containerRegistery: "registry",
        cloudRun: { serviceAccount: session },
      }),
    );
    assert.deepEqual(flag(deploy, "--vpc-connector"), []);
    assert.deepEqual(flag(deploy, "--vpc-egress"), []);
    assert.deepEqual(flag(deploy, "--clear-network"), ["--clear-network"]);
    assert.deepEqual(flag(deploy, "--ingress"), ["--ingress=internal"]);
    assert.deepEqual(flag(deploy, "--allow-unauthenticated"), []);
    assert.deepEqual(flag(deploy, "--service-account"), [
      `--service-account=${session}`,
    ]);
    assert(!/compute@developer|us-east1-network/.test(JSON.stringify(deploy)));
    for (const name of [
      "--max-instances",
      "--min-instances",
      "--cpu",
      "--concurrency",
      "--add-cloudsql-instances",
      "--set-secrets",
      "--update-secrets",
    ])
      assert.deepEqual(flag(deploy, name), [], name);
    assert.equal(variables.MONGODB_DATABASE, "core_session");
    assert.equal(variables.MONGODB_USER, "mongo-user");
    assert.equal(variables.MONGODB_HOST, "mongo-host");
    assert.equal(variables.MONGODB_PROTOCOL, "mongodb+srv");
    assert(!Object.keys(variables).some((key) => key.startsWith("PG_")));
    assert(!JSON.stringify(flat).includes("cloudsql"));
  });

  it("submits every build under the build identity, with its own log destination", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "blossm-pg-build-"));
    try {
      const write = (overrides) => {
        writeBuild({
          ...store,
          workingDir: directory,
          strict: true,
          operationName: "store",
          operationHash: "hash",
          ...overrides,
        });
        return yaml.parse(
          readFileSync(path.join(directory, "build.yaml"), "utf8"),
        );
      };
      const config = profile();
      const build = write({
        eventStore: "postgres",
        postgres: postgresConnection({ env, config }),
        cloudRun: cloudRun({ env, config, procedure }),
        buildServiceAccount: buildServiceAccount({ env, config }),
      });
      assert.equal(
        build.serviceAccount,
        "projects/blossm-network-development/serviceAccounts/blossm-build@blossm-network-development.iam.gserviceaccount.com",
      );
      assert.deepEqual(build.options, { logging: "CLOUD_LOGGING_ONLY" });
      assert(
        build.steps.some((step) =>
          step.args?.includes(
            "--update-secrets=PG_PASSWORD=blossm-postgres-password:1",
          ),
        ),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("creates every procedure's queues in its own region", () => {
    for (const procedure of ["command", "job", "projection", "view-store"]) {
      const directory = mkdtempSync(path.join(tmpdir(), "blossm-pg-queue-"));
      try {
        writeBuild({
          workingDir: directory,
          procedure,
          strict: true,
          actions: [],
          events: [],
          name: "read",
          domain: "session",
          service: "core",
          region: "europe-west1",
          project: "p",
          operationName: "operation",
          operationHash: "hash",
        });
        const { steps } = yaml.parse(
          readFileSync(path.join(directory, "build.yaml"), "utf8"),
        );
        const queues = steps.filter(
          (step) => step.args.includes("tasks") && step.args.includes("queues"),
        );
        assert(queues.length >= 2, procedure);
        for (const step of queues) {
          const locations = flag(step, "--location");
          assert(locations.length, procedure);
          for (const location of locations)
            assert.equal(location, "--location=europe-west1", procedure);
        }
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
  });
});

describe("PostgreSQL event-store local fixture", () => {
  let directory;
  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "blossm-pg-compose-"));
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
      config: { procedure: "event-store", testing: { dependencies: [] } },
      procedure: "event-store",
      service: "core",
      domain: "session",
      workingDir: directory,
      containerRegistery: "registry",
      network: "test.network",
      mainContainerName: "main",
      project: "blossm-network-development",
      eventStore: "postgres",
      ...overrides,
    });
    const file = readFileSync(
      path.join(directory, "docker-compose.yaml"),
      "utf8",
    );
    return { file, ...yaml.parse(file) };
  };

  it("runs the store against a disposable PostgreSQL 17 service", async () => {
    const { file, services } = await generate();
    assert.deepEqual(Object.keys(services).sort(), ["main", "postgres"]);
    assert.match(
      services.postgres.image,
      /^postgres:17\.\d+@sha256:[0-9a-f]{64}$/,
    );
    const fixture = services.postgres.environment;
    const main = services.main.environment;
    assert.equal(main.NODE_ENV, "local");
    assert.equal(main.PG_HOST, services.postgres.container_name);
    assert.equal(main.PG_DATABASE, fixture.POSTGRES_DB);
    assert.equal(main.PG_USER, fixture.POSTGRES_USER);
    assert.equal(main.PG_PASSWORD, fixture.POSTGRES_PASSWORD);
    assert.equal(main.PG_MAX, "2");
    assert.equal(main.PG_NAMESPACE, "core_session");
    assert.deepEqual(services.main.depends_on, {
      postgres: { condition: "service_healthy" },
    });
    assert(services.postgres.healthcheck.test.includes("pg_isready"));
    // No Mongo fixture, and nothing from the deployment profile.
    assert(!Object.keys(main).some((key) => key.startsWith("MONGODB_")));
    for (const value of [
      "blossm_runtime",
      "blossm-network-development:us-east1:blossm-pg",
      "blossm-postgres-password",
    ])
      assert(!file.includes(value), value);
    assert(!file.includes("cloudsql"));
    assert.equal(fixture.POSTGRES_PASSWORD, "local-fixture-only");
  });

  it("gives dependent stores their own namespaces and keeps Mongo for views", async () => {
    const { services } = await generate({
      procedure: "command",
      name: "start",
      config: {
        procedure: "command",
        testing: {
          dependencies: [
            { procedure: "event-store", service: "core", domain: "session" },
            { procedure: "event-store", service: "core", domain: "role" },
            { procedure: "view-store", context: "team", name: "summary" },
          ],
        },
      },
    });
    const stores = Object.values(services).filter(
      (service) => service.environment?.PROCEDURE == "event-store",
    );
    assert.deepEqual(
      stores.map((service) => service.environment.PG_NAMESPACE).sort(),
      ["core_role", "core_session"],
    );
    for (const service of stores) {
      assert.equal(service.environment.PG_HOST, "postgres");
      assert.equal(service.environment.MONGODB_DATABASE, undefined);
      assert.deepEqual(service.depends_on, {
        postgres: { condition: "service_healthy" },
      });
    }
    assert.deepEqual(JSON.parse(services.db.environment.MONGODB_DATABASES), [
      "team_summary",
    ]);
    assert.ok(services.postgres);
    assert.equal(services.main.environment.PG_HOST, undefined);
    assert(Array.isArray(services.main.depends_on));
  });

  it("adds no PostgreSQL service without an event store", async () => {
    const { services } = await generate({
      procedure: "view-store",
      name: "summary",
      config: { procedure: "view-store", testing: { dependencies: [] } },
    });
    assert.deepEqual(Object.keys(services).sort(), ["db", "main"]);
  });

  it("keeps the Mongo fixture when Mongo is selected", async () => {
    const { services } = await generate({ eventStore: "mongodb" });
    assert.deepEqual(Object.keys(services).sort(), ["db", "main"]);
    assert.equal(services.main.environment.MONGODB_DATABASE, "core_session");
    assert.deepEqual(services.main.depends_on, ["db"]);
  });
});
