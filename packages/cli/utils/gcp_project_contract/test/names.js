import assert from "node:assert/strict";

import {
  accountName,
  expectations,
  names,
  projectSetup,
  repositoryOf,
} from "../index.js";

describe("The names a project's resources are given", () => {
  it("are said once, for init to write and setup and the check to read", () => {
    assert.equal(names.sqlInstance, "blossm-pg");
    assert.equal(
      names.sqlConnection("example-project", "us-east1"),
      "example-project:us-east1:blossm-pg",
    );
    assert.deepEqual(names.stores, {
      eventStore: {
        database: "blossm",
        user: "blossm_runtime",
        passwordSecret: "blossm-postgres-password",
      },
      viewStore: {
        database: "blossm_views",
        user: "blossm_views_runtime",
        passwordSecret: "blossm-views-postgres-password",
      },
    });
    assert.equal(
      names.dnsZone("development.example.test"),
      "development-example-test",
    );
    assert.equal(names.nodeSecret, "core-node-key");
  });

  it("make a registry path that reads back as its parts, and read nothing from any other", () => {
    const path = names.registry("us-east1", "example-project");
    assert.equal(path, "us-east1-docker.pkg.dev/example-project/blossm");
    assert.deepEqual(repositoryOf(path), {
      location: "us-east1",
      project: "example-project",
      repository: "blossm",
    });
    for (const other of [
      "us.gcr.io/example-project",
      `${path}/more`,
      `https://${path}`,
      "",
      undefined,
    ])
      assert.equal(repositoryOf(other), undefined, other);
  });

  it("name a procedure's identity from where it is, within what Google takes, and never the same for two", () => {
    assert.equal(
      names.runtimeIdentity("services/animals/domains/bird/commands/chirp"),
      "bird-chirp-811f26",
    );
    assert.equal(
      names.runtimeIdentity("views/stores/dashboard/view_store"),
      "dashboard-view-store-bfda1f",
    );
    const places = [
      "services/animals/domains/bird/commands/chirp",
      "services/plants/domains/bird/commands/chirp",
      "services/animals/domains/bird/facts/chirp",
      "services/animals/domains/bird/event_store",
      "views/stores/bird/view_store",
      "views/stores/a_very_long_context_name/a_very_long_view_name_indeed",
      "command",
    ];
    const made = places.map(names.runtimeIdentity);
    assert.equal(new Set(made).size, places.length);
    for (const name of made) assert.match(name, accountName);
  });

  it("name an identity Google takes whatever the folders are called", () => {
    // Words that start with a digit, or hold no letter or digit, follow a p.
    assert.equal(names.runtimeIdentity("services/1bird"), "p-1bird-11e506");
    assert.equal(names.runtimeIdentity("9/9"), "p-9-9-7ec3d7");
    assert.match(names.runtimeIdentity("services/---"), /^p-[0-9a-f]{6}$/);
    assert.match(names.runtimeIdentity("services/_.!"), /^p-[0-9a-f]{6}$/);
    assert.match(names.runtimeIdentity(""), /^p-[0-9a-f]{6}$/);
    assert.match(names.runtimeIdentity("-bird-"), /^bird-[0-9a-f]{6}$/);
    for (const at of [
      "services/1bird",
      "9/9",
      "services/---",
      "services/_.!",
      "",
      "-bird-",
      "x",
      "services/UPPER/Case",
      `services/${"9".repeat(40)}`,
      `services/${"a".repeat(40)}`,
      `services/${"a".repeat(22)}-b`,
      "services/été",
    ])
      assert.match(names.runtimeIdentity(at), accountName, at);
    for (const [name, taken] of [
      ["blossm-build", true],
      ["abcdef", true],
      ["abcde", false],
      ["a".repeat(30), true],
      ["a".repeat(31), false],
      ["1bird-11e506", false],
      ["-3dacda", false],
      ["bird-chirp-", false],
      ["Bird-chirp", false],
      ["bird_chirp", false],
    ])
      assert.equal(accountName.test(name), taken, name);
  });
});

