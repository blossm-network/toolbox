import assert from "node:assert/strict";

import {
  capabilities,
  changes,
  changesFor,
  coreRepositoryOf,
  fixed,
  operations,
  satelliteAttachment,
  satelliteOf,
} from "../index.js";

// What a network built around another's core holds in that core: every
// name is made up, and nothing here runs anything.
const P = "example-satellite-development";
const CORE = "example-core-development";
const R = "us-east1";
const CORE_R = "europe-west4";
const REGISTRY = `${CORE_R}-docker.pkg.dev/${CORE}/blossm`;
const B = `serviceAccount:blossm-build@${P}.iam.gserviceaccount.com`;
const CORE_B = `serviceAccount:blossm-build@${CORE}.iam.gserviceaccount.com`;
const O = "user:operator@example.test";
const OTHER = "user:someone-else@example.test";
const READER = "roles/artifactregistry.reader";
const ADMIN = "roles/artifactregistry.admin";
const facts = {
  ...fixed({ project: P, region: R }),
  account: "operator@example.test",
};
const config = (change = () => {}) => {
  const made = {
    network: "satellite.test",
    core: { network: "core.test", registries: { development: REGISTRY } },
    dependencies: {
      "core.test": {
        keys: {
          development: {
            root: "Sentinel-Root",
            secretName: "sentinel-secret-name",
          },
        },
      },
    },
  };
  change(made);
  return made;
};
const of = (change) =>
  satelliteOf(config(change), { env: "development", project: P });
const all = (change) => satelliteAttachment(of(change));
const REPOSITORY = "satellite:coreRepository";
const READS = "satellite:coreRegistryRead";
const READY = undefined;
// A row decided from an answer, with what the row before it was told.
const decided = (row, answer, { status = "READY", ...more } = {}) => {
  const [said, detail, actions] =
    row.decide(answer, { ...facts, ...more }, { status: () => status }) ?? [];
  return said ? [said, detail, ...(actions ? [actions] : [])] : READY;
};
const NAME = `projects/${CORE}/locations/${CORE_R}/repositories/blossm`;
const described = (change = {}) => ({
  name: NAME,
  format: "DOCKER",
  createTime: "2026-01-01T00:00:00Z",
  ...change,
});
const bind = (role, ...members) => ({ role, members });
const conditional = (role, ...members) => ({
  role,
  members,
  condition: { title: "until", expression: "request.time < timestamp('x')" },
});
const policy = (...bindings) => ({
  bindings,
  etag: "Sentinel-Etag",
  version: 1,
});
// As a core's own setup leaves its repository's policy.
const cores = bind("roles/artifactregistry.writer", CORE_B);
const UNFORMED = ["UNKNOWN", "the answer is not in the form expected"];

