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
const N = "123456789012";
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
  projectNumber: N,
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
        action.argv?.(facts, M, "<etag>").join(" "),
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
            "claim",
            `${store}Password`,
            `secrets update ${secret} --update-labels=blossm-password-state=writing-v1 --etag=<etag>`,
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
    // The mark that a password is being given is made only on the secret
    // as it was just read: what it reads first is the secret, and no more.
    for (const [store, , , secret] of STORES)
      assert.equal(
        postgres.actions[`${store}Password:writing`].read(facts).join(" "),
        `secrets describe ${secret}`,
      );
    assert.deepEqual(
      Object.values(postgres.actions)
        .filter(({ read }) => read)
        .map(({ kind }) => kind),
      ["claim", "claim"],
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
      "claim",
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
        "eventStorePassword:writing",
        "eventStorePassword:version",
        "eventStorePassword:login",
        "viewStorePassword:writing",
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
            condition: { title: "some", expression: "true" },
          })),
        },
        { ...facts, changing: true },
      ),
      ["MISSING", `lacks ${postgres.roles.join(", ")}`],
    );
  });

  const set = (found, path, value) => {
    const keys = path.split(".");
    const within = keys.slice(0, -1).reduce((at, key) => at[key], found);
    if (value === undefined) delete within[keys.at(-1)];
    else within[keys.at(-1)] = value;
    return found;
  };
  // What an instance must be whoever made it, and what is only how setup
  // would make one: each as its field, what it is called, a value of the
  // right kind that differs, and what is then said.
  const HARD = {
    connectionName: [
      "connection",
      "a:b:c",
      "not the connection config.yaml names",
    ],
    region: ["region", "us-west1", `not in ${R}`],
    databaseVersion: ["version", "POSTGRES_16", "not PostgreSQL 17"],
    "settings.activationPolicy": [
      "activation policy",
      "NEVER",
      "it is stopped: its activation policy is not ALWAYS",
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
  const PROFILE = {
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
      "REGIONAL",
      "not the availability config.yaml chooses",
    ],
    "settings.dataDiskType": ["disk type", "HYPERDISK_BALANCED", "not on SSD"],
    "settings.dataDiskSizeGb": [
      "disk size",
      "19",
      "smaller than the storage config.yaml chooses",
    ],
    "settings.backupConfiguration.startTime": [
      "backup time",
      "08:30",
      "not backed up at the time config.yaml chooses",
    ],
  };
  const advisory = (said) => [
    "EXTERNAL",
    `not as project setup would make it: ${said}. Setup leaves it as it is: confirm it is as intended`,
  ];
  const making = { ...facts, making: true };

  it("holds any instance, whoever made it, to what keeps it safe: a setting that differs conflicts, and one that is not said or is malformed proves nothing", () => {
    const { decide, needs } = postgres.rows.sqlInstance;
    assert.equal(needs, "sqladmin.googleapis.com");
    for (const of_ of [facts, making, { ...facts, choices: undefined }]) {
      assert.equal(decide(runnable(), of_), undefined);
      for (const [path, [name, other, said]] of Object.entries(HARD)) {
        assert.deepEqual(
          decide(set(runnable(), path, other), of_),
          ["DRIFT", said],
          path,
        );
        // Not said, or said as something it cannot be: nothing is proved.
        for (const nothing of [
          undefined,
          null,
          1,
          ["x"],
          { a: 1 },
          typeof other == "boolean" ? "true" : true,
        ])
          assert.deepEqual(
            decide(set(runnable(), path, nothing), of_),
            ["UNKNOWN", `the answer does not say its ${name}`],
            `${path} ${JSON.stringify(nothing)}`,
          );
        // While it is on its way a setting that differs conflicts, and one
        // not yet said is not asked for.
        const pending = set(runnable(), path, other);
        pending.state = "PENDING_CREATE";
        assert.deepEqual(decide(pending, of_), ["DRIFT", said], path);
        const quiet = set(runnable(), path, undefined);
        quiet.state = "PENDING_CREATE";
        assert.deepEqual(decide(quiet, of_), [
          "MISSING",
          "not RUNNABLE yet: it is PENDING_CREATE",
          ["sqlInstanceRunning"],
        ]);
      }
      // Networks: none listed, or no list, is none.
      const ip = "settings.ipConfiguration.authorizedNetworks";
      for (const none of [undefined, null, []])
        assert.equal(decide(set(runnable(), ip, none), of_), undefined);
      assert.deepEqual(
        decide(set(runnable(), ip, [{ value: "10.0.0.0/8" }]), of_),
        ["DRIFT", "networks are authorized to reach it"],
      );
      for (const malformed of ["all", {}, 0])
        assert.deepEqual(decide(set(runnable(), ip, malformed), of_), [
          "UNKNOWN",
          "the answer does not say its authorized networks",
        ]);
      // Several at once are all said.
      const several = runnable();
      several.settings.deletionProtectionEnabled = false;
      several.settings.activationPolicy = "NEVER";
      assert.deepEqual(decide(several, of_), [
        "DRIFT",
        "it is stopped: its activation policy is not ALWAYS, deletion protection is off",
      ]);
      // Its state.
      for (const state of ["PENDING_CREATE", "MAINTENANCE"])
        assert.deepEqual(decide({ ...runnable(), state }, of_), [
          "MISSING",
          `not RUNNABLE yet: it is ${state}`,
          ["sqlInstanceRunning"],
        ]);
      for (const state of ["FAILED", "SUSPENDED", "PENDING_DELETE"])
        assert.deepEqual(decide({ ...runnable(), state }, of_), [
          "DRIFT",
          `it is ${state}`,
        ]);
      for (const state of [
        undefined,
        null,
        "REPAIRING",
        "SQL_INSTANCE_STATE_UNSPECIFIED",
        "runnable",
        ["RUNNABLE"],
      ])
        assert.deepEqual(decide({ ...runnable(), state }, of_), [
          "UNKNOWN",
          "the answer does not say it is RUNNABLE",
        ]);
      // An answer that is no instance, or says nothing, proves nothing,
      // and nothing in it is reached into.
      for (const nothing of [
        {},
        { state: "RUNNABLE" },
        { ...runnable(), settings: null },
        { ...runnable(), settings: "all" },
        {
          ...runnable(),
          settings: { ...runnable().settings, backupConfiguration: null },
        },
        {
          ...runnable(),
          settings: { ...runnable().settings, ipConfiguration: 1 },
        },
        null,
        [],
        "instance",
      ])
        assert.equal(
          decide(nothing, of_)[0],
          "UNKNOWN",
          JSON.stringify(nothing),
        );
    }
  });

  it("takes how an instance that is there was made as its owner's choice, and holds only one it makes itself to what config.yaml chooses", () => {
    const { decide } = postgres.rows.sqlInstance;
    for (const [path, [name, other, said]] of Object.entries(PROFILE)) {
      // One that is there is adopted: a difference is a person's to
      // confirm, and so is what is not said or cannot be read.
      assert.deepEqual(
        decide(set(runnable(), path, other), facts),
        advisory(said),
        path,
      );
      for (const nothing of [undefined, null, ["20"], [20], { a: 1 }, true])
        assert.deepEqual(
          decide(set(runnable(), path, nothing), facts),
          advisory(`its ${name} is not said`),
          `${path} ${JSON.stringify(nothing)}`,
        );
      // One this run makes is held to it.
      assert.deepEqual(
        decide(set(runnable(), path, other), making),
        ["DRIFT", said],
        path,
      );
      for (const nothing of [undefined, null, ["20"], [20], { a: 1 }, true])
        assert.deepEqual(
          decide(set(runnable(), path, nothing), making),
          ["UNKNOWN", `the answer does not say its ${name}`],
          path,
        );
      // Never before what keeps it safe, whoever made it: a hard
      // mismatch, a stuck state and a setting that is not said are not
      // softened by it.
      for (const of_ of [facts, making]) {
        const unsafe = set(runnable(), path, other);
        unsafe.settings.deletionProtectionEnabled = false;
        assert.equal(decide(unsafe, of_)[0], "DRIFT");
        assert(decide(unsafe, of_)[1].includes("deletion protection is off"));
        assert.equal(
          decide({ ...set(runnable(), path, other), state: "FAILED" }, of_)[0],
          "DRIFT",
        );
        const unsaid = set(runnable(), path, other);
        delete unsaid.settings.backupConfiguration.enabled;
        if (of_ == facts)
          assert.deepEqual(decide(unsaid, of_), [
            "UNKNOWN",
            "the answer does not say its backups",
          ]);
        else assert.equal(decide(unsaid, of_)[0], "DRIFT");
        assert.deepEqual(
          decide({ ...set(runnable(), path, other), state: undefined }, facts),
          ["UNKNOWN", "the answer does not say it is RUNNABLE"],
        );
      }
    }
    // Several are all said.
    const other = runnable();
    other.settings.tier = "db-f1-micro";
    other.settings.availabilityType = "REGIONAL";
    assert.deepEqual(
      decide(other, facts),
      advisory(
        "not the machine config.yaml chooses, not the availability config.yaml chooses",
      ),
    );
    // Memory chosen in GiB is the same machine, and a disk that has
    // grown, said as digits or as a number, is no smaller than chosen.
    const bigger = runnable();
    bigger.settings.tier = "db-custom-4-16384";
    bigger.settings.dataDiskSizeGb = "21";
    const more = { ...choices, cpu: 4, memory: "16GiB" };
    assert.equal(decide(bigger, { ...making, choices: more }), undefined);
    bigger.settings.dataDiskSizeGb = 250;
    assert.equal(decide(bigger, { ...making, choices: more }), undefined);
    for (const no of ["big", "20.5", "", " 20", -1, 20.5])
      assert.deepEqual(
        decide(set(runnable(), "settings.dataDiskSizeGb", no), making),
        ["UNKNOWN", "the answer does not say its disk size"],
      );
    // What config.yaml does not choose is not compared with one that is
    // there: an instance with no profile at all is taken as it is, but for
    // the edition and the disk, which setup makes one way only.
    for (const none of [undefined, {}, { cpu: null, memory: null }]) {
      assert.equal(decide(other, { ...facts, choices: none }), undefined);
      const plus = runnable();
      plus.settings.edition = "ENTERPRISE_PLUS";
      plus.settings.tier = "db-perf-optimized-N-2";
      assert.deepEqual(
        decide(plus, { ...facts, choices: none }),
        advisory("not the Enterprise edition"),
      );
    }
    assert.deepEqual(
      decide(other, { ...facts, choices: { ...choices, memory: null } }),
      advisory("not the availability config.yaml chooses"),
    );
  });

  it("makes an instance that is not there only where config.yaml chooses all of it", () => {
    const { absent, gone } = postgres.rows.sqlInstance;
    assert.deepEqual(absent(facts), ["sqlInstance", "sqlInstanceRunning"]);
    assert.equal(gone(facts), "not there");
    for (const [none, names] of [
      [undefined, "cpu, memory, availability, storageSize, backupStartTime"],
      [{}, "cpu, memory, availability, storageSize, backupStartTime"],
      [
        { ...choices, memory: null, storageSize: undefined },
        "memory, storageSize",
      ],
    ]) {
      assert.equal(absent({ ...facts, choices: none }), undefined);
      assert.equal(
        gone({ ...facts, choices: none }),
        `not there, and config.yaml chooses no ${names} for it: project setup makes an instance only as config.yaml chooses it`,
      );
    }
  });

  it("makes a database that is not there, and takes one that is only as the one asked for, on this instance, in this project", () => {
    for (const [store, database] of STORES) {
      const row = postgres.rows[`${store}Database`];
      const there = { name: database, instance: "blossm-pg", project: P };
      assert.deepEqual(row.decide(there, facts), []);
      assert.deepEqual(row.decide({ ...there, charset: "UTF8" }, facts), []);
      assert.deepEqual(row.decide(undefined, facts), [
        "MISSING",
        "not there",
        [`${store}Database`],
      ]);
      assert.equal(row.absent, `${store}Database`);
      // Anything else that was answered is not that database.
      for (const other of [
        {},
        { name: "any" },
        { ...there, name: "another" },
        { ...there, instance: "another" },
        { ...there, project: "another" },
        { name: database },
        { ...there, name: [database] },
        { ...there, instance: undefined },
        [],
        "blossm",
        true,
        null,
      ])
        assert.deepEqual(
          row.decide(other, facts),
          ["UNKNOWN", "the answer is not this database's"],
          JSON.stringify(other),
        );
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
    for (const not of ["MISSING", "DRIFT", undefined])
      for (const id of Object.keys(ready))
        assert.deepEqual(told({ ...ready, [id]: not }), early, `${id} ${not}`);
    // An instance that is safe and was made another way is there to be
    // used: only how it was made waits on a person.
    assert.equal(told({ ...ready, sqlInstance: "EXTERNAL" })[0], "READY");
    assert.deepEqual(told({ ...ready, viewStoreDatabase: "EXTERNAL" }), early);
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

  it("takes a secret kept in the instance's region alone, and only an answer that is this secret's", () => {
    const { decide, absent, needs } = postgres.rows.eventStoreSecret;
    assert.equal(absent, "eventStoreSecret");
    assert.equal(needs, "secretmanager.googleapis.com");
    const kept = (...locations) => ({
      name: `projects/${N}/secrets/${E}`,
      replication: {
        userManaged: { replicas: locations.map((location) => ({ location })) },
      },
    });
    assert.equal(decide(kept(R), facts), undefined);
    // Named under the project's id as under its number.
    assert.equal(
      decide({ ...kept(R), name: `projects/${P}/secrets/${E}` }, facts),
      undefined,
    );
    for (const elsewhere of [
      kept(),
      kept("us-west1"),
      kept(R, "us-west1"),
      kept(R, R),
      { ...kept(R), replication: { automatic: {} } },
      { ...kept(R), replication: { userManaged: {} } },
    ])
      assert.deepEqual(decide(elsewhere, facts), [
        "DRIFT",
        `not kept in ${R} alone`,
      ]);
    for (const unsaid of [
      { name: kept().name },
      { ...kept(R), replication: null },
      { ...kept(R), replication: "automatic" },
      { ...kept(R), replication: { userManaged: null } },
      { ...kept(R), replication: { userManaged: { replicas: [null] } } },
      {
        ...kept(R),
        replication: { userManaged: { replicas: [{ location: [R] }] } },
      },
    ])
      assert.deepEqual(
        decide(unsaid, facts),
        ["UNKNOWN", "the answer does not say where it is kept"],
        JSON.stringify(unsaid),
      );
    // An answer that is another secret's, or no secret's, proves nothing.
    for (const name of [
      undefined,
      null,
      E,
      `projects/${N}/secrets/${V}`,
      `projects/another/secrets/${E}`,
      `projects/${N}/secrets/${E}/versions/1`,
      [`projects/${N}/secrets/${E}`],
    ])
      assert.deepEqual(decide({ ...kept(R), name }, facts), [
        "UNKNOWN",
        "the answer is not this secret's",
      ]);
    for (const none of [null, [], "secret", 1])
      assert.deepEqual(decide(none, facts), [
        "UNKNOWN",
        "the answer is not this secret's",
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

  it("gives a password only to a secret this run has itself marked from empty, only once confirmed, and never twice", () => {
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
    const version = (number, state = "ENABLED", of_ = N) => ({
      name: `projects/${of_}/secrets/${E}/versions/${number}`,
      state,
    });
    const one = [version(1)];
    const secret = (label) => ({
      name: `projects/${N}/secrets/${E}`,
      labels: label === undefined ? undefined : { [passwordState.key]: label },
    });
    const told = (label, versions, more = {}) =>
      decide(secret(label), { ...facts, ...more }, { beside: versions });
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
    const marked = [
      "MISSING",
      "marked as being given a password, and holds none: another run may be at work. If none is, label it blossm-password-state=empty and run setup again",
    ];
    const labelled = [
      "DRIFT",
      "its blossm-password-state label is not one setup gives",
    ];
    const alone = ["DRIFT", "it does not hold version 1 alone, enabled"];
    const unlisted = [
      "UNKNOWN",
      "the answer does not say what its versions are",
    ];

    for (const confirmed of [undefined, false, true]) {
      // Paired, and nothing is done whoever asks.
      assert.deepEqual(told("paired-v1", one, { confirmed }), []);
      // A version named under the project's id is the same one.
      assert.deepEqual(
        told("paired-v1", [version(1, "ENABLED", P)], { confirmed }),
        [],
      );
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
      // One another run marked and has not written is never taken over:
      // nothing shows that run has stopped.
      assert.deepEqual(told("writing-v1", [], { confirmed }), marked);
      // A label that is none of the three states, the label's own name
      // among them, or no label at all, as a secret made by hand has.
      for (const label of [
        undefined,
        "",
        "paired",
        "paired-v2",
        "EMPTY",
        "blossm-password-state",
        "key",
      ])
        for (const versions of [[], one])
          assert.deepEqual(
            told(label, versions, { confirmed }),
            labelled,
            `${label}`,
          );
      for (const labels of [
        null,
        "paired-v1",
        ["paired-v1"],
        { [passwordState.key]: ["paired-v1"] },
        { [passwordState.key]: 1 },
      ])
        assert.deepEqual(
          decide(
            { ...secret(), labels },
            { ...facts, confirmed },
            { beside: one },
          ),
          ["UNKNOWN", "the answer is not in the form expected"],
        );
      for (const label of ["empty", "writing-v1", "paired-v1"])
        for (const versions of [
          [version(2)],
          [version(1, "DISABLED")],
          [version(1, "DESTROYED")],
          [version(2), version(1)],
          [version(1), version(1)],
          [version(2), version(1, "DESTROYED")],
        ])
          assert.deepEqual(told(label, versions, { confirmed }), alone);
      // A list that does not say what it lists, or lists what is not
      // this secret's, proves nothing.
      for (const versions of [
        undefined,
        {},
        [{}],
        [{ state: "ENABLED" }],
        [{ name: "a/1", state: "ENABLED" }],
        [{ name: "1", state: "ENABLED" }],
        [null],
        [version("01")],
        [version(0)],
        [version(1, "ENABLED", "another")],
        [{ ...version(1), name: `projects/${N}/secrets/${V}/versions/1` }],
        [{ ...version(1), name: `projects/${N}/secrets/${E}/versions/1/more` }],
        [{ ...version(1), name: [version(1).name] }],
        [version(1, "enabled")],
        [version(1, true)],
        [version(1, null)],
        [one[0], null],
      ])
        assert.deepEqual(
          told("paired-v1", versions, { confirmed }),
          unlisted,
          JSON.stringify(versions),
        );
      // Nor does an answer that is not this secret's.
      for (const name of [undefined, `projects/${N}/secrets/${V}`, 1])
        assert.deepEqual(
          decide(
            { ...secret("paired-v1"), name },
            { ...facts, confirmed },
            { beside: one },
          ),
          ["UNKNOWN", "the answer is not this secret's"],
        );
    }
    // Empty: a person's until confirmed.
    assert.deepEqual(told("empty", []), ["MISSING", "holds no password yet"]);
    assert.deepEqual(told("empty", [], { confirmed: false }), [
      "EXTERNAL",
      "empty until its login is made and confirmed in SQL",
    ]);
    assert.deepEqual(told("empty", [], { confirmed: true }), [
      "MISSING",
      "holds no password yet",
      steps,
    ]);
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
    assert.deepEqual(told("writing-v1", [], during("claimed")), [
      "MISSING",
      "being paired with its login",
      steps.slice(1),
    ]);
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
      ["empty", [], "claimed"],
      ["writing-v1", one, "claimed"],
      ["paired-v1", one, "claimed"],
      ["writing-v1", [], "version-added"],
      ["writing-v1", [], "sql-set"],
      ["empty", [], "version-added"],
      ["paired-v1", one, "version-added"],
    ])
      assert.deepEqual(
        told(label, versions, during(stage)),
        lost,
        `${label} ${stage}`,
      );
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
    assert.deepEqual(
      told("writing-v1", [], {
        confirmed: true,
        flow: { viewStore: "claimed" },
      }),
      marked,
    );
    // The only version there is, is 1.
    for (const pinned of ["2", 2, "01"])
      assert.deepEqual(
        decide(
          secret("paired-v1"),
          {
            ...facts,
            stores: {
              eventStore: { ...facts.stores.eventStore, version: pinned },
            },
          },
          { beside: one },
        ),
        [
          "DRIFT",
          "config.yaml pins a version that is not 1, the only one project setup makes",
        ],
      );
  });

  it("holds the build identity's leave to grant to its one condition, by what the condition enforces and not by what it is called", () => {
    const { role } = grants.build.projectIam;
    assert.equal(role, "roles/resourcemanager.projectIamAdmin");
    const right = { role, members: [B], condition: { ...grantsSqlClientOnly } };
    assert(heldToSqlClient(right));
    // A title and a description say nothing of what it allows.
    for (const condition of [
      { expression: grantsSqlClientOnly.expression },
      { ...grantsSqlClientOnly, title: "another" },
      { ...grantsSqlClientOnly, title: undefined, description: "any" },
    ])
      assert(heldToSqlClient({ ...right, condition }));
    const wrong = [
      undefined,
      null,
      {},
      { title: grantsSqlClientOnly.title },
      { ...grantsSqlClientOnly, expression: "true" },
      {
        ...grantsSqlClientOnly,
        expression: `${grantsSqlClientOnly.expression} `,
      },
      { ...grantsSqlClientOnly, expression: [grantsSqlClientOnly.expression] },
    ];
    for (const condition of wrong)
      assert(!heldToSqlClient({ ...right, condition }));
    const { decide } = postgres.rows.buildGrantsSqlClient;
    assert.equal(decide({ bindings: [right] }, facts), undefined);
    assert.equal(
      decide(
        {
          bindings: [
            {
              ...right,
              condition: { ...right.condition, title: "made-by-hand" },
            },
          ],
        },
        facts,
      ),
      undefined,
    );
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
    // A condition that is none, or says another expression, conflicts;
    // one that is not in a condition's form proves nothing.
    for (const condition of wrong) {
      const other = { ...right, condition };
      const expected =
        condition === undefined || typeof condition?.expression == "string"
          ? drift
          : ["UNKNOWN", "the answer is not in the form expected"];
      assert.deepEqual(decide({ bindings: [other] }, facts), expected);
      assert.deepEqual(decide({ bindings: [right, other] }, facts), expected);
      assert.deepEqual(decide({ bindings: [other, right] }, facts), expected);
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
        {
          bindings: [
            { ...admin, condition: { title: "some", expression: "true" } },
          ],
        },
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

  it("takes a policy or a secret's labels only in the form one is said in: anything else proves nothing", () => {
    const unformed = ["UNKNOWN", "the answer is not in the form expected"];
    const member = `user:${facts.account}`;
    const { role, condition } = grants.build.projectIam;
    const all = { ...facts, changing: true };
    // Each row that reads a policy, with a policy it takes as READY and
    // the member it looks for there.
    for (const [name, row, who, held] of [
      [
        "grants",
        postgres.rows.buildGrantsSqlClient,
        B,
        [{ role, members: [B], condition: { ...condition } }],
      ],
      [
        "operator",
        postgres.rows.operatorDatabaseRoles,
        member,
        grants.operator.database.map((role) => ({ role, members: [member] })),
      ],
      [
        "admin",
        postgres.rows.eventStoreSecretAdmin,
        B,
        [{ role: "roles/secretmanager.admin", members: [B] }],
      ],
      [
        "admin of views",
        postgres.rows.viewStoreSecretAdmin,
        B,
        [{ role: "roles/secretmanager.admin", members: [B] }],
      ],
      [
        "authority",
        postgres.authority,
        member,
        postgres.roles.map((role) => ({ role, members: [member] })),
      ],
    ]) {
      const told = (policy) => row.decide(policy, all, {});
      assert.equal(told({ bindings: held })?.[0], undefined, name);
      // A policy with no bindings holds nothing, and is one.
      assert.notDeepEqual(told({}), unformed, name);
      assert.notDeepEqual(told({ etag: "any", version: 3 }), unformed, name);
      const first = (change) => ({
        bindings: [{ ...held[0], ...change }, ...held.slice(1)],
      });
      for (const [shape, policy] of [
        ["null", null],
        ["a list", held],
        ["text", "bindings"],
        ["a number", 1],
        ["bindings of text", { bindings: "none" }],
        ["bindings a record", { bindings: { 0: held[0] } }],
        ["bindings null", { bindings: null }],
        ["a binding null", { bindings: [...held, null] }],
        ["a binding of text", { bindings: [...held, who] }],
        ["a binding a list", { bindings: [...held, []] }],
        // The member as text holds the member, to a search of it.
        ["members of text", first({ members: who })],
        ["members longer text", first({ members: `${who},user:x@y.test` })],
        ["members a record", first({ members: { 0: who } })],
        ["members null", first({ members: null })],
        ["no members", first({ members: undefined })],
        ["a member not text", first({ members: [who, 1] })],
        ["a member a list", first({ members: [[who]] })],
        ["a role not text", first({ role: [held[0].role] })],
        ["no role", first({ role: undefined })],
        ["a condition of text", first({ condition: condition.expression })],
        ["a condition null", first({ condition: null })],
        ["a condition a list", first({ condition: [condition] })],
        ["a condition with no expression", first({ condition: {} })],
        [
          "an expression not text",
          first({ condition: { expression: [condition.expression] } }),
        ],
      ])
        assert.deepEqual(told(policy), unformed, `${name}: ${shape}`);
    }
    // A thing that is not there has no policy, which is not a malformed
    // one.
    assert.equal(
      postgres.rows.eventStoreSecretAdmin.decide(undefined, facts, {})[0],
      "MISSING",
    );

    // A secret's labels, where its password is decided and where it is
    // marked.
    const { decide } = postgres.rows.eventStorePassword;
    const claim = postgres.actions["eventStorePassword:writing"];
    const secret = (labels) => ({
      name: `projects/${N}/secrets/${E}`,
      etag: '"e1"',
      ...(labels !== undefined && { labels }),
    });
    const key = passwordState.key;
    assert.equal(
      decide(secret({ [key]: "empty", other: "kept" }), facts, {
        beside: [],
      })[0],
      "MISSING",
    );
    assert.equal(
      claim.etag(secret({ [key]: "empty", other: "kept" }), facts),
      '"e1"',
    );
    // No labels at all is a secret that carries none: that is said.
    assert.equal(decide(secret(), facts, { beside: [] })[0], "DRIFT");
    for (const [shape, labels] of [
      ["null", null],
      ["text", "empty"],
      ["a list", [key]],
      ["a list of pairs", [[key, "empty"]]],
      ["a number", 0],
      ["a value not text", { [key]: ["empty"] }],
      ["a value a number", { [key]: 1 }],
      ["a value null", { [key]: null }],
      ["another value not text", { [key]: "empty", other: 1 }],
    ]) {
      assert.deepEqual(
        decide(secret(labels), facts, { beside: [] }),
        unformed,
        shape,
      );
      assert.equal(claim.etag(secret(labels), facts), undefined, shape);
    }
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
