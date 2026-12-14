import assert from "node:assert/strict";

import { baseline, capabilities, standing } from "../index.js";

const P = "example-project";
const facts = {
  project: P,
  region: "us-east1",
  account: "operator@example.test",
  build: `blossm-build@${P}.iam.gserviceaccount.com`,
  push: `cloud-run-pubsub-invoker@${P}.iam.gserviceaccount.com`,
  buckets: {
    source: `${P}_cloudbuild`,
    secrets: `${P}-secrets`,
    roles: `${P}-roles`,
  },
  repository: { repository: "blossm", location: "us-east1" },
  projectNumber: "123456789012",
};

describe("What every project holds after the baseline", () => {
  it("reads the two identities, the three buckets, the key ring and what is held on each", () => {
    assert.deepEqual(
      Object.entries(standing.rows).map(([id, row]) => [
        id,
        row.capability,
        row.what(facts),
        row.read(facts).join(" "),
      ]),
      [
        [
          "buildIdentity",
          "buildIdentity",
          "build identity",
          `iam service-accounts describe ${facts.build}`,
        ],
        [
          "pushIdentity",
          "pushIdentity",
          "push identity",
          `iam service-accounts describe ${facts.push}`,
        ],
        [
          "buildProjectRoles",
          "buildProjectRoles",
          "build identity's project roles",
          `projects get-iam-policy ${P}`,
        ],
        [
          "buildRegistryWrite",
          "buildRegistryWrite",
          "build identity writes to the registry",
          "artifacts repositories get-iam-policy blossm --location=us-east1",
        ],
        [
          "sourceBucket",
          "sourceBucket",
          `source bucket ${P}_cloudbuild`,
          `storage buckets describe gs://${P}_cloudbuild`,
        ],
        [
          "buildOnSourceBucket",
          "buildSourceRead",
          "build identity on the source bucket",
          `storage buckets get-iam-policy gs://${P}_cloudbuild`,
        ],
        [
          "secretsBucket",
          "secretsBucket",
          `secrets bucket ${P}-secrets`,
          `storage buckets describe gs://${P}-secrets`,
        ],
        [
          "buildOnSecretsBucket",
          "buildBucketAdmin",
          "build identity on the secrets bucket",
          `storage buckets get-iam-policy gs://${P}-secrets`,
        ],
        [
          "rolesBucket",
          "rolesBucket",
          `roles bucket ${P}-roles`,
          `storage buckets describe gs://${P}-roles`,
        ],
        [
          "buildOnRolesBucket",
          "buildBucketAdmin",
          "build identity on the roles bucket",
          `storage buckets get-iam-policy gs://${P}-roles`,
        ],
        [
          "secretsRing",
          "secretsRing",
          "key ring secrets-bucket",
          "kms keyrings describe secrets-bucket --location=global",
        ],
        [
          "operatorOnSecretsRing",
          "operatorRoles",
          "operator makes and uses a secret's key",
          "kms keyrings get-iam-policy secrets-bucket --location=global",
        ],
        [
          "operatorProjectRoles",
          "operatorRoles",
          "operator's project roles",
          `projects get-iam-policy ${P}`,
        ],
        [
          "operatorActsAsBuild",
          "operatorRoles",
          "operator acts as the build identity",
          `iam service-accounts get-iam-policy ${facts.build}`,
        ],
        [
          "operatorOnSourceBucket",
          "operatorRoles",
          "operator uploads a build's source",
          `storage buckets get-iam-policy gs://${P}_cloudbuild`,
        ],
        [
          "operatorOnSecretsBucket",
          "operatorRoles",
          "operator stores a secret",
          `storage buckets get-iam-policy gs://${P}-secrets`,
        ],
        [
          "buildActsAsPush",
          "buildActsAsPush",
          "build identity acts as the push identity",
          `iam service-accounts get-iam-policy ${facts.push}`,
        ],
      ],
    );
  });

  it("gives every row the name it is under, a capability project setup owns, and no name twice", () => {
    const rows = [
      ...Object.entries(baseline.rows),
      ...Object.entries(standing.rows),
    ];
    for (const [id, row] of rows) assert.equal(row.id, id);
    assert.equal(new Set(rows.map(([id]) => id)).size, rows.length);
    for (const [id, row] of Object.entries(standing.rows))
      assert.equal(capabilities[row.capability], "bootstrap", id);
    // An action names the row that says whether it is done.
    for (const [id, action] of Object.entries(baseline.actions))
      assert(action.row in baseline.rows, id);
  });

  it("looks for each of Google's service agents by the project's number, and grants none", () => {
    const agent = `serviceAccount:service-${facts.projectNumber}@gcp-sa-pubsub.iam.gserviceaccount.com`;
    const { pubsub } = standing.agents;
    assert.deepEqual(Object.keys(standing.agents), [
      "run",
      "tasks",
      "scheduler",
      "pubsub",
    ]);
    assert.deepEqual(
      [pubsub.id, pubsub.capability, pubsub.what(), pubsub.read(facts)],
      [
        "pubsubAgent",
        "pubsubAgent",
        "Google's service agent for pubsub",
        ["projects", "get-iam-policy", P],
      ],
    );
    const decided = (bindings) => pubsub.decide({ bindings }, facts);
    assert.equal(
      decided([{ role: "roles/pubsub.serviceAgent", members: [agent] }]),
      undefined,
    );
    assert.deepEqual(decided([{ role: "roles/viewer", members: [agent] }]), [
      "MISSING",
      "without its default role roles/pubsub.serviceAgent",
    ]);
    assert.equal(decided([])[0], "EXTERNAL");
    for (const { absent } of Object.values(standing.agents))
      assert.equal(absent, undefined);
  });
});
