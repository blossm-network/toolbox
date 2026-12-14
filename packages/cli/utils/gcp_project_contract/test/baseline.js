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

  it("asks of the person running it three roles on the project", () => {
    assert.deepEqual(roles, [
      "roles/browser",
      "roles/serviceusage.serviceUsageAdmin",
      "roles/artifactregistry.admin",
    ]);
  });

  it("reads the project, its billing, its APIs and its registry", () => {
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
        [
          "billing",
          "project",
          "billing",
          "billing projects describe example-project",
        ],
        ["apis", "apis", "APIs", "services list --enabled"],
        [
          "registry",
          "registry",
          "registry blossm",
          "artifacts repositories describe blossm --location=us-east1",
        ],
      ],
    );
  });

  it("says which API is off, for each of them alone", () => {
    assert.equal(rows.apis.decide(enabled(apis.baseline)), undefined);
    for (const off of apis.baseline)
      assert.deepEqual(
        rows.apis.decide(enabled(apis.baseline.filter((name) => name != off))),
        ["MISSING", `not enabled: ${off}`],
      );
    // And what a project's own configuration adds to them.
    assert.deepEqual(
      rows.apis.decide(enabled(apis.baseline), {
        needed: [...apis.baseline, ...apis.vpc],
      }),
      [
        "MISSING",
        "not enabled: compute.googleapis.com, vpcaccess.googleapis.com",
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

  it("takes only an ACTIVE project with billing on", () => {
    const facts = { env: "development", number: 123456789012 };
    const found = { lifecycleState: "ACTIVE", projectNumber: "123456789012" };
    assert.equal(rows.project.decide(found, facts), undefined);
    assert.deepEqual(
      rows.project.decide(
        { ...found, lifecycleState: "DELETE_REQUESTED" },
        facts,
      ),
      ["DRIFT", "it is not ACTIVE"],
    );
    assert.deepEqual(
      rows.project.decide({ ...found, projectNumber: "210987654321" }, facts),
      ["DRIFT", "its number is not config.yaml's computeUrlIds.development"],
    );
    assert.deepEqual(rows.billing.decide({ billingEnabled: true }), []);
    assert.deepEqual(rows.billing.decide({}), ["MISSING", "billing is off"]);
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
