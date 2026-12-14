import assert from "node:assert/strict";

import {
  baseline,
  capabilities,
  changes,
  fixed,
  grants,
  grantsSqlClientOnly,
  members,
  postgres,
  standing,
} from "../index.js";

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
          `storage buckets describe gs://${P}_cloudbuild --raw`,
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
          `storage buckets describe gs://${P}-secrets --raw`,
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
          `storage buckets describe gs://${P}-roles --raw`,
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
    for (const [id, action] of Object.entries(standing.actions))
      assert(action.row in standing.rows, id);
  });

  const B = `serviceAccount:${facts.build}`;
  const O = `user:${facts.account}`;
  const decided = (id, found, more) =>
    standing.rows[id].decide(found, { ...facts, ...more });

  it("works the names out from the project and the region alone", () => {
    const { projectNumber, account, ...names } = facts;
    assert.deepEqual(fixed({ project: P, region: "us-east1" }), {
      ...names,
      repository: { ...names.repository, project: P },
      // And the instance, with what each kind of store has on it.
      sql: {
        instance: "blossm-pg",
        connection: `${P}:us-east1:blossm-pg`,
        region: "us-east1",
      },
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
    });
    assert.equal(projectNumber, "123456789012");
    assert.deepEqual([members.build(facts), members.operator(facts)], [B, O]);
    assert.equal(account, "operator@example.test");
  });

  it("makes six things and gives twenty-two roles, each to one member with no condition, in this order", () => {
    const M = "<member>";
    const give = (on, role) =>
      `${on} --member=${M} --role=${role} --condition=None`;
    const project = `projects add-iam-policy-binding ${P}`;
    const bucket = (name) =>
      `storage buckets add-iam-policy-binding gs://${name}`;
    const account = (address) =>
      `iam service-accounts add-iam-policy-binding ${address}`;
    const ring =
      "kms keyrings add-iam-policy-binding secrets-bucket --location=global";
    const create = (name) =>
      `storage buckets create gs://${name} --location=us-east1 --uniform-bucket-level-access --public-access-prevention`;
    assert.deepEqual(
      Object.entries(standing.actions).map(([id, action]) => [
        id,
        action.row,
        action.who,
        action.does,
        action.argv(facts, M).join(" "),
      ]),
      [
        [
          "buildIdentity",
          "buildIdentity",
          undefined,
          "create the build identity blossm-build",
          "iam service-accounts create blossm-build --display-name=Blossm build and deploy",
        ],
        [
          "pushIdentity",
          "pushIdentity",
          undefined,
          "create the push identity cloud-run-pubsub-invoker",
          "iam service-accounts create cloud-run-pubsub-invoker --display-name=Pub/Sub push delivery",
        ],
        [
          "sourceBucket",
          "sourceBucket",
          undefined,
          "create the source bucket",
          create(`${P}_cloudbuild`),
        ],
        [
          "secretsBucket",
          "secretsBucket",
          undefined,
          "create the secrets bucket",
          create(`${P}-secrets`),
        ],
        [
          "rolesBucket",
          "rolesBucket",
          undefined,
          "create the roles bucket",
          create(`${P}-roles`),
        ],
        [
          "secretsRing",
          "secretsRing",
          undefined,
          "create the key ring secrets-bucket",
          "kms keyrings create secrets-bucket --location=global",
        ],
        ...[
          [
            "buildProjectRoles",
            "build",
            "the project",
            project,
            "roles/logging.logWriter",
          ],
          [
            "buildProjectRoles",
            "build",
            "the project",
            project,
            "roles/run.admin",
          ],
          [
            "buildProjectRoles",
            "build",
            "the project",
            project,
            "roles/cloudtasks.queueAdmin",
          ],
          [
            "buildProjectRoles",
            "build",
            "the project",
            project,
            "roles/pubsub.admin",
          ],
          [
            "buildProjectRoles",
            "build",
            "the project",
            project,
            "roles/cloudscheduler.admin",
          ],
          [
            "buildProjectRoles",
            "build",
            "the project",
            project,
            "roles/cloudkms.admin",
          ],
          [
            "buildRegistryWrite",
            "build",
            "the registry blossm",
            "artifacts repositories add-iam-policy-binding blossm --location=us-east1",
            "roles/artifactregistry.writer",
          ],
          [
            "buildOnSourceBucket",
            "build",
            "the source bucket",
            bucket(`${P}_cloudbuild`),
            "roles/storage.objectViewer",
          ],
          [
            "buildOnSecretsBucket",
            "build",
            "the secrets bucket",
            bucket(`${P}-secrets`),
            "roles/storage.admin",
          ],
          [
            "buildOnRolesBucket",
            "build",
            "the roles bucket",
            bucket(`${P}-roles`),
            "roles/storage.admin",
          ],
          [
            "buildActsAsPush",
            "build",
            "the push identity",
            account(facts.push),
            "roles/iam.serviceAccountUser",
          ],
          [
            "operatorProjectRoles",
            "operator",
            "the project",
            project,
            "roles/cloudbuild.builds.editor",
          ],
          [
            "operatorProjectRoles",
            "operator",
            "the project",
            project,
            "roles/serviceusage.serviceUsageConsumer",
          ],
          [
            "operatorProjectRoles",
            "operator",
            "the project",
            project,
            "roles/logging.viewer",
          ],
          [
            "operatorProjectRoles",
            "operator",
            "the project",
            project,
            "roles/iam.serviceAccountAdmin",
          ],
          [
            "operatorProjectRoles",
            "operator",
            "the project",
            project,
            "roles/cloudquotas.viewer",
          ],
          [
            "operatorProjectRoles",
            "operator",
            "the project",
            project,
            "roles/storage.bucketViewer",
          ],
          [
            "operatorActsAsBuild",
            "operator",
            "the build identity",
            account(facts.build),
            "roles/iam.serviceAccountUser",
          ],
          [
            "operatorOnSourceBucket",
            "operator",
            "the source bucket",
            bucket(`${P}_cloudbuild`),
            "roles/storage.objectAdmin",
          ],
          [
            "operatorOnSecretsBucket",
            "operator",
            "the secrets bucket",
            bucket(`${P}-secrets`),
            "roles/storage.objectAdmin",
          ],
          [
            "operatorOnSecretsRing",
            "operator",
            "the key ring secrets-bucket",
            ring,
            "roles/cloudkms.admin",
          ],
          [
            "operatorOnSecretsRing",
            "operator",
            "the key ring secrets-bucket",
            ring,
            "roles/cloudkms.cryptoKeyEncrypter",
          ],
        ].map(([row, who, on, command, role]) => [
          `${row}:${role}`,
          row,
          who,
          `give the ${who == "build" ? "build identity" : "operator"} ${role} on ${on}`,
          give(command, role),
        ]),
      ],
    );
    // The project is its own argument only where the policy is the
    // project's.
    for (const [id, action] of Object.entries(standing.actions))
      assert.equal(!!action.named, action.argv(facts, M)[0] == "projects", id);
    // No action takes anything away, sets a policy whole, or gives Owner,
    // Editor or leave to grant.
    for (const action of Object.values(standing.actions))
      assert.doesNotMatch(
        action.argv(facts, M).join(" "),
        / (set-iam-policy|remove-iam-policy-binding|delete|update|disable) |roles\/(owner|editor|resourcemanager)/,
      );
    assert.deepEqual(Object.keys(changes), [
      ...Object.keys(baseline.actions),
      ...Object.keys(standing.actions),
      ...Object.keys(postgres.actions),
    ]);
  });

  it("asks of whoever makes any of it six roles, only while something is to be made or given", () => {
    assert.deepEqual(standing.roles, [
      "roles/browser",
      "roles/artifactregistry.admin",
      "roles/iam.serviceAccountAdmin",
      "roles/storage.admin",
      "roles/cloudkms.admin",
      "roles/resourcemanager.projectIamAdmin",
    ]);
    const { authority } = standing;
    assert.deepEqual(
      [authority.id, authority.what(), authority.read(facts)],
      [
        "standingAuthority",
        "slice 4 setup authority",
        ["projects", "get-iam-policy", P],
      ],
    );
    const all = standing.roles.map((role) => ({ role, members: [O] }));
    const asked = (bindings, changing = true) =>
      authority.decide({ bindings }, { ...facts, changing });
    assert.equal(asked(all), undefined);
    for (const [index, { role }] of all.entries()) {
      const rest = all.filter((binding, other) => other != index);
      assert.deepEqual(asked(rest), ["MISSING", `lacks ${role}`]);
      // Under a condition, or another's, is not held.
      for (const instead of [
        { role, members: [O], condition: { expression: "true" } },
        { role, members: ["group:all@example.test"] },
        { role, members: [`serviceAccount:${facts.account}`] },
      ])
        assert.deepEqual(asked([...rest, instead]), [
          "MISSING",
          `lacks ${role}`,
        ]);
      assert.deepEqual(asked(rest, false), [
        "READY",
        "not needed: there is nothing to change",
      ]);
    }
  });

  it("takes an identity that is disabled or another project's for a conflict", () => {
    for (const id of ["buildIdentity", "pushIdentity"]) {
      assert.equal(decided(id, { projectId: P }), undefined);
      assert.equal(decided(id, { projectId: P, disabled: false }), undefined);
      assert.deepEqual(decided(id, { projectId: P, disabled: true }), [
        "DRIFT",
        "disabled",
      ]);
      assert.deepEqual(decided(id, { projectId: "another" }), [
        "DRIFT",
        "of another project",
      ]);
      // An answer that does not say whose it is proves nothing, whatever
      // else it says: it is neither this project's nor another's.
      for (const unsaid of [
        {},
        { projectId: null },
        { projectId: undefined, disabled: true },
        { disabled: true },
      ])
        assert.deepEqual(decided(id, unsaid), [
          "UNKNOWN",
          "the answer does not say whose project it is in",
        ]);
      // Another's that is disabled is another's first.
      assert.deepEqual(decided(id, { projectId: "another", disabled: true }), [
        "DRIFT",
        "of another project",
      ]);
      assert.equal(standing.rows[id].absent, id);
    }
  });

  it("takes a bucket for the project's own only by its number, in its region and closed to the public", () => {
    // As the Cloud Storage API has a bucket, which `--raw` asks for.
    const as = ({
      location = "US-EAST1",
      uniform = true,
      prevention = "enforced",
      owner = "123456789012",
    } = {}) => ({
      location,
      iamConfiguration: {
        ...(uniform !== null && {
          uniformBucketLevelAccess: { enabled: uniform },
        }),
        ...(prevention !== null && { publicAccessPrevention: prevention }),
      },
      ...(owner !== null && { projectNumber: owner }),
    });
    for (const id of ["sourceBucket", "secretsBucket", "rolesBucket"]) {
      assert.deepEqual(standing.rows[id].read(facts).slice(-1), ["--raw"]);
      assert.equal(decided(id, as()), undefined);
      assert.equal(decided(id, as({ location: "us-east1" })), undefined);
      assert.equal(decided(id, as({ owner: 123456789012 })), undefined);
      for (const [change, detail] of [
        [{ owner: "210987654321" }, "not this project's"],
        [{ location: "US" }, "not in us-east1"],
        [{ location: "US-EAST4" }, "not in us-east1"],
        [{ uniform: false }, "access is not uniform"],
        [{ uniform: null }, "access is not uniform"],
        [{ prevention: "inherited" }, "public access is not prevented"],
        [{ prevention: null }, "public access is not prevented"],
        [
          { location: "EU", prevention: "inherited" },
          "not in us-east1, public access is not prevented",
        ],
        [
          { owner: "210987654321", uniform: false },
          "not this project's, access is not uniform",
        ],
      ])
        assert.deepEqual(decided(id, as(change)), ["DRIFT", detail], detail);
      // An answer that does not say whose it is proves nothing: it is
      // neither this project's nor another's, whatever else it says, and
      // neither is one in the shape `--raw` was not given.
      for (const unsaid of [
        as({ owner: null }),
        as({ owner: null, location: "EU", uniform: false }),
        {
          location: "US-EAST1",
          uniform_bucket_level_access: true,
          public_access_prevention: "enforced",
          project_number: 123456789012,
        },
        {},
      ])
        assert.deepEqual(decided(id, unsaid), [
          "UNKNOWN",
          "the answer does not say whose project it is in",
        ]);
      // Without the project's number nothing is proved of whose it is.
      assert.deepEqual(decided(id, as(), { projectNumber: undefined }), [
        "UNKNOWN",
        "the project's number could not be read",
      ]);
      assert.equal(standing.rows[id].absent, id);
    }
    const name = `projects/${P}/locations/global/keyRings/secrets-bucket`;
    assert.deepEqual(decided("secretsRing", { name }), []);
    for (const wrong of [
      `projects/another/locations/global/keyRings/secrets-bucket`,
      `projects/${P}/locations/us-east1/keyRings/secrets-bucket`,
      undefined,
    ])
      assert.deepEqual(decided("secretsRing", { name: wrong }), [
        "DRIFT",
        "not this project's key ring",
      ]);
  });

  it("has each role given that is not held outright, and nothing given where a policy conflicts", () => {
    const held = (member, roles, more = {}) =>
      roles.map((role) => ({ role, members: [member], ...more }));
    const condition = { expression: "true" };
    const granted = Object.entries(standing.rows).filter(([, row]) => row.of);
    assert.deepEqual(
      granted.map(([id, row]) => [id, row.of, row.who, row.roles]),
      [
        [
          "buildRegistryWrite",
          "registry",
          "build",
          ["roles/artifactregistry.writer"],
        ],
        [
          "buildOnSourceBucket",
          "sourceBucket",
          "build",
          ["roles/storage.objectViewer"],
        ],
        [
          "buildOnSecretsBucket",
          "secretsBucket",
          "build",
          ["roles/storage.admin"],
        ],
        ["buildOnRolesBucket", "rolesBucket", "build", ["roles/storage.admin"]],
        [
          "operatorOnSecretsRing",
          "secretsRing",
          "operator",
          ["roles/cloudkms.admin", "roles/cloudkms.cryptoKeyEncrypter"],
        ],
        [
          "operatorActsAsBuild",
          "buildIdentity",
          "operator",
          ["roles/iam.serviceAccountUser"],
        ],
        [
          "operatorOnSourceBucket",
          "sourceBucket",
          "operator",
          ["roles/storage.objectAdmin"],
        ],
        [
          "operatorOnSecretsBucket",
          "secretsBucket",
          "operator",
          ["roles/storage.objectAdmin"],
        ],
        [
          "buildActsAsPush",
          "pushIdentity",
          "build",
          ["roles/iam.serviceAccountUser"],
        ],
      ],
    );
    const projectPolicy = { bindings: [] };
    for (const [id, { who, roles }] of granted) {
      const member = who == "build" ? B : O;
      const all = held(member, roles);
      const ask = (bindings) => decided(id, { bindings }, { projectPolicy });
      assert.equal(ask(all), undefined, id);
      // Nothing read, for a thing still to be made: every role is to give.
      assert.deepEqual(decided(id, undefined, { projectPolicy }), [
        "MISSING",
        `lacks ${roles.join(", ")}`,
        roles.map((role) => `${id}:${role}`),
      ]);
      for (const role of roles) {
        const rest = all.filter((binding) => binding.role != role);
        const lacks = ["MISSING", `lacks ${role}`, [`${id}:${role}`]];
        assert.deepEqual(ask(rest), lacks, id);
        // The build identity under a condition holds a role it is not to:
        // only the operator is tried so.
        if (who == "operator")
          assert.deepEqual(
            ask([...rest, ...held(member, [role], { condition })]),
            lacks,
          );
        assert.deepEqual(
          ask([...rest, ...held("group:all@example.test", [role])]),
          lacks,
        );
      }
      for (const everyone of ["allUsers", "allAuthenticatedUsers"])
        assert.deepEqual(ask([...all, ...held(everyone, ["roles/viewer"])]), [
          "DRIFT",
          "its policy is open to the public",
        ]);
      for (const more of [{}, { condition }])
        assert.deepEqual(ask([...all, ...held(B, ["roles/viewer"], more)]), [
          "DRIFT",
          "the build identity holds roles/viewer",
        ]);
      // Whatever else the operator or another holds there is left.
      assert.equal(
        ask([
          ...all,
          ...held(O, ["roles/viewer"]),
          ...held("user:x@example.test", ["roles/owner"]),
        ]),
        undefined,
      );
    }
    // Acting as the build identity may be held on the whole project.
    assert.equal(
      decided(
        "operatorActsAsBuild",
        { bindings: [] },
        {
          projectPolicy: {
            bindings: held(O, ["roles/iam.serviceAccountUser"]),
          },
        },
      ),
      undefined,
    );
    assert.deepEqual(
      decided(
        "operatorActsAsBuild",
        { bindings: [] },
        { projectPolicy: undefined },
      ),
      ["UNKNOWN", "the project's policy could not be read"],
    );

    // On the project.
    const build = standing.rows.buildProjectRoles.roles;
    assert.deepEqual(build, [
      "roles/logging.logWriter",
      "roles/run.admin",
      "roles/cloudtasks.queueAdmin",
      "roles/pubsub.admin",
      "roles/cloudscheduler.admin",
      "roles/cloudkms.admin",
    ]);
    const onProject = (bindings, more) =>
      decided("buildProjectRoles", { bindings }, more);
    assert.equal(onProject(held(B, build)), undefined);
    assert.deepEqual(onProject(held(B, build.slice(1))), [
      "MISSING",
      "lacks roles/logging.logWriter",
      ["buildProjectRoles:roles/logging.logWriter"],
    ]);
    for (const role of [
      "roles/owner",
      "roles/editor",
      "roles/run.developer",
      "roles/resourcemanager.projectIamAdmin",
      "roles/compute.loadBalancerAdmin",
    ])
      for (const more of [{}, { condition }])
        assert.deepEqual(
          onProject([...held(B, build), ...held(B, [role], more)]),
          ["DRIFT", `holds ${role}`],
        );
    // What later steps give it stands: its leave to grant, held to the one
    // role, and a load balancer's roles where config.yaml names one.
    assert.equal(
      onProject([
        ...held(B, build),
        ...held(B, ["roles/resourcemanager.projectIamAdmin"], {
          condition: grantsSqlClientOnly,
        }),
      ]),
      undefined,
    );
    assert.equal(
      onProject(
        [
          ...held(B, build),
          ...held(B, [
            "roles/compute.loadBalancerAdmin",
            "roles/certificatemanager.editor",
          ]),
        ],
        { loadBalancer: true },
      ),
      undefined,
    );
    const operator = standing.rows.operatorProjectRoles.roles;
    assert.deepEqual(operator, [
      "roles/cloudbuild.builds.editor",
      "roles/serviceusage.serviceUsageConsumer",
      "roles/logging.viewer",
      "roles/iam.serviceAccountAdmin",
      "roles/cloudquotas.viewer",
      "roles/storage.bucketViewer",
    ]);
    const mine = (bindings) => decided("operatorProjectRoles", { bindings });
    assert.equal(
      mine([...held(O, operator), ...held(O, ["roles/viewer"])]),
      undefined,
    );
    assert.deepEqual(mine(held(O, operator.slice(0, 5))), [
      "MISSING",
      "lacks roles/storage.bucketViewer",
      ["operatorProjectRoles:roles/storage.bucketViewer"],
    ]);
    for (const role of ["roles/owner", "roles/editor"])
      assert.deepEqual(mine([...held(O, operator), ...held(O, [role])]), [
        "DRIFT",
        `holds ${role}`,
      ]);
  });

  it("lets the read a deployment gives the build identity stand on the secrets and roles buckets, and neither asks for it nor gives it", () => {
    const read = "roles/storage.objectViewer";
    const admin = "roles/storage.admin";
    assert.deepEqual(grants.deploy, { bucketRead: read });
    assert.deepEqual(grants.build.sourceBucket, [grants.deploy.bucketRead]);
    const held = (member, roles, more = {}) =>
      roles.map((role) => ({ role, members: [member], ...more }));
    const condition = { expression: "true" };
    const ask = (id, bindings) => decided(id, bindings && { bindings });
    for (const id of ["buildOnSecretsBucket", "buildOnRolesBucket"]) {
      assert.deepEqual(standing.rows[id].roles, [admin], id);
      const lacks = ["MISSING", `lacks ${admin}`, [`${id}:${admin}`]];
      // Before a first deployment: what setup gives, and no more.
      assert.equal(ask(id, held(B, [admin])), undefined, id);
      // After one, under a condition or not, or both.
      for (const reads of [
        held(B, [read]),
        held(B, [read], { condition }),
        [...held(B, [read]), ...held(B, [read], { condition })],
      ]) {
        assert.equal(ask(id, [...held(B, [admin]), ...reads]), undefined, id);
        // The read is not what setup gives: only that is missing.
        assert.deepEqual(ask(id, reads), lacks, id);
        // Nothing else the build identity holds there stands with it.
        assert.deepEqual(
          ask(id, [
            ...held(B, [admin]),
            ...reads,
            ...held(B, ["roles/storage.objectAdmin"]),
          ]),
          ["DRIFT", "the build identity holds roles/storage.objectAdmin"],
          id,
        );
        for (const everyone of ["allUsers", "allAuthenticatedUsers"])
          assert.deepEqual(
            ask(id, [...held(B, [admin]), ...reads, ...held(everyone, [read])]),
            ["DRIFT", "its policy is open to the public"],
            id,
          );
      }
      assert.deepEqual(ask(id, []), lacks, id);
      assert.deepEqual(ask(id, undefined), lacks, id);
    }
    // The operator's row reads the secrets bucket's policy too.
    const stores = "roles/storage.objectAdmin";
    assert.equal(
      ask("operatorOnSecretsBucket", [
        ...held(O, [stores]),
        ...held(B, [admin, read]),
      ]),
      undefined,
    );
    assert.deepEqual(ask("operatorOnSecretsBucket", held(B, [admin, read])), [
      "MISSING",
      `lacks ${stores}`,
      [`operatorOnSecretsBucket:${stores}`],
    ]);
    // It stands nowhere else: on the source bucket it is what is held and
    // nothing is added to it, and no other policy takes it.
    for (const id of ["buildOnSourceBucket", "operatorOnSourceBucket"])
      assert.deepEqual(
        ask(id, [...held(B, [read, admin]), ...held(O, [stores])]),
        ["DRIFT", `the build identity holds ${admin}`],
        id,
      );
    for (const [id, { who, roles }] of Object.entries(standing.rows).filter(
      ([, row]) => row.of && !row.of.endsWith("Bucket"),
    ))
      for (const more of [{}, { condition }])
        assert.deepEqual(
          decided(
            id,
            {
              bindings: [
                ...held(who == "build" ? B : O, roles),
                ...held(B, [read], more),
              ],
            },
            { projectPolicy: { bindings: [] } },
          ),
          ["DRIFT", `the build identity holds ${read}`],
          id,
        );
    for (const more of [{}, { condition }])
      assert.deepEqual(
        decided("buildProjectRoles", {
          bindings: [
            ...held(B, standing.rows.buildProjectRoles.roles),
            ...held(B, [read], more),
          ],
        }),
        ["DRIFT", `holds ${read}`],
      );
    // Setup gives it once, on the source bucket, among its twenty-two.
    const given = Object.keys(standing.actions).filter((id) =>
      id.includes(":"),
    );
    assert.equal(given.length, 22);
    assert.equal(Object.keys(standing.actions).length, 28);
    assert.deepEqual(
      given.filter((id) => id.endsWith(`:${read}`)),
      [`buildOnSourceBucket:${read}`],
    );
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