describe("What a project is to be made with", () => {
  const empty = {
    cloudSql: {
      cpu: null,
      memory: null,
      availability: null,
      storageSize: null,
      backupStartTime: null,
    },
  };
  const chosen = {
    cloudSql: {
      cpu: 2,
      memory: "7680MiB",
      availability: "zonal",
      storageSize: 20,
      backupStartTime: "05:00",
    },
  };

  it("is exactly these choices, each empty until it is made", () => {
    assert.deepEqual(projectSetup(empty), empty);
    assert.deepEqual(projectSetup({ cloudSql: {} }), empty);
    assert.deepEqual(projectSetup(chosen), chosen);
  });

  it("refuses what the project is under and who pays, which config.yaml never holds", () => {
    for (const [change, message] of [
      [{ parent: "folders/123456789012" }, /parent is not a choice/],
      [{ parent: null }, /parent is not a choice/],
      [{ billingAccount: "0A1B2C-3D4E5F-6A7B8C" }, /billingAccount is not a/],
      [{ billingAccount: null }, /billingAccount is not a choice/],
    ])
      assert.throws(
        () => projectSetup({ ...chosen, ...change }),
        (error) =>
          message.test(error.message) &&
          !/123456789012|0A1B2C/.test(error.message),
      );
  });

  it("takes them from whoever runs a command, each once and in its one form, or not at all", () => {
    const parent = "folders/123456789012";
    const billingAccount = "0A1B2C-3D4E5F-6A7B8C";
    const none = { coreProject: null, adoptCore: null };
    assert.deepEqual(expectations({}), {
      parent: null,
      billingAccount: null,
      ...none,
    });
    assert.deepEqual(expectations({ parent, billingAccount }), {
      parent,
      billingAccount,
      ...none,
    });
    // As a command line gives them: every time the flag was given.
    assert.deepEqual(
      expectations({ parent: ["organizations/1"], billingAccount: [] }),
      { parent: "organizations/1", billingAccount: null, ...none },
    );
    // The project of a core, as setup is told it and told it again.
    const core = "example-core-development";
    assert.deepEqual(expectations({ coreProject: [core], adoptCore: core }), {
      parent: null,
      billingAccount: null,
      coreProject: core,
      adoptCore: core,
    });
    for (const [given, message] of [
      ...["coreProject", "adoptCore"].flatMap((key) => {
        const flag = key == "coreProject" ? "--core-project" : "--adopt-core";
        return [
          [{ [key]: [core, core] }, new RegExp(`^${flag} is given once\\.$`)],
          ...[
            "",
            "Sentinel-Project",
            "short",
            `${core} `,
            `projects/${core}`,
            `${core}\nother-project`,
            true,
            null,
          ].map((value) => [
            { [key]: value },
            new RegExp(`^${flag} must be a Google Cloud project id\\.$`),
          ]),
        ];
      }),
      [{ parent: [parent, parent] }, /^--parent is given once\.$/],
      [
        { billingAccount: [billingAccount, "9F8E7D-6C5B4A-392817"] },
        /^--billing-account is given once\.$/,
      ],
      ...[
        "",
        "123",
        "projects/1",
        "folders/",
        "folders/12a",
        `${parent} `,
        `${parent}\nfolders/1`,
        "Organizations/1",
        true,
        1,
        null,
      ].map((parent) => [
        { parent },
        /^--parent must be organizations\/<id> or folders\/<id>\.$/,
      ]),
      ...[
        "",
        `billingAccounts/${billingAccount}`,
        billingAccount.toLowerCase(),
        billingAccount.slice(1),
        `${billingAccount}-0A1B2C`,
        true,
        null,
      ].map((billingAccount) => [
        { billingAccount },
        /^--billing-account must be a billing account id\.$/,
      ]),
    ])
      assert.throws(
        () => expectations(given),
        (error) =>
          message.test(error.message) &&
          // What was given is not said back.
          !/123456789012|0A1B2C|9F8E7D|Sentinel|example-core/i.test(
            error.message,
          ),
        JSON.stringify(given),
      );
  });

  it("refuses a choice it does not have, and a value that is not of its kind", () => {
    for (const [change, message] of [
      [{ region: "us-east1" }, /projectSetup\.region is not a choice/],
      [
        { cloudSql: { ...chosen.cloudSql, storageType: "HDD" } },
        /cloudSql\.storageType is not a choice/,
      ],
      [{ cloudSql: { ...chosen.cloudSql, cpu: 1.5 } }, /cpu must be a whole/],
      [{ cloudSql: { ...chosen.cloudSql, cpu: 0 } }, /cpu must be/],
      [{ cloudSql: { ...chosen.cloudSql, memory: "8" } }, /memory must be/],
      [
        { cloudSql: { ...chosen.cloudSql, availability: "global" } },
        /availability must be zonal or regional/,
      ],
      [{ cloudSql: { ...chosen.cloudSql, storageSize: "20" } }, /storageSize/],
      [
        { cloudSql: { ...chosen.cloudSql, backupStartTime: "25:00" } },
        /backupStartTime must be HH:MM/,
      ],
      [{ cloudSql: null }, /cloudSql must hold cpu/],
    ])
      assert.throws(
        () => projectSetup({ ...chosen, ...change }),
        message,
        JSON.stringify(change),
      );
    assert.throws(() => projectSetup(undefined), /must hold cloudSql/);
    assert.throws(() => projectSetup([]), /must hold cloudSql/);
  });
});
