import assert from "node:assert/strict";

import { fixed, satelliteAttachment, satelliteOf } from "../index.js";

const P = "example-satellite-development";
const CORE = "example-core-development";
const R = "us-east1";
const B = `serviceAccount:blossm-build@${P}.iam.gserviceaccount.com`;
const facts = { ...fixed({ project: P, region: R }) };
const config = (change = () => {}) => {
  const made = {
    network: "satellite.test",
    core: {
      network: "core.test",
      registries: { development: `${R}-docker.pkg.dev/${CORE}/blossm` },
    },
    dependencies: {
      "core.test": {
        keys: {
          development: { root: "some-root", secretName: "core-node-key" },
        },
      },
    },
  };
  change(made);
  return made;
};
const of = (change) => satelliteOf(config(change), "development");
const READY = undefined;
const decided = (row, answer) => {
  const [status, detail, actions] = row.decide(answer, facts) ?? [];
  return status ? [status, detail, ...(actions ? [actions] : [])] : READY;
};

describe("What a network built around another's core holds in that core", () => {
  it("is nothing for a network that is its own core", () => {
    assert.equal(
      satelliteOf({ network: "example.test" }, "development"),
      READY,
    );
    assert.equal(
      of((made) => (made.core.network = "satellite.test")),
      undefined,
    );
    assert.equal(
      of((made) => delete made.core.network),
      undefined,
    );
  });

  it("takes the core's registry as its parts, and the key as the secret it is kept under", () => {
    assert.deepEqual(of(), {
      env: "development",
      network: "core.test",
      named: true,
      core: { location: R, project: CORE, repository: "blossm" },
      secretName: "core-node-key",
    });
    assert.deepEqual(
      of((made) => {
        delete made.core.registries;
        delete made.dependencies;
      }),
      {
        env: "development",
        network: "core.test",
        named: false,
        core: undefined,
      },
    );
    const other = of((made) => {
      made.core.registries.development = `gcr.io/${CORE}`;
      made.dependencies["core.test"].keys.development.root = null;
    });
    assert.deepEqual(
      [other.named, other.core, "secretName" in other],
      [true, undefined, false],
    );
  });

  it("reads the registry's policy in the core's project for the build identity's leave", () => {
    const { rows } = satelliteAttachment(of());
    assert.deepEqual(Object.keys(rows), ["satellite:coreRegistryRead"]);
    const row = rows["satellite:coreRegistryRead"];
    assert.equal(row.capability, "coreRegistryRead");
    assert.equal(row.what(), "build identity reads the core registry");
    assert.equal(row.project, CORE);
    assert.deepEqual(row.read(facts), [
      "artifacts",
      "repositories",
      "get-iam-policy",
      "blossm",
      `--location=${R}`,
    ]);
    const reader = { role: "roles/artifactregistry.reader", members: [B] };
    assert.equal(decided(row, { bindings: [reader] }), READY);
    for (const policy of [
      {},
      { bindings: [{ ...reader, condition: { expression: "true" } }] },
      { bindings: [{ ...reader, members: ["user:someone@example.test"] }] },
    ])
      assert.deepEqual(decided(row, policy), [
        "MISSING",
        "lacks roles/artifactregistry.reader",
      ]);
  });

  it("says a registry config.yaml does not name is missing, and one that is no registry conflicts, with nothing read", () => {
    for (const [change, said] of [
      [
        (made) => delete made.core.registries,
        ["MISSING", "config.yaml names none: core.registries.development"],
      ],
      [
        (made) => (made.core.registries.development = "gcr.io/some"),
        [
          "DRIFT",
          "config.yaml's core registry is not an Artifact Registry repository",
        ],
      ],
    ]) {
      const { rows } = satelliteAttachment(of(change));
      assert.deepEqual(Object.keys(rows), ["satellite:coreRegistry"]);
      const row = rows["satellite:coreRegistry"];
      assert.equal(row.read, undefined);
      assert.equal(row.what(), "core registry");
      assert.deepEqual(decided(row), said);
    }
  });

  it("leaves the key the core gives to a person, and reads nothing for it", () => {
    const { key } = satelliteAttachment(of());
    assert.equal(key.read, undefined);
    assert.equal(key.capability, "nodeKey");
    assert.equal(key.what(), "core node key");
    assert.deepEqual(decided(key), [
      "EXTERNAL",
      "named. That the core registered it, and that core-node-key is stored, is not read",
    ]);
    assert.deepEqual(
      decided(satelliteAttachment(of((made) => delete made.dependencies)).key),
      [
        "MISSING",
        "config.yaml names none: dependencies.core.test.keys.development",
      ],
    );
  });
});