describe("What a network built around another's core holds in that core", () => {
  describe("what config.yaml says of it", () => {
    it("is nothing for a network that is its own core", () => {
      for (const made of [
        { network: "example.test" },
        { network: "example.test", core: null },
        config((made) => (made.core.network = "satellite.test")),
      ])
        assert.equal(
          satelliteOf(made, { env: "development", project: P }),
          undefined,
        );
    });

    it("is the core's repository as its parts, and whether its key is named, and nothing that names the core, the root or the secret", () => {
      assert.deepEqual(of(), {
        env: "development",
        named: true,
        core: { location: CORE_R, project: CORE, repository: "blossm" },
        keyed: true,
      });
      assert(!/core\.test|Sentinel|sentinel/.test(JSON.stringify(of())));
      // Another environment's registry and key are not this one's.
      assert.deepEqual(
        satelliteOf(config(), { env: "production", project: P }),
        { env: "production", named: false, core: undefined, keyed: false },
      );
    });

    it("takes a core's registry only as the repository setup makes, in a region and a project, to the letter", () => {
      assert.deepEqual(coreRepositoryOf(REGISTRY), {
        location: CORE_R,
        project: CORE,
        repository: "blossm",
      });
      for (const value of [
        undefined,
        null,
        "",
        7,
        { development: REGISTRY },
        `gcr.io/${CORE}`,
        `${CORE_R}-docker.pkg.dev/${CORE}/images`,
        `${REGISTRY}/image`,
        `${REGISTRY} `,
        `us-docker.pkg.dev/${CORE}/blossm`,
        `${CORE_R}-docker.pkg.dev/Core/blossm`,
        `${CORE_R}-docker.pkg.dev/core/blossm`,
        `https://${REGISTRY}`,
      ])
        assert.equal(coreRepositoryOf(value), undefined, `${value}`);
    });

    it("has no repository to read where none is named, where what is named is not one, and where it is this project's own", () => {
      for (const [change, named] of [
        [(made) => delete made.core.registries, false],
        [(made) => (made.core.registries = "Sentinel"), false],
        [(made) => (made.core.registries.development = null), false],
        [(made) => (made.core.registries.development = ""), false],
        [(made) => (made.core.registries.development = `gcr.io/${CORE}`), true],
        [(made) => (made.core.registries.development = 7), true],
        [
          (made) =>
            (made.core.registries.development = `${R}-docker.pkg.dev/${P}/blossm`),
          true,
        ],
      ]) {
        const said = of(change);
        assert.deepEqual([said.named, said.core], [named, undefined]);
      }
    });

    it("refuses a network or a core's network that is not a domain name in lower case, and never says it back", () => {
      for (const change of [
        (made) => (made.network = "Sentinel.test"),
        (made) => (made.network = 7),
        (made) => delete made.network,
        (made) => (made.core.network = "Sentinel.test"),
        (made) => (made.core.network = "sentinel"),
        (made) => delete made.core.network,
        (made) => (made.core = "sentinel.test"),
        (made) => (made.core = ["sentinel.test"]),
      ])
        assert.throws(
          () => of(change),
          (error) =>
            /^config\.yaml's network and its core\.network must each be a domain name in lower case, such as example\.test\.$/.test(
              error.message,
            ) && !/sentinel/i.test(error.message),
        );
    });

    it("takes a key that is not all named as not named, and refuses one that is not a root and a secret's name as text", () => {
      const key = (made) => made.dependencies["core.test"].keys;
      for (const change of [
        (made) => delete made.dependencies,
        (made) => (made.dependencies = "Sentinel"),
        (made) => delete key(made).development,
        (made) => (key(made).development = null),
        (made) => (key(made).development = {}),
        (made) => (key(made).development.root = null),
        (made) => delete key(made).development.secretName,
      ])
        assert.equal(of(change).keyed, false);
      for (const change of [
        (made) => (key(made).development = "Sentinel-Root"),
        (made) => (key(made).development = ["Sentinel-Root"]),
        (made) => (key(made).development = false),
        (made) => (key(made).development.root = 7),
        (made) => (key(made).development.root = ""),
        (made) => (key(made).development.root = { id: "Sentinel-Root" }),
        (made) => (key(made).development.secretName = ""),
        (made) => (key(made).development.secretName = true),
      ])
        assert.throws(
          () => of(change),
          (error) =>
            error.message ==
            "config.yaml dependencies.<core-network>.keys.development must hold a root and a secretName, each text where it is given.",
        );
      // Dia's roots are UUIDs, which is Dia's rule and none of this one's.
      assert.equal(
        of((made) => (key(made).development.root = "any text at all")).keyed,
        true,
      );
    });
  });

  describe("the core's repository", () => {
    const row = () => all().rows[REPOSITORY];

    it("is read in the core's own project, as that repository", () => {
      assert.deepEqual(Object.keys(all().rows), [REPOSITORY, READS]);
      assert.equal(row().capability, "coreRegistry");
      assert.equal(capabilities.coreRegistry, "external");
      assert.equal(row().what(), "core repository");
      assert.equal(row().project, CORE);
      assert.deepEqual(row().read(facts), [
        "artifacts",
        "repositories",
        "describe",
        "blossm",
        `--location=${CORE_R}`,
      ]);
      // Never one setup makes: nothing mends it.
      assert.equal(row().absent, undefined);
    });

    it("is READY only for that repository by its whole name, in Docker's format", () => {
      assert.equal(decided(row(), described()), READY);
      assert.deepEqual(decided(row(), described({ format: "MAVEN" })), [
        "DRIFT",
        "not Docker",
      ]);
      assert.deepEqual(decided(row(), described({ format: "docker" })), [
        "DRIFT",
        "not Docker",
      ]);
    });

    it("is UNKNOWN, never DRIFT, for an answer that is no record, leaves out its name or format, or is of another thing", () => {
      for (const answer of [
        null,
        [],
        [described()],
        "DOCKER",
        7,
        {},
        { format: "DOCKER" },
        { name: NAME },
        described({ name: 7 }),
        described({ name: [NAME] }),
        described({ format: null }),
        described({ format: ["DOCKER"] }),
        { name: NAME, format: undefined },
      ])
        assert.deepEqual(
          decided(row(), answer),
          UNFORMED,
          JSON.stringify(answer),
        );
      for (const name of [
        `projects/${P}/locations/${CORE_R}/repositories/blossm`,
        `projects/${CORE}/locations/${R}/repositories/blossm`,
        `projects/${CORE}/locations/${CORE_R}/repositories/images`,
        `projects/123456789012/locations/${CORE_R}/repositories/blossm`,
        `${NAME}/`,
        NAME.toUpperCase(),
      ])
        for (const format of ["DOCKER", "MAVEN"])
          assert.deepEqual(decided(row(), described({ name, format })), [
            "UNKNOWN",
            "the answer is not this repository's",
          ]);
    });

    it("is MISSING with nothing read where config.yaml names none, and DRIFT where it names what is no core's", () => {
      const unnamed = all((made) => delete made.core.registries).rows[
        REPOSITORY
      ];
      assert.equal(unnamed.read, undefined);
      assert.equal(unnamed.project, undefined);
      assert.deepEqual(decided(unnamed), [
        "MISSING",
        "config.yaml names none: core.registries.development",
      ]);
      for (const registry of [
        `gcr.io/${CORE}`,
        `${R}-docker.pkg.dev/${P}/blossm`,
        `${CORE_R}-docker.pkg.dev/${CORE}/sentinel`,
      ]) {
        const other = all(
          (made) => (made.core.registries.development = registry),
        ).rows[REPOSITORY];
        assert.equal(other.read, undefined);
        assert.deepEqual(decided(other), [
          "DRIFT",
          "config.yaml's core registry is not the repository blossm of another project's Artifact Registry",
        ]);
      }
    });
  });

  describe("the build identity's leave to read it", () => {
    const row = () => all().rows[READS];

    it("is read from the repository's own policy, in the core's project, only once the repository is READY", () => {
      assert.equal(row().capability, "coreRegistryRead");
      assert.equal(capabilities.coreRegistryRead, "bootstrap");
      assert.equal(row().what(), "build identity reads the core registry");
      assert.equal(row().project, CORE);
      assert.equal(row().of, REPOSITORY);
      assert.equal(row().once, true);
      assert.deepEqual(row().read(facts), [
        "artifacts",
        "repositories",
        "get-iam-policy",
        "blossm",
        `--location=${CORE_R}`,
      ]);
      // Not read: it says what the repository's row said, and asks nothing.
      for (const status of ["MISSING", "DRIFT", "UNKNOWN"])
        assert.deepEqual(decided(row(), undefined, { status }), [
          status,
          "not read until the core repository is READY",
        ]);
      // With no repository to read there is no read of its policy either.
      const unnamed = all((made) => delete made.core.registries).rows[READS];
      assert.equal(unnamed.read, undefined);
      assert.deepEqual(decided(unnamed, undefined, { status: "MISSING" }), [
        "MISSING",
        "not read until the core repository is READY",
      ]);
    });

    it("is READY with the one role held outright, beside whatever others hold and beside the same role under a condition", () => {
      for (const held of [
        policy(bind(READER, B)),
        policy(cores, bind(READER, OTHER, B), bind(ADMIN, O)),
        policy(bind(READER, B), conditional(READER, B)),
        policy(conditional(READER, B), cores, bind(READER, B)),
        // What others hold, whatever it is, is the core's.
        policy(
          bind(READER, B),
          bind("roles/owner", OTHER),
          bind("roles/artifactregistry.repoAdmin", CORE_B),
          conditional("roles/artifactregistry.writer", OTHER),
        ),
      ])
        assert.equal(decided(row(), held), READY, JSON.stringify(held));
    });

    it("is MISSING, with the one action, where the role is held by no one, by others or only under a condition", () => {
      for (const held of [
        policy(),
        policy(cores),
        policy(bind(READER, OTHER, CORE_B)),
        policy(conditional(READER, B)),
        policy(conditional(READER, B), cores),
        policy(bind(READER, `group:${B}`)),
        policy(bind(READER, B.replace("serviceAccount:", "user:"))),
      ])
        assert.deepEqual(
          decided(row(), held),
          ["MISSING", `lacks ${READER}`, READS],
          JSON.stringify(held),
        );
    });

    it("is DRIFT for a policy open to everyone, and for any other role of the build identity's, held with the right one or not", () => {
      for (const everyone of ["allUsers", "allAuthenticatedUsers"])
        for (const held of [
          policy(bind(READER, B), bind(READER, everyone)),
          policy(bind(READER, B, everyone)),
          policy(conditional("roles/viewer", everyone)),
        ])
          assert.deepEqual(decided(row(), held), [
            "DRIFT",
            "its policy is open to the public",
          ]);
      for (const role of [
        "roles/artifactregistry.writer",
        "roles/artifactregistry.repoAdmin",
        ADMIN,
        "roles/owner",
        "roles/editor",
        "roles/artifactregistry.createOnPushWriter",
        "projects/example/roles/custom",
      ])
        for (const held of [
          policy(bind(role, B)),
          policy(bind(READER, B), bind(role, B)),
          policy(bind(READER, B), conditional(role, B)),
          policy(cores, bind(role, OTHER, B)),
        ])
          assert.deepEqual(
            decided(row(), held),
            ["DRIFT", `the build identity holds ${role}`],
            role,
          );
    });

    it("is MISSING for a policy that says no bindings, or none in its list: a policy nobody holds a role in", () => {
      for (const held of [
        {},
        { etag: "Sentinel-Etag" },
        { etag: "Sentinel-Etag", version: 1 },
        { bindings: [] },
        { bindings: [], etag: "Sentinel-Etag" },
      ]) {
        assert.deepEqual(
          decided(row(), held),
          ["MISSING", `lacks ${READER}`, "satellite:coreRegistryRead"],
          JSON.stringify(held),
        );
        // And whoever runs setup then holds nothing there either.
        assert.deepEqual(
          decided(all().authority, held, { changing: true }),
          ["MISSING", `lacks ${ADMIN} on the core repository`],
          JSON.stringify(held),
        );
      }
    });

    it("is UNKNOWN for a policy that is not a record, or says its bindings in any other form than a list of them", () => {
      for (const held of [
        null,
        [],
        [policy(bind(READER, B))],
        "bindings",
        { bindings: null },
        { bindings: {} },
        { bindings: `${READER} ${B}` },
        { bindings: [null] },
        { bindings: [[READER, B]] },
        { bindings: [{ members: [B] }] },
        { bindings: [{ role: 7, members: [B] }] },
        { bindings: [{ role: READER }] },
        { bindings: [{ role: READER, members: B }] },
        { bindings: [{ role: READER, members: [B, 7] }] },
        { bindings: [{ role: READER, members: [B], condition: "true" }] },
        { bindings: [{ role: READER, members: [B], condition: {} }] },
        {
          bindings: [
            bind(READER, B),
            { role: READER, members: [B], condition: { expression: 7 } },
          ],
        },
      ])
        assert.deepEqual(decided(row(), held), UNFORMED, JSON.stringify(held));
    });
  });

  describe("the key the core gives", () => {
    it("is a person's, whatever is named, and says nothing of what is named", () => {
      const { key, rows } = all();
      assert(!Object.values(rows).includes(key));
      assert.equal(key.read, undefined);
      assert.equal(key.capability, "nodeKey");
      assert.equal(capabilities.nodeKey, "external");
      assert.equal(key.what(), "core node key");
      assert.deepEqual(decided(key), [
        "EXTERNAL",
        "config names a root and encrypted-secret reference; registration and stored bytes are not read",
      ]);
      for (const change of [
        (made) => delete made.dependencies,
        (made) => (made.dependencies["core.test"].keys.development.root = null),
        (made) =>
          delete made.dependencies["core.test"].keys.development.secretName,
      ])
        assert.deepEqual(decided(all(change).key), [
          "MISSING",
          "config.yaml names none: dependencies.<core-network>.keys.development",
        ]);
    });
  });

  describe("the one change", () => {
    it("adds the one role for the build identity alone, with no condition, on the core's repository in the core's project", () => {
      const { actions } = all();
      assert.deepEqual(Object.keys(actions), [READS]);
      const action = actions[READS];
      assert.deepEqual(
        { ...action, argv: undefined, planned: undefined },
        {
          kind: "gcloud",
          does: `give the build identity ${READER} on the core repository`,
          row: READS,
          who: "build",
          named: true,
          argv: undefined,
          planned: undefined,
        },
      );
      assert.deepEqual(action.argv(facts, B), [
        "artifacts",
        "repositories",
        "add-iam-policy-binding",
        "blossm",
        `--location=${CORE_R}`,
        `--project=${CORE}`,
        `--member=${B}`,
        `--role=${READER}`,
        "--condition=None",
      ]);
      // Whatever it is handed for facts, the place is the descriptor's.
      assert.deepEqual(
        action.argv(
          { ...facts, project: "sentinel-project", repository: {}, core: {} },
          B,
        ),
        action.argv(facts, B),
      );
      assert.deepEqual(action.planned(), [
        "artifacts",
        "repositories",
        "add-iam-policy-binding",
        "blossm",
        "--location=<core-location>",
        "--project=<core-project>",
        "--member=<satellite-build-member>",
        `--role=${READER}`,
        "--condition=None",
      ]);
    });

    it("is setup's only when it is told of the satellite, comes last, and is the only change of a core there is", () => {
      const shared = {
        zone: {
          name: "example-development",
          domain: "development.example.test",
        },
        keys: [{ location: "global", ring: "jwt", name: "access" }],
      };
      assert(!Object.hasOwn(changes, READS));
      assert(!Object.hasOwn(changesFor(shared), READS));
      const with_ = changesFor(shared, of());
      assert.deepEqual(Object.keys(with_), [
        ...Object.keys(changesFor(shared)),
        READS,
      ]);
      // With no repository that can be read there is nothing to give.
      for (const change of [
        (made) => delete made.core.registries,
        (made) => (made.core.registries.development = `gcr.io/${CORE}`),
      ]) {
        assert.deepEqual(all(change).actions, {});
        assert.deepEqual(
          Object.keys(changesFor(shared, of(change))),
          Object.keys(changesFor(shared)),
        );
      }
    });

    it("is what a generated build's pull of the core's images relies on", () => {
      assert(operations["docker compose"].needs.includes("coreRegistryRead"));
      assert(!operations["docker push"].needs.includes("coreRegistryRead"));
    });
  });

  describe("what whoever runs setup holds", () => {
    const authority = () => all().authority;
    const changing = { changing: true };

    it("is asked for in the repository's own policy, and only while the role is to be given", () => {
      assert.deepEqual(all().roles, [ADMIN]);
      assert.equal(authority().id, "satelliteAuthority");
      assert.equal(authority().what(), "slice 8 setup authority");
      assert.equal(authority().project, CORE);
      assert.equal(authority().once, true);
      assert.deepEqual(authority().read(facts), all().rows[READS].read(facts));
      for (const held of [undefined, policy(), policy(bind(ADMIN, O))])
        assert.deepEqual(decided(authority(), held), [
          "READY",
          "not needed: there is nothing to change",
        ]);
      assert.equal(
        decided(authority(), policy(cores, bind(ADMIN, OTHER, O)), changing),
        READY,
      );
    });

    it("counts the role only where the policy gives it to the account itself, outright", () => {
      for (const held of [
        policy(),
        policy(cores, bind(ADMIN, OTHER)),
        policy(conditional(ADMIN, O)),
        policy(bind(ADMIN, "group:operators@example.test")),
        policy(bind(ADMIN, O.replace("user:", "serviceAccount:"))),
        policy(bind("roles/artifactregistry.repoAdmin", O)),
        policy(bind("roles/owner", O), bind("roles/editor", O)),
        policy(bind("projects/example/roles/custom", O)),
      ])
        assert.deepEqual(
          decided(authority(), held, changing),
          ["MISSING", `lacks ${ADMIN} on the core repository`],
          JSON.stringify(held),
        );
    });

    it("proves nothing from a policy that is not one, whether or not anything is to change", () => {
      for (const held of [
        null,
        [],
        { bindings: null },
        { bindings: {} },
        { bindings: [{ role: ADMIN, members: O }] },
      ])
        for (const more of [{}, changing])
          assert.deepEqual(decided(authority(), held, more), UNFORMED);
    });
  });

  it("says nothing of the core's project, its region, an address or a member in any row, detail or plan", () => {
    const said = [];
    for (const change of [
      undefined,
      (made) => delete made.core.registries,
      (made) => (made.core.registries.development = `gcr.io/${CORE}`),
      (made) => delete made.dependencies,
    ]) {
      const { rows, key, authority, actions } = all(change);
      for (const row of [...Object.values(rows), key, authority]) {
        said.push(row.what(facts), row.id, row.capability);
        for (const answer of [
          undefined,
          null,
          described(),
          described({ format: "MAVEN" }),
          described({ name: "Sentinel-Name" }),
          policy(),
          policy(bind(READER, B)),
          policy(bind("roles/owner", B), bind(ADMIN, O)),
          policy(bind(READER, "allUsers")),
        ])
          for (const more of [{}, { changing: true }])
            said.push(
              JSON.stringify(
                decided(row, answer, { status: "UNKNOWN", ...more }),
              ),
            );
      }
      for (const { does, planned } of Object.values(actions))
        said.push(does, planned().join(" "));
    }
    const everything = said.join("\n");
    for (const never of [
      CORE,
      CORE_R,
      P,
      "core.test",
      "satellite.test",
      "Sentinel",
      "sentinel",
      "serviceAccount:",
      "user:",
      "@",
      "docker.pkg.dev",
      NAME,
    ])
      assert(!everything.includes(never), never);
  });
});
