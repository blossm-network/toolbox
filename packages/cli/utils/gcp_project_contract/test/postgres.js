import assert from "node:assert/strict";

import {
  baseline,
  capabilities,
  changes,
  fixed,
  grants,
  grantsSqlClientOnly,
  heldToSqlClient,
  passwordState,
  postgres,
  slices,
  standing,
} from "../index.js";

const P = "example-project";
const R = "us-east1";
const B = `serviceAccount:blossm-build@${P}.iam.gserviceaccount.com`;
const choices = {
  cpu: 2,
  memory: "7680MiB",
  availability: "zonal",
  storageSize: 20,
  backupStartTime: "07:30",
};
const facts = {
  ...fixed({ project: P, region: R }),
  account: "operator@example.test",
  choices,
};
const E = "blossm-postgres-password";
const V = "blossm-views-postgres-password";
const STORES = [
  ["eventStore", "blossm", "blossm_runtime", E],
  ["viewStore", "blossm_views", "blossm_views_runtime", V],
];
const CONDITION =
  "--condition=^:^title=grant-cloudsql-client-only:expression=api.getAttribute('iam.googleapis.com/modifiedGrantsByRole', []).hasOnly(['roles/cloudsql.client'])";

// An instance as setup makes it, as its describe says it.
const runnable = () => ({
  connectionName: `${P}:${R}:blossm-pg`,
  region: R,
  databaseVersion: "POSTGRES_17",
  state: "RUNNABLE",
  settings: {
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
});

describe("What a project that keeps a store in PostgreSQL holds", () => {
  it("reads the instance, each store's database, secret, versions and policy, and the project's own policy", () => {
    assert.deepEqual(
      Object.entries(postgres.rows).map(([id, row]) => [
        id,
        row.capability,
        row.what(facts),
        row.read?.(facts).join(" "),
        ...(row.beside ? [row.beside(facts).join(" ")] : []),
      ]),
      [
        [
          "sqlInstance",
          "sqlInstance",
          "Cloud SQL instance blossm-pg",
          "sql instances describe blossm-pg",
        ],
        ...STORES.flatMap(([store, database, user, secret]) => [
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
            `secrets describe ${secret}`,
            `secrets versions list ${secret}`,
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
        [
          "operatorDatabaseRoles",
          "operatorRoles",
          "operator reads the database and its secrets",
          `projects get-iam-policy ${P}`,
        ],
      ],
    );
    const others = { ...baseline.rows, ...standing.rows };
    for (const [id, row] of Object.entries(postgres.rows)) {
      assert.equal(row.id, id);
      assert.equal(capabilities[row.capability], "bootstrap", id);
      assert(!Object.hasOwn(others, id), id);
    }
    // No read is of what a secret holds, or of a login.
    for (const row of Object.values(postgres.rows))
      for (const read of [row.read, row.beside])
        assert.doesNotMatch(
          read?.(facts).join(" ") ?? "",
          /access|users|versions describe/,
        );
    // What is not read until its API is on, and what waits on another.
    assert.deepEqual(
      Object.values(postgres.rows)
        .filter(({ needs, of }) => needs || of)
        .map(({ id, needs, of }) => [id, needs ?? of]),
      [
        ["sqlInstance", "sqladmin.googleapis.com"],
        ...STORES.flatMap(([store]) => [
          [`${store}Database`, "sqlInstance"],
          [`${store}Secret`, "secretmanager.googleapis.com"],
          [`${store}Password`, `${store}Secret`],
          [`${store}SecretAdmin`, `${store}Secret`],
        ]),
      ],
    );
  });

  it("does these things and no others, each as this command, in this order", () => {
    const M = "<member>";
    assert.deepEqual(
      Object.entries(postgres.actions).map(([id, action]) => [
        id,
        action.kind,
        action.row,
        action.argv?.(facts, M).join(" "),
      ]),
      [
        [
          "sqlInstance",
          "gcloud",
          "sqlInstance",
          `sql instances create blossm-pg --database-version=POSTGRES_17 --edition=enterprise --cpu=2 --memory=7680MiB --region=${R} --availability-type=zonal --assign-ip --connector-enforcement=REQUIRED --ssl-mode=ENCRYPTED_ONLY --storage-type=SSD --storage-size=20 --storage-auto-increase --backup --backup-start-time=07:30 --enable-point-in-time-recovery --deletion-protection --async`,
        ],
        ["sqlInstanceRunning", "wait", "sqlInstance", undefined],
        ...STORES.map(([store, database]) => [
          `${store}Database`,
          "gcloud",
          `${store}Database`,
          `sql databases create ${database} --instance=blossm-pg`,
        ]),
        ...STORES.map(([store, , , secret]) => [
          `${store}Secret`,
          "gcloud",
          `${store}Secret`,
          `secrets create ${secret} --replication-policy=user-managed --locations=${R} --labels=blossm-password-state=empty`,
        ]),
        ...STORES.map(([store, , , secret]) => [
          `${store}SecretAdmin:roles/secretmanager.admin`,
          "gcloud",
          `${store}SecretAdmin`,
          `secrets add-iam-policy-binding ${secret} --member=${M} --role=roles/secretmanager.admin --condition=None`,
        ]),
        [
          "buildGrantsSqlClient",
          "gcloud",
          "buildGrantsSqlClient",
          `projects add-iam-policy-binding ${P} --member=${M} --role=roles/resourcemanager.projectIamAdmin ${CONDITION}`,
        ],
        ...["roles/cloudsql.viewer", "roles/secretmanager.viewer"].map(
          (role) => [
            `operatorDatabaseRoles:${role}`,
            "gcloud",
            "operatorDatabaseRoles",
            `projects add-iam-policy-binding ${P} --member=${M} --role=${role} --condition=None`,
          ],
        ),
        ...STORES.flatMap(([store, , user, secret]) => [
          [
            `${store}Password:writing`,
            "gcloud",
            `${store}Password`,
            `secrets update ${secret} --update-labels=blossm-password-state=writing-v1`,
          ],
          [
            `${store}Password:version`,
            "password-version",
            `${store}Password`,
            `secrets versions add ${secret} --data-file=-`,
          ],
          [
            `${store}Password:login`,
            "sql-password",
            `${store}Password`,
            `sql users set-password ${user} --instance=blossm-pg --prompt-for-password`,
          ],
          [
            `${store}Password:paired`,
            "gcloud",
            `${store}Password`,
            `secrets update ${secret} --update-labels=blossm-password-state=paired-v1`,
          ],
        ]),
      ],
    );
    // Who each role is given to, and the one step that follows others.
    assert.deepEqual(
      Object.entries(postgres.actions)
        .filter(([, { who, after }]) => who || after)
        .map(([id, { who, after }]) => [id, who ?? after]),
      [
        ["eventStoreSecretAdmin:roles/secretmanager.admin", "build"],
        ["viewStoreSecretAdmin:roles/secretmanager.admin", "build"],
        ["buildGrantsSqlClient", "build"],
        ["operatorDatabaseRoles:roles/cloudsql.viewer", "operator"],
        ["operatorDatabaseRoles:roles/secretmanager.viewer", "operator"],
        ["eventStorePassword:paired", "sql-set"],
        ["viewStorePassword:paired", "sql-set"],
      ],
    );
    // Nothing is patched, deleted or removed, no login is made, no secret
    // is read and no version disabled, and the one condition is the one.
    for (const { argv } of Object.values(postgres.actions)) {
      const line = argv?.(facts, M).join(" ") ?? "";
      assert.doesNotMatch(
        line,
        / (patch|delete|remove-iam-policy-binding|set-iam-policy|access|disable|destroy|enable) |users create|--password|--quiet/,
      );
      assert.equal(
        / --condition=/.test(line),
        line.includes("add-iam-policy-binding"),
      );
      if (line.includes("--condition=") && !line.endsWith("--condition=None"))
        assert(line.endsWith(CONDITION));
    }
    // The condition's parts hold no colon, which sets them apart.
    assert.doesNotMatch(grantsSqlClientOnly.title, /:/);
    assert.doesNotMatch(grantsSqlClientOnly.expression, /:/);
    assert.match(grantsSqlClientOnly.expression, /,/);
  });

  it("has every change say what kind it is, and puts the slices in the order setup sees to them", () => {
    assert.deepEqual(Object.keys(slices), ["baseline", "standing", "postgres"]);
    assert.deepEqual(Object.values(slices), [baseline, standing, postgres]);
    assert.deepEqual(Object.keys(changes), [
      ...Object.keys(baseline.actions),
      ...Object.keys(standing.actions),
      ...Object.keys(postgres.actions),
    ]);
    const kinds = [
      "gcloud",
      "write-number",
      "wait",
      "password-version",
      "sql-password",
    ];
    for (const [id, { kind, argv, row }] of Object.entries(changes)) {
      assert(kinds.includes(kind), id);
      assert.equal(
        typeof argv,
        ["write-number", "wait"].includes(kind) ? "undefined" : "function",
        id,
      );
      assert(
        Object.values(slices).some(({ rows }) => Object.hasOwn(rows, row)),
        id,
      );
    }
    assert.deepEqual(
      Object.entries(changes)
        .filter(([, { kind }]) => kind != "gcloud")
        .map(([id]) => id),
      [
        "number",
        "sqlInstanceRunning",
        "eventStorePassword:version",
        "eventStorePassword:login",
        "viewStorePassword:version",
        "viewStorePassword:login",
      ],
    );
  });

  it("asks of whoever makes any of it four roles, only while something is to be made or given", () => {
    assert.deepEqual(postgres.roles, [
      "roles/browser",
      "roles/cloudsql.admin",
      "roles/secretmanager.admin",
      "roles/resourcemanager.projectIamAdmin",
    ]);
    const { authority } = postgres;
    assert.equal(authority.what(), "slice 5 setup authority");
    assert.equal(
      authority.read(facts).join(" "),
      `projects get-iam-policy ${P}`,
    );
    const member = `user:${facts.account}`;
    const holding = (roles) => ({
      bindings: roles.map((role) => ({ role, members: [member] })),
    });
    assert.equal(
      authority.decide(holding(postgres.roles), { ...facts, changing: true }),
      undefined,
    );
    for (const role of postgres.roles)
      assert.deepEqual(
        authority.decide(
          holding(postgres.roles.filter((held) => held != role)),
          { ...facts, changing: true },
        ),
        ["MISSING", `lacks ${role}`],
      );
    assert.deepEqual(authority.decide({}, { ...facts, changing: false }), [
      "READY",
      "not needed: there is nothing to change",
    ]);
    // Held under a condition is not held.
    assert.deepEqual(
      authority.decide(
        {
          bindings: postgres.roles.map((role) => ({
            role,
            members: [member],
            condition: { title: "some" },
          })),
        },
        { ...facts, changing: true },
      ),
      ["MISSING", `lacks ${postgres.roles.join(", ")}`],
    );
  });

  it("takes an instance only as setup makes it: a setting that differs conflicts, and one that is not said proves nothing", () => {
    const { decide, absent, needs } = postgres.rows.sqlInstance;
    assert.deepEqual(absent, ["sqlInstance", "sqlInstanceRunning"]);
    assert.equal(needs, "sqladmin.googleapis.com");
    assert.equal(decide(runnable(), facts), undefined);
    // Memory chosen in GiB is the same machine, and a bigger disk is no
    // smaller than was chosen.
    const bigger = runnable();
    bigger.settings.tier = "db-custom-4-16384";
    bigger.settings.dataDiskSizeGb = "21";
    assert.equal(
      decide(bigger, {
        ...facts,
        choices: { ...choices, cpu: 4, memory: "16GiB" },
      }),
      undefined,
    );
    const paths = {
      connectionName: [
        "connection",
        "a:b:c",
        "not the connection config.yaml names",
      ],
      region: ["region", "us-west1", `not in ${R}`],
      databaseVersion: ["version", "POSTGRES_18", "not PostgreSQL 17"],
      "settings.edition": [
        "edition",
        "ENTERPRISE_PLUS",
        "not the Enterprise edition",
      ],
      "settings.tier": [
        "machine",
        "db-custom-2-7681",
        "not the machine config.yaml chooses",
      ],
      "settings.availabilityType": [
        "availability",
        "zonal",
        "not the availability config.yaml chooses",
      ],
      "settings.dataDiskType": [
        "disk type",
        "HYPERDISK_BALANCED",
        "not on SSD",
      ],
      "settings.dataDiskSizeGb": [
        "disk size",
        "19",
        "smaller than the storage config.yaml chooses",
      ],
      "settings.storageAutoResize": [
        "automatic storage increase",
        false,
        "its storage does not increase by itself",
      ],
      "settings.backupConfiguration.enabled": [
        "backups",
        false,
        "backups are off",
      ],
      "settings.backupConfiguration.startTime": [
        "backup time",
        "7:30",
        "not backed up at the time config.yaml chooses",
      ],
      "settings.backupConfiguration.pointInTimeRecoveryEnabled": [
        "point-in-time recovery",
        false,
        "point-in-time recovery is off",
      ],
      "settings.deletionProtectionEnabled": [
        "deletion protection",
        false,
        "deletion protection is off",
      ],
      "settings.connectorEnforcement": [
        "connector enforcement",
        "NOT_REQUIRED",
        "connections outside a connector are allowed",
      ],
      "settings.ipConfiguration.sslMode": [
        "encryption mode",
        "TRUSTED_CLIENT_CERTIFICATE_REQUIRED",
        "unencrypted connections are allowed",
      ],
      "settings.ipConfiguration.ipv4Enabled": [
        "public address",
        false,
        "has no public IPv4 address",
      ],
    };
    const set = (found, path, value) => {
      const keys = path.split(".");
      const within = keys.slice(0, -1).reduce((at, key) => at[key], found);
      if (value === undefined) delete within[keys.at(-1)];
      else within[keys.at(-1)] = value;
      return found;
    };
    for (const [path, [name, other, said]] of Object.entries(paths)) {
      assert.deepEqual(
        decide(set(runnable(), path, other), facts),
        ["DRIFT", said],
        path,
      );
      for (const nothing of [undefined, null])
        assert.deepEqual(
          decide(set(runnable(), path, nothing), facts),
          ["UNKNOWN", `the answer does not say its ${name}`],
          path,
        );
      // Truthy is not true: a setting is what it is to be, or it is not.
      if (other === false)
        assert.deepEqual(decide(set(runnable(), path, "true"), facts), [
          "DRIFT",
          said,
        ]);
      // While it is on its way a setting that differs conflicts, and one
      // not yet said is not asked for.
      const pending = set(runnable(), path, other);
      pending.state = "PENDING_CREATE";
      assert.deepEqual(decide(pending, facts), ["DRIFT", said], path);
      const quiet = set(runnable(), path, undefined);
      quiet.state = "PENDING_CREATE";
      assert.deepEqual(decide(quiet, facts), [
        "MISSING",
        "not RUNNABLE yet: it is PENDING_CREATE",
        ["sqlInstanceRunning"],
      ]);
    }
    // A disk size that is no number says nothing.
    assert.deepEqual(
      decide(set(runnable(), "settings.dataDiskSizeGb", "big"), facts),
      ["UNKNOWN", "the answer does not say its disk size"],
    );
    // Networks: none listed, or no list, is none.
    const ip = "settings.ipConfiguration.authorizedNetworks";
    assert.equal(decide(set(runnable(), ip, undefined), facts), undefined);
    for (const some of [[{ value: "10.0.0.0/8" }], "all", {}])
      assert.deepEqual(decide(set(runnable(), ip, some), facts), [
        "DRIFT",
        "networks are authorized to reach it",
      ]);
    // Several at once are all said.
    const several = runnable();
    several.settings.deletionProtectionEnabled = false;
    several.settings.edition = "ENTERPRISE_PLUS";
    assert.deepEqual(decide(several, facts), [
      "DRIFT",
      "not the Enterprise edition, deletion protection is off",
    ]);
    // Its state.
    for (const state of ["PENDING_CREATE", "MAINTENANCE"])
      assert.deepEqual(decide({ ...runnable(), state }, facts), [
        "MISSING",
        `not RUNNABLE yet: it is ${state}`,
        ["sqlInstanceRunning"],
      ]);
    for (const state of ["FAILED", "SUSPENDED", "PENDING_DELETE"])
      assert.deepEqual(decide({ ...runnable(), state }, facts), [
        "DRIFT",
        `it is ${state}`,
      ]);
    for (const state of [
      undefined,
      null,
      "REPAIRING",
      "SQL_INSTANCE_STATE_UNSPECIFIED",
      "runnable",
    ])
      assert.deepEqual(decide({ ...runnable(), state }, facts), [
        "UNKNOWN",
        "the answer does not say it is RUNNABLE",
      ]);
    // An answer that says nothing at all proves nothing.
    assert.equal(decide({}, facts)[0], "UNKNOWN");
    assert.equal(decide({ state: "RUNNABLE" }, facts)[0], "UNKNOWN");
  });

  it("leaves what config.yaml does not choose of an instance to a person, and compares the rest", () => {
    const { decide } = postgres.rows.sqlInstance;
    for (const none of [undefined, {}, { cpu: null }])
      assert.deepEqual(decide(runnable(), { ...facts, choices: none }), [
        "EXTERNAL",
        "config.yaml chooses no cpu, memory, availability, storageSize, backupStartTime: confirm its size, or choose them for it to be compared",
      ]);
    assert.deepEqual(
      decide(runnable(), { ...facts, choices: { ...choices, memory: null } }),
      [
        "EXTERNAL",
        "config.yaml chooses no memory: confirm its size, or choose them for it to be compared",
      ],
    );
    const other = runnable();
    other.settings.tier = "db-f1-micro";
    other.settings.availabilityType = "REGIONAL";
    assert.equal(
      decide(other, { ...facts, choices: undefined })[0],
      "EXTERNAL",
    );
    assert.deepEqual(
      decide(other, { ...facts, choices: { ...choices, memory: null } }),
      ["DRIFT", "not the availability config.yaml chooses"],
    );
    other.settings.deletionProtectionEnabled = false;
    assert.deepEqual(decide(other, { ...facts, choices: undefined }), [
      "DRIFT",
      "deletion protection is off",
    ]);
  });

  it("makes a database that is not there, and asks nothing more of one that is", () => {
    for (const [store] of STORES) {
      const row = postgres.rows[`${store}Database`];
      assert.deepEqual(row.decide({ name: "any" }), []);
      assert.deepEqual(row.decide(undefined), [
        "MISSING",
        "not there",
        [`${store}Database`],
      ]);
      assert.equal(row.absent, `${store}Database`);
    }
  });

  it("leaves a login to a person: EXTERNAL until confirmed, and READY then only once the instance and the database are", () => {
    const { decide } = postgres.rows.viewStoreLogin;
    const seen = (statuses) => ({ status: (id) => statuses[id] });
    const ready = { sqlInstance: "READY", viewStoreDatabase: "READY" };
    for (const confirmed of [undefined, false])
      assert.deepEqual(
        decide(undefined, { ...facts, confirmed }, seen(ready)),
        [
          "EXTERNAL",
          "made and confirmed in SQL by a person: run the verification query `blossm project setup` prints for blossm_views, and every value must be true",
        ],
      );
    const told = (statuses) =>
      decide(undefined, { ...facts, confirmed: true }, seen(statuses));
    assert.deepEqual(told(ready), [
      "READY",
      "confirmed by whoever runs this, for this run alone",
    ]);
    // The other store's database is nothing to it.
    assert.equal(told({ ...ready, eventStoreDatabase: "MISSING" })[0], "READY");
    const early = [
      "MISSING",
      "confirmed before the instance and its database were READY: run setup without --confirm-sql-roles first",
    ];
    for (const not of ["MISSING", "DRIFT", "EXTERNAL", undefined])
      for (const id of Object.keys(ready))
        assert.deepEqual(told({ ...ready, [id]: not }), early, `${id} ${not}`);
    for (const id of Object.keys(ready))
      assert.deepEqual(told({ ...ready, [id]: "UNKNOWN" }), [
        "UNKNOWN",
        "the instance or its database could not be read",
      ]);
    // One unread and the other not there is still nothing proved.
    assert.equal(
      told({ sqlInstance: "UNKNOWN", viewStoreDatabase: "MISSING" })[0],
      "UNKNOWN",
    );
  });

  it("takes a secret kept in the instance's region alone", () => {
    const { decide, absent, needs } = postgres.rows.eventStoreSecret;
    assert.equal(absent, "eventStoreSecret");
    assert.equal(needs, "secretmanager.googleapis.com");
    const kept = (...locations) => ({
      replication: {
        userManaged: { replicas: locations.map((location) => ({ location })) },
      },
    });
    assert.equal(decide(kept(R), facts), undefined);
    for (const elsewhere of [
      kept(),
      kept("us-west1"),
      kept(R, "us-west1"),
      kept(R, R),
      { replication: { automatic: {} } },
      { replication: { userManaged: {} } },
    ])
      assert.deepEqual(decide(elsewhere, facts), [
        "DRIFT",
        `not kept in ${R} alone`,
      ]);
    assert.deepEqual(decide({}, facts), [
      "UNKNOWN",
      "the answer does not say where it is kept",
    ]);
    // In the instance's region, whatever the project's own.
    assert.equal(
      decide(kept("us-west1"), {
        ...facts,
        sql: { ...facts.sql, region: "us-west1" },
      }),
      undefined,
    );
  });

  it("gives a password only to a secret that is empty or was marked and never written, only once confirmed, and never twice", () => {
    assert.deepEqual(passwordState, {
      key: "blossm-password-state",
      empty: "empty",
      writing: "writing-v1",
      paired: "paired-v1",
    });
    const store = "eventStore";
    const { decide } = postgres.rows.eventStorePassword;
    const steps = ["writing", "version", "login", "paired"].map(
      (step) => `eventStorePassword:${step}`,
    );
    const version = (number, state = "ENABLED") => ({
      name: `projects/1/secrets/${E}/versions/${number}`,
      state,
    });
    const one = [version(1)];
    const told = (label, versions, more = {}) =>
      decide(
        {
          labels:
            label === undefined ? undefined : { [passwordState.key]: label },
        },
        { ...facts, ...more },
        { beside: versions },
      );
    const unsure = [
      "UNKNOWN",
      "a command that gives the password gave no sure answer: nothing shows whether the login has it, and it is not tried again",
    ];
    const stopped = [
      "UNKNOWN",
      "a run stopped while it gave the password: nothing shows whether the login has it, and it is not tried again",
    ];
    const lost = [
      "UNKNOWN",
      "what was read does not show what this run did to it",
    ];
    const labelled = [
      "DRIFT",
      "its blossm-password-state label is not one setup gives",
    ];
    const alone = ["DRIFT", "it does not hold version 1 alone, enabled"];

    // Paired, and nothing is done whoever asks.
    for (const confirmed of [undefined, false, true]) {
      assert.deepEqual(told("paired-v1", one, { confirmed }), []);
      // Never a new password while a version is held.
      assert.deepEqual(told("writing-v1", one, { confirmed }), stopped);
      assert.deepEqual(told("empty", one, { confirmed }), [
        "DRIFT",
        "holds a version it is not marked as holding",
      ]);
      assert.deepEqual(told("paired-v1", [], { confirmed }), [
        "DRIFT",
        "marked as paired without version 1",
      ]);
      for (const label of [undefined, "", "paired", "paired-v2", "EMPTY", 1])
        for (const versions of [[], one])
          assert.deepEqual(told(label, versions, { confirmed }), labelled);
      for (const label of ["empty", "writing-v1", "paired-v1"])
        for (const versions of [
          [version(2)],
          [version(1, "DISABLED")],
          [version(1, "DESTROYED")],
          [version(2), version(1)],
          [version(1), version(1)],
          [version(2), version(1, "DESTROYED")],
          [version("01")],
        ])
          assert.deepEqual(told(label, versions, { confirmed }), alone);
      // A list that does not say what it lists proves nothing.
      for (const versions of [
        undefined,
        {},
        [{}],
        [{ state: "ENABLED" }],
        [{ name: "a/1" }],
        [null],
      ])
        assert.deepEqual(told("paired-v1", versions, { confirmed }), [
          "UNKNOWN",
          "the answer does not say what its versions are",
        ]);
    }
    // Empty, or marked and never written: a person's until confirmed.
    for (const [label, from] of [
      ["empty", 0],
      ["writing-v1", 1],
    ]) {
      assert.deepEqual(told(label, []), ["MISSING", "holds no password yet"]);
      assert.deepEqual(told(label, [], { confirmed: false }), [
        "EXTERNAL",
        "empty until its login is made and confirmed in SQL",
      ]);
      assert.deepEqual(told(label, [], { confirmed: true }), [
        "MISSING",
        "holds no password yet",
        steps.slice(from),
      ]);
    }
    // A secret that is still to be made is empty.
    assert.deepEqual(decide(undefined, { ...facts, confirmed: true }, {}), [
      "MISSING",
      "holds no password yet",
      steps,
    ]);
    assert.deepEqual(decide(undefined, { ...facts, confirmed: false }, {}), [
      "EXTERNAL",
      "empty until its login is made and confirmed in SQL",
    ]);
    // What this one run has done, which only it knows.
    const during = (stage) => ({ confirmed: true, flow: { [store]: stage } });
    assert.deepEqual(told("writing-v1", one, during("version-added")), [
      "MISSING",
      "being paired with its login",
      steps.slice(2),
    ]);
    assert.deepEqual(told("writing-v1", one, during("sql-set")), [
      "MISSING",
      "being paired with its login",
      steps.slice(3),
    ]);
    assert.deepEqual(told("paired-v1", one, during("sql-set")), []);
    for (const [label, versions, stage] of [
      ["writing-v1", [], "version-added"],
      ["writing-v1", [], "sql-set"],
      ["empty", [], "version-added"],
      ["paired-v1", one, "version-added"],
    ])
      assert.deepEqual(told(label, versions, during(stage)), lost);
    // Another's meddling is still a conflict.
    assert.deepEqual(
      told("writing-v1", [version(2), version(1)], during("sql-set")),
      alone,
    );
    // Once a command a password was handed to failed, nothing is known.
    for (const [label, versions] of [
      ["writing-v1", []],
      ["writing-v1", one],
      ["paired-v1", one],
      ["empty", []],
    ])
      assert.deepEqual(told(label, versions, during("unsure")), unsure);
    // The other store's run is nothing to this one.
    assert.deepEqual(
      told("writing-v1", one, {
        confirmed: true,
        flow: { viewStore: "sql-set" },
      }),
      stopped,
    );
    // The only version there is, is 1.
    for (const pinned of ["2", 2, "01"])
      assert.deepEqual(
        decide(
          {},
          {
            ...facts,
            stores: {
              eventStore: { ...facts.stores.eventStore, version: pinned },
            },
          },
          {},
        ),
        [
          "DRIFT",
          "config.yaml pins a version that is not 1, the only one project setup makes",
        ],
      );
  });

  it("holds the build identity's leave to grant to its one condition, by title and expression both", () => {
    const { role } = grants.build.projectIam;
    assert.equal(role, "roles/resourcemanager.projectIamAdmin");
    const right = { role, members: [B], condition: { ...grantsSqlClientOnly } };
    assert(heldToSqlClient(right));
    for (const condition of [
      undefined,
      {},
      { title: grantsSqlClientOnly.title },
      { expression: grantsSqlClientOnly.expression },
      { ...grantsSqlClientOnly, title: "another" },
      { ...grantsSqlClientOnly, expression: "true" },
    ])
      assert(!heldToSqlClient({ ...right, condition }));
    // A description is nothing to it.
    assert(
      heldToSqlClient({
        ...right,
        condition: { ...grantsSqlClientOnly, description: "any" },
      }),
    );
    const { decide } = postgres.rows.buildGrantsSqlClient;
    assert.equal(decide({ bindings: [right] }, facts), undefined);
    for (const none of [
      {},
      { bindings: [] },
      { bindings: [{ ...right, members: ["user:another@example.test"] }] },
      { bindings: [{ ...right, role: "roles/owner" }] },
    ])
      assert.deepEqual(decide(none, facts), [
        "MISSING",
        `lacks ${role}`,
        ["buildGrantsSqlClient"],
      ]);
    const drift = [
      "DRIFT",
      `holds ${role} without the grant-cloudsql-client-only condition`,
    ];
    const { condition, ...outright } = right;
    for (const wrong of [
      outright,
      { ...right, condition: { ...condition, title: "another" } },
      { ...right, condition: { ...condition, expression: "true" } },
    ]) {
      assert.deepEqual(decide({ bindings: [wrong] }, facts), drift);
      assert.deepEqual(decide({ bindings: [right, wrong] }, facts), drift);
      assert.deepEqual(decide({ bindings: [wrong, right] }, facts), drift);
    }
  });

  it("has the build identity administer each secret and nothing else there, and the operator read and no more", () => {
    assert.deepEqual(grants.operator.database, [
      "roles/cloudsql.viewer",
      "roles/secretmanager.viewer",
    ]);
    assert.deepEqual(grants.build.passwordSecret, [
      "roles/secretmanager.admin",
    ]);
    const admin = { role: "roles/secretmanager.admin", members: [B] };
    for (const [store] of STORES) {
      const { decide } = postgres.rows[`${store}SecretAdmin`];
      const give = [`${store}SecretAdmin:roles/secretmanager.admin`];
      assert.equal(decide({ bindings: [admin] }, facts), undefined);
      for (const none of [
        undefined,
        {},
        { bindings: [{ ...admin, condition: { title: "some" } }] },
      ])
        assert.deepEqual(decide(none, facts), [
          "MISSING",
          "lacks roles/secretmanager.admin",
          give,
        ]);
      assert.deepEqual(
        decide(
          {
            bindings: [
              admin,
              { role: "roles/secretmanager.secretAccessor", members: [B] },
            ],
          },
          facts,
        ),
        [
          "DRIFT",
          "the build identity holds roles/secretmanager.secretAccessor",
        ],
      );
      for (const everyone of ["allUsers", "allAuthenticatedUsers"])
        assert.deepEqual(
          decide(
            {
              bindings: [admin, { role: "roles/viewer", members: [everyone] }],
            },
            facts,
          ),
          ["DRIFT", "its policy is open to the public"],
        );
    }
    const { decide } = postgres.rows.operatorDatabaseRoles;
    const member = `user:${facts.account}`;
    const held = (...roles) => ({
      bindings: roles.map((role) => ({ role, members: [member] })),
    });
    assert.equal(decide(held(...grants.operator.database), facts), undefined);
    assert.deepEqual(decide(held("roles/cloudsql.viewer"), facts), [
      "MISSING",
      "lacks roles/secretmanager.viewer",
      ["operatorDatabaseRoles:roles/secretmanager.viewer"],
    ]);
    assert.deepEqual(decide({}, facts), [
      "MISSING",
      "lacks roles/cloudsql.viewer, roles/secretmanager.viewer",
      grants.operator.database.map((role) => `operatorDatabaseRoles:${role}`),
    ]);
    assert.deepEqual(
      decide(held(...grants.operator.database, "roles/owner"), facts),
      ["DRIFT", "holds roles/owner"],
    );
  });

  it("shows what an instance is billed as, and what is typed to accept it", () => {
    assert.equal(postgres.acceptance(facts), `CREATE blossm-pg IN ${P}`);
    assert.deepEqual(postgres.panel(facts), [
      "Cloud SQL begins billing as soon as this instance is created.",
      `Project: ${P}`,
      "Instance: blossm-pg",
      `Region: ${R}`,
      "Database: PostgreSQL 17, Enterprise edition",
      "Machine: 2 CPU, 7680MiB",
      "Availability: zonal (regional creates a standby)",
      "Storage: 20 GB SSD, automatic increase enabled",
      "Backups: daily at 07:30 UTC; point-in-time recovery enabled",
      "Connectivity: public IPv4 through an enforced Cloud SQL connector; encrypted only",
      "Deletion protection: enabled",
      `Apply will require: CREATE blossm-pg IN ${P}`,
    ]);
    // No price is said.
    assert.doesNotMatch(
      postgres.panel(facts).join("\n"),
      /[$€£]|USD|per (month|hour)/,
    );
  });

  it("words the SQL a person runs for each login, with no password in it, and the query that says it is as it is to be", () => {
    const event = postgres.handoff("eventStore", facts);
    assert.equal(event.database, "blossm");
    assert.equal(
      event.create,
      `BEGIN;
DO $blossm$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'blossm_runtime') THEN
    RAISE EXCEPTION 'blossm_runtime already exists; do not replace it';
  END IF;
  EXECUTE 'CREATE ROLE blossm_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL';
END
$blossm$;
REVOKE ALL ON DATABASE blossm FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE blossm TO blossm_runtime;
COMMIT;`,
    );
    assert.equal(
      event.verify,
      `SELECT
  r.oid IS NOT NULL AS role_exists,
  COALESCE(r.rolcanlogin, false) AS login,
  COALESCE(NOT r.rolsuper, false) AS nosuperuser,
  COALESCE(NOT r.rolcreatedb, false) AS nocreatedb,
  COALESCE(NOT r.rolcreaterole, false) AS nocreaterole,
  COALESCE(NOT r.rolreplication, false) AS noreplication,
  COALESCE(NOT r.rolbypassrls, false) AS nobypassrls,
  NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) AS member_of_no_role,
  COALESCE(has_database_privilege(r.rolname, 'blossm', 'CONNECT'), false) AS connects,
  COALESCE(has_database_privilege(r.rolname, 'blossm', 'CREATE'), false) AS creates,
  NOT has_database_privilege('public', 'blossm', 'CONNECT') AS public_connects_not,
  NOT has_database_privilege('public', 'blossm', 'CREATE') AS public_creates_not
FROM (SELECT 1) AS one LEFT JOIN pg_roles r ON r.rolname = 'blossm_runtime';`,
    );
    const view = postgres.handoff("viewStore", facts);
    assert.equal(view.database, "blossm_views");
    assert.equal(
      view.create,
      `BEGIN;
DO $blossm$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'blossm_views_runtime') THEN
    RAISE EXCEPTION 'blossm_views_runtime already exists; do not replace it';
  END IF;
  EXECUTE 'CREATE ROLE blossm_views_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL';
END
$blossm$;
REVOKE ALL ON DATABASE blossm_views FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE blossm_views TO blossm_views_runtime;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
COMMIT;`,
    );
    assert.equal(
      view.verify,
      event.verify
        .replaceAll("'blossm'", "'blossm_views'")
        .replace("blossm_runtime", "blossm_views_runtime")
        .replace(
          "public_creates_not\n",
          "public_creates_not,\n  EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS pg_trgm\n",
        ),
    );
    // The login is made with no password, and none is set or shown.
    for (const { create, verify } of [event, view]) {
      assert.match(create, /PASSWORD NULL/);
      assert.equal(create.match(/PASSWORD/g).length, 1);
      assert.doesNotMatch(
        `${create}${verify}`,
        /ALTER|DROP|SUPERUSER(?<!NOSUPERUSER)|cloudsqlsuperuser/,
      );
    }
  });
});
