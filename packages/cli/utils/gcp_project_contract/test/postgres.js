import assert from "node:assert/strict";

import { baseline, changes, postgres, slices, standing } from "../index.js";

const P = "example-project";
const R = "us-east1";
const facts = {
  project: P,
  region: R,
  build: `blossm-build@${P}.iam.gserviceaccount.com`,
  sql: { instance: "blossm-pg", connection: `${P}:${R}:blossm-pg`, region: R },
  stores: {
    eventStore: {
      database: "blossm",
      user: "blossm_runtime",
      secret: "blossm-postgres-password",
      version: "1",
    },
    viewStore: {
      database: "blossm_views",
      user: "blossm_views_runtime",
      secret: "blossm-views-postgres-password",
      version: "1",
    },
  },
};

describe("What a project that keeps a store in PostgreSQL holds", () => {
  it("reads the instance, and each store's database, secret, version and policy", () => {
    assert.deepEqual(
      Object.entries(postgres.rows).map(([id, row]) => [
        id,
        row.capability,
        row.what(facts),
        row.read?.(facts).join(" "),
      ]),
      [
        [
          "sqlInstance",
          "sqlInstance",
          "Cloud SQL instance blossm-pg",
          "sql instances describe blossm-pg",
        ],
        ...[
          [
            "eventStore",
            "blossm",
            "blossm_runtime",
            "blossm-postgres-password",
          ],
          [
            "viewStore",
            "blossm_views",
            "blossm_views_runtime",
            "blossm-views-postgres-password",
          ],
        ].flatMap(([store, database, user, secret]) => [
          [
            `${store}Database`,
            "sqlDatabases",
            `database ${database}`,
            `sql databases describe ${database} --instance=blossm-pg`,
          ],
          [`${store}Login`, "sqlRoles", `database login ${user}`, undefined],
          [
            `${store}Secret`,
            "passwordSecrets",
            `password secret ${secret}`,
            `secrets describe ${secret}`,
          ],
          [
            `${store}Password`,
            "passwordSecrets",
            `password secret ${secret}, version 1`,
            `secrets versions describe 1 --secret=${secret}`,
          ],
          [
            `${store}SecretAdmin`,
            "buildSecretAdmin",
            `build identity grants the password secret ${secret}`,
            `secrets get-iam-policy ${secret}`,
          ],
        ]),
        [
          "buildGrantsSqlClient",
          "buildGrantsSqlClient",
          "build identity grants the Cloud SQL client role",
          `projects get-iam-policy ${P}`,
        ],
      ],
    );
    for (const [id, row] of Object.entries(postgres.rows))
      assert.equal(row.id, id);
  });

  it("takes an instance for the one config.yaml names, PostgreSQL, behind a connector, encrypted and running", () => {
    const found = {
      connectionName: facts.sql.connection,
      region: R,
      databaseVersion: "POSTGRES_17",
      state: "RUNNABLE",
      settings: {
        connectorEnforcement: "REQUIRED",
        ipConfiguration: { sslMode: "ENCRYPTED_ONLY" },
      },
    };
    const { decide } = postgres.rows.sqlInstance;
    assert.equal(decide(found, facts), undefined);
    assert.deepEqual(decide({ ...found, state: "PENDING_CREATE" }, facts), [
      "MISSING",
      "not running",
    ]);
    assert.deepEqual(
      decide(
        { state: "RUNNABLE", connectionName: "a:b:c", region: "elsewhere" },
        facts,
      ),
      [
        "DRIFT",
        `not the connection config.yaml names, not in ${R}, not PostgreSQL, connections outside a connector are allowed, unencrypted connections are allowed`,
      ],
    );
  });

  it("leaves a login to a person, and takes a secret kept in the region alone, enabled, that the build identity administers", () => {
    const { eventStoreLogin, eventStoreSecret, eventStorePassword } =
      postgres.rows;
    assert.deepEqual(eventStoreLogin.decide(undefined, facts), [
      "EXTERNAL",
      "confirm in SQL that it is a plain login with CONNECT and CREATE on blossm",
    ]);
    const kept = (...locations) => ({
      replication: {
        userManaged: { replicas: locations.map((location) => ({ location })) },
      },
    });
    assert.equal(eventStoreSecret.decide(kept(R), facts), undefined);
    for (const elsewhere of [kept(), kept("us-west1"), kept(R, "us-west1"), {}])
      assert.deepEqual(eventStoreSecret.decide(elsewhere, facts), [
        "DRIFT",
        `not kept in ${R} alone`,
      ]);
    assert.deepEqual(eventStorePassword.decide({ state: "ENABLED" }), []);
    assert.deepEqual(eventStorePassword.decide({ state: "DISABLED" }), [
      "DRIFT",
      "not enabled",
    ]);
    const builder = `serviceAccount:${facts.build}`;
    const { decide } = postgres.rows.viewStoreSecretAdmin;
    assert.equal(
      decide(
        {
          bindings: [{ role: "roles/secretmanager.admin", members: [builder] }],
        },
        facts,
      ),
      undefined,
    );
    assert.deepEqual(decide({}, facts), [
      "MISSING",
      "lacks roles/secretmanager.admin",
    ]);
  });

  it("has every change say what kind it is, and puts the slices in the order setup sees to them", () => {
    assert.deepEqual(Object.keys(slices), ["baseline", "standing", "postgres"]);
    assert.deepEqual(Object.values(slices), [baseline, standing, postgres]);
    assert.deepEqual(Object.keys(changes), [
      ...Object.keys(baseline.actions),
      ...Object.keys(standing.actions),
      ...Object.keys(postgres.actions),
    ]);
    for (const [id, { kind, argv }] of Object.entries(changes)) {
      assert.equal(kind, id == "number" ? "write-number" : "gcloud", id);
      assert.equal(typeof argv, kind == "gcloud" ? "function" : "undefined");
    }
  });
});
