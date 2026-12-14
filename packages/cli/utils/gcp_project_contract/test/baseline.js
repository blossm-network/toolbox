import assert from "node:assert/strict";

import { apis, baseline, holds, lacking } from "../index.js";

const { rows, actions, roles } = baseline;
const enabled = (names) => names.map((name) => ({ config: { name } }));

describe("What project setup sees to first", () => {
  it("enables exactly the sixteen baseline APIs, in one command", () => {
    assert.deepEqual(actions.apis.argv({ region: "us-east1" }), [
      "services",
      "enable",
      "artifactregistry.googleapis.com",
      "cloudbuild.googleapis.com",
      "cloudkms.googleapis.com",
      "cloudquotas.googleapis.com",
      "cloudresourcemanager.googleapis.com",
      "cloudscheduler.googleapis.com",
      "cloudtasks.googleapis.com",
      "dns.googleapis.com",
      "iam.googleapis.com",
      "logging.googleapis.com",
      "pubsub.googleapis.com",
      "run.googleapis.com",
      "secretmanager.googleapis.com",
      "serviceusage.googleapis.com",
      "sqladmin.googleapis.com",
      "storage.googleapis.com",
    ]);
  });

  it("creates the registry as a Docker repository named blossm, where it is told", () => {
    assert.deepEqual(actions.registry.argv({ region: "europe-west1" }), [
      "artifacts",
      "repositories",
      "create",
      "blossm",
      "--repository-format=docker",
      "--location=europe-west1",
    ]);
  });

  it("does the APIs first, then the registry, then the number, and nothing else", () => {
    assert.deepEqual(Object.keys(actions), ["apis", "registry", "number"]);
    // The number is written to config.yaml: there is no command for it.
    assert.equal(actions.number.argv, undefined);
    for (const { does } of Object.values(actions))
      assert.equal(typeof does, "string");
  });

  it("reads the APIs first, then the project, its billing and its policy, and charges the project only with two APIs on", () => {
    assert.deepEqual(
      baseline.bootstrap.map((id) => rows[id].read({ project: "p" })),
      [
        ["services", "list", "--enabled"],
        ["projects", "describe", "p"],
        ["billing", "projects", "describe", "p"],
        ["projects", "get-iam-policy", "p"],
      ],
    );
    assert.deepEqual(apis.quota, [
      "serviceusage.googleapis.com",
      "cloudresourcemanager.googleapis.com",
    ]);
    assert(apis.quota.every((name) => apis.baseline.includes(name)));
    // And the registry is not read before its own API is on.
    assert.equal(rows.registry.needs, "artifactregistry.googleapis.com");
    assert(apis.baseline.includes(rows.registry.needs));
  });

  it("asks of the person running it three roles on the project", () => {
    assert.deepEqual(roles, [
      "roles/browser",
      "roles/serviceusage.serviceUsageAdmin",
      "roles/artifactregistry.admin",
    ]);
  });

  it("reads the project, its billing and who pays, its APIs, its registry and what the operator holds", () => {
    const facts = {
      project: "example-project",
      repository: { repository: "blossm", location: "us-east1" },
    };
    assert.deepEqual(
      Object.entries(rows).map(([id, row]) => [
        id,
        row.capability,
        row.what(facts),
        row.read(facts).join(" "),
      ]),
      [
        [
          "project",
          "project",
          "project example-project",
          "projects describe example-project",
        ],
        ["parent", "parent", "parent", "projects describe example-project"],
        [
          "billing",
          "project",
          "billing",
          "billing projects describe example-project",
        ],
        [
          "billingAccount",
          "billingAccount",
          "billing account",
          "billing projects describe example-project",
        ],
        ["apis", "apis", "APIs", "services list --enabled"],
        [
          "registry",
          "registry",
          "registry blossm",
          "artifacts repositories describe blossm --location=us-east1",
        ],
        [
          "authority",
          "operatorRoles",
          "setup authority",
          "projects get-iam-policy example-project",
        ],
      ],
    );
  });

  it("names what setup may do about a row only where the row is its to mend", () => {
    // A registry that is not there, an API that is off and a number that
    // is not written. Nothing else that is said of a row names an action.
    assert.equal(rows.registry.absent, "registry");
    for (const [id, row] of Object.entries(rows))
      assert.equal(row.absent, id == "registry" ? "registry" : undefined, id);
    const named = [];
    const facts = {
      env: "development",
      account: "operator@example.test",
      changing: true,
    };
    const active = { lifecycleState: "ACTIVE", projectNumber: "123456789012" };
    const under = { type: "folder", id: "333333333333" };
    for (const [id, found, said] of [
      ["project", {}, {}],
      ["project", active, {}],
      ["project", active, { number: 1 }],
      ["parent", active, {}],
      ["parent", { ...active, parent: under }, {}],
      ["parent", { ...active, parent: under }, { parent: "folders/1" }],
      ["billing", {}, {}],
      ["billingAccount", {}, {}],
      ["billingAccount", {}, { billingAccount: "0A1B2C-3D4E5F-6A7B8C" }],
      [
        "billingAccount",
        { billingAccountName: "billingAccounts/9F8E7D-6C5B4A-392817" },
        { billingAccount: "0A1B2C-3D4E5F-6A7B8C" },
      ],
      ["apis", [], {}],
      ["registry", { format: "MAVEN" }, {}],
      ["authority", {}, {}],
      [
        "authority",
        {
          bindings: [
            { role: "roles/owner", members: ["user:operator@example.test"] },
          ],
        },
        {},
      ],
    ]) {
      const [status, , action] =
        rows[id].decide(found, { ...facts, ...said }) ?? [];
      assert.notEqual(status ?? "READY", "READY", id);
      named.push([id, status, action]);
    }
    assert.deepEqual(
      named.filter(([, , action]) => action),
      [
        ["project", "MISSING", "number"],
        ["apis", "MISSING", "apis"],
      ],
    );
    for (const [, , action] of named)
      assert(action === undefined || action in actions);
  });

  it("asks the three roles of whoever changes something, and holds an Owner or an Editor back either way", () => {
    const account = "operator@example.test";
    const policy = (...held) => ({
      bindings: held.map((role) => ({ role, members: [`user:${account}`] })),
    });
    const authority = (held, changing = true) =>
      rows.authority.decide(policy(...held), { account, changing });
    assert.equal(authority(roles), undefined);
    for (const role of roles)
      assert.deepEqual(authority(roles.filter((held) => held != role)), [
        "MISSING",
        `lacks ${role}`,
      ]);
    assert.deepEqual(authority([]), ["MISSING", `lacks ${roles.join(", ")}`]);
    // With nothing to change, none of them is asked for.
    assert.deepEqual(authority([], false), [
      "READY",
      "not needed: there is nothing to change",
    ]);
    assert.equal(authority(roles, false), undefined);
    for (const broad of ["roles/owner", "roles/editor"])
      for (const changing of [true, false])
        assert.deepEqual(authority([...roles, broad], changing), [
          "DRIFT",
          `holds ${broad}`,
        ]);
    // Another's roles are not this account's.
    assert.deepEqual(
      rows.authority.decide(policy(...roles), {
        account: "other@example.test",
        changing: true,
      }),
      ["MISSING", `lacks ${roles.join(", ")}`],
    );
  });

  it("says which API is off, for each of them alone", () => {
    assert.equal(rows.apis.decide(enabled(apis.baseline)), undefined);
    for (const off of apis.baseline)
      assert.deepEqual(
        rows.apis.decide(enabled(apis.baseline.filter((name) => name != off))),
        ["MISSING", `not enabled: ${off}`, "apis"],
      );
    // And what a project's own configuration adds to them.
    assert.deepEqual(
      rows.apis.decide(enabled(apis.baseline), {
        needed: [...apis.baseline, ...apis.vpc],
      }),
      [
        "MISSING",
        "not enabled: compute.googleapis.com, vpcaccess.googleapis.com",
        "apis",
      ],
    );
  });

  it("takes only a Docker repository for the registry", () => {
    assert.deepEqual(rows.registry.decide({ format: "DOCKER" }), []);
    for (const format of ["MAVEN", "docker", undefined])
      assert.deepEqual(rows.registry.decide({ format }), [
        "DRIFT",
        "not Docker",
      ]);
  });

  it("takes only an ACTIVE project with the number config.yaml says, whatever it is under", () => {
    const facts = { env: "development", number: 123456789012 };
    const found = { lifecycleState: "ACTIVE", projectNumber: "123456789012" };
    const project = (change, said = {}) =>
      rows.project.decide({ ...found, ...change }, { ...facts, ...said });
    assert.equal(project(), undefined);
    assert.deepEqual(project({ lifecycleState: "DELETE_REQUESTED" }), [
      "DRIFT",
      "it is not ACTIVE",
    ]);
    // A number not yet written is missing. Another project's conflicts.
    for (const number of [null, undefined])
      assert.deepEqual(project({}, { number }), [
        "MISSING",
        "config.yaml's computeUrlIds.development is not written",
        "number",
      ]);
    assert.deepEqual(project({ projectNumber: "210987654321" }), [
      "DRIFT",
      "its number is not config.yaml's computeUrlIds.development",
    ]);
    // What it is under is another row's: no parent said, or another's,
    // changes nothing here.
    for (const parent of [undefined, null, "folders/444444444444"])
      assert.equal(
        project({ parent: { type: "folder", id: "3" } }, { parent }),
        undefined,
      );
  });

  it("compares what the project is under with the parent given, and leaves it to a person when none is", () => {
    const GIVEN = "folders/333333333333";
    const under = (parent, given = GIVEN) =>
      rows.parent.decide(
        { lifecycleState: "ACTIVE", parent },
        { parent: given },
      );
    const folder = { type: "folder", id: "333333333333" };
    assert.deepEqual(under(folder), ["READY", "under the parent given"]);
    assert.deepEqual(
      under({ type: "organization", id: "1" }, "organizations/1"),
      ["READY", "under the parent given"],
    );
    for (const parent of [
      { type: "organization", id: "333333333333" },
      { type: "folder", id: "444444444444" },
      { type: "folder", id: "3333333333333" },
      undefined,
    ])
      assert.deepEqual(under(parent), ["DRIFT", "under a different parent"]);
    for (const said of [{}, { parent: null }])
      for (const parent of [folder, undefined])
        assert.deepEqual(rows.parent.decide({ parent }, said), [
          "EXTERNAL",
          "confirm what it is under, or give --parent to have it compared",
        ]);
  });

  it("takes billing that is on, compares who pays with the account given, and leaves it to a person when none is", () => {
    assert.deepEqual(rows.billing.decide({ billingEnabled: true }), []);
    assert.deepEqual(rows.billing.decide({}), ["MISSING", "billing is off"]);
    const facts = { billingAccount: "0A1B2C-3D4E5F-6A7B8C" };
    const account = (billingAccountName, said = facts) =>
      rows.billingAccount.decide({ billingAccountName }, said);
    assert.deepEqual(account("billingAccounts/0A1B2C-3D4E5F-6A7B8C"), [
      "READY",
      "linked to the account given",
    ]);
    for (const other of [
      "billingAccounts/9F8E7D-6C5B4A-392817",
      "0A1B2C-3D4E5F-6A7B8C",
    ])
      assert.deepEqual(account(other), [
        "DRIFT",
        "linked to a different account",
      ]);
    // No account linked is missing whether or not one was given.
    for (const said of [facts, {}, { billingAccount: null }])
      for (const none of ["", undefined])
        assert.deepEqual(account(none, said), [
          "MISSING",
          "no account is linked",
        ]);
    for (const said of [{}, { billingAccount: null }])
      assert.deepEqual(account("billingAccounts/0A1B2C-3D4E5F-6A7B8C", said), [
        "EXTERNAL",
        "confirm which account pays, or give --billing-account to have it compared",
      ]);
  });

  it("counts a role as held only where the policy gives it to the member outright", () => {
    const member = "user:operator@example.test";
    const policy = {
      bindings: [
        { role: "roles/browser", members: ["user:other@example.test", member] },
        {
          role: "roles/artifactregistry.admin",
          members: [member],
          condition: { title: "for a while", expression: "true" },
        },
        {
          role: "roles/serviceusage.serviceUsageAdmin",
          members: ["group:operators@example.test"],
        },
      ],
    };
    assert(holds(policy, member, "roles/browser"));
    assert.deepEqual(lacking(policy, member, roles), [
      "roles/serviceusage.serviceUsageAdmin",
      "roles/artifactregistry.admin",
    ]);
    assert.deepEqual(lacking(undefined, member, roles), roles);
    assert.deepEqual(lacking({}, member, roles), roles);
  });
});
