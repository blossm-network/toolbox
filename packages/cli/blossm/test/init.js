import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import { grants } from "@blossm/gcp-project-contract";

import { check } from "../src/project/check/index.js";
import load from "../src/project/load.js";
import { cliDir } from "./load.js";
import {
  N,
  OPERATOR,
  P,
  R,
  bind,
  builder,
  gateway,
  policy,
  stand,
} from "./project_check_stand_in.js";

// Runs the real `blossm init` into a temporary directory for a network that
// is its own core and for one built around another's, and holds what it
// writes to two things: the exact files, and `blossm project check`, whose
// loader must accept the workspace and whose rows must all be decided from
// it. gcloud is stood in for, as in the check's own tests.
const fixtures = path.join(cliDir, "blossm/test/fixtures/init");
const templates = path.join(cliDir, "blossm/src/init");
const CORE_REGISTRY = `${R}-docker.pkg.dev/core-project/blossm`;

const kinds = {
  core: {
    network: "example.network",
    args: [],
    identities: {
      "services/animals/domains/bird/event_store": "blossm-bird",
      "services/animals/domains/bird/commands/chirp": "blossm-bird-chirp",
      "services/animals/domains/bird/command_gateway": "blossm-bird-gateway",
      "views/stores/dashboard/view_store": "blossm-dashboard",
      "views/stores/dashboard/projection": "blossm-dashboard-projection",
      "views/view_gateway": "blossm-view-gateway",
    },
  },
  satellite: {
    network: "satellite.network",
    args: ["--core-network", "core.network", "--core-registry", CORE_REGISTRY],
  },
};
kinds.satellite.identities = {
  ...kinds.core.identities,
  "services/base/domains/session/command_gateway": "blossm-session-gateway",
  "services/base/domains/challenge/command_gateway": "blossm-challenge-gateway",
};

const roots = [];
const init = (args) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-init-"));
  roots.push(root);
  const result = spawnSync(
    process.execPath,
    [path.join(cliDir, "blossm/bin/blossm"), "init", "starter", ...args],
    // Nothing on the PATH: init runs no other program.
    { cwd: root, encoding: "utf8", env: { PATH: "" } },
  );
  return { ...result, dir: path.join(root, "starter") };
};
const started = (kind, { env = [] } = {}) => {
  const { network, args } = kinds[kind];
  const result = init([
    "--network",
    network,
    "--kind",
    kind,
    "--project",
    P,
    "--region",
    R,
    ...env,
    ...args,
  ]);
  assert.equal(result.status, 0, result.stderr);
  return result.dir;
};
const procedureDirs = (dir) =>
  fs
    .globSync("**/blossm.yaml", { cwd: dir })
    .map((file) => path.dirname(file))
    .sort();

// A project that holds everything the starter's procedures ask for: the
// check tests' ready project, with the names init gives a zone and the
// views' database and password, and the core's registry.
const project = (network) => {
  const zone = `dev-${network.replaceAll(".", "-")}`;
  const views = "blossm-views-postgres-password";
  return {
    ...gateway(),
    [`dns managed-zones describe ${zone} --project=${P}`]: {
      dnsName: `dev.${network}.`,
      visibility: "public",
      dnssecConfig: { state: "on" },
    },
    [`dns managed-zones get-iam-policy ${zone} --project=${P}`]: policy(
      bind(builder, grants.build.zone),
    ),
    [`domains list-user-verified --project=${P}`]: [{ id: network }],
    [`sql databases describe blossm_views --instance=blossm-pg --project=${P}`]:
      { name: "blossm_views" },
    [`secrets describe ${views} --project=${P}`]: {
      replication: { userManaged: { replicas: [{ location: R }] } },
    },
    [`secrets versions describe 1 --secret=${views} --project=${P}`]: {
      state: "ENABLED",
    },
    [`secrets get-iam-policy ${views} --project=${P}`]: policy(
      bind(builder, grants.build.passwordSecret),
    ),
    [`artifacts repositories get-iam-policy blossm --location=${R} --project=core-project`]:
      policy(bind(builder, grants.build.coreRepository)),
  };
};

// The rows a ready project leaves neither READY nor a person's to confirm.
const undecided = async (dir, at, network) => {
  const { rows } = await check({
    target: at,
    env: "development",
    cwd: dir,
    account: OPERATOR,
    run: stand(project(network)).run,
  });
  return rows
    .filter(({ status }) => !["READY", "EXTERNAL"].includes(status))
    .map(({ status, what, detail }) => `${status} ${what}: ${detail}`);
};

describe("blossm init", () => {
  after(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  for (const [kind, { network, identities }] of Object.entries(kinds))
    describe(`for a ${kind}`, () => {
      let dir;
      before(() => {
        dir = started(kind);
      });

      it("writes exactly the config.yaml of the current profile", () => {
        assert.equal(
          fs.readFileSync(path.join(dir, "config.yaml"), "utf8"),
          fs.readFileSync(path.join(fixtures, kind, "config.yaml"), "utf8"),
        );
      });

      it("writes each procedure as its template, with a runtime identity of its own", () => {
        assert.deepEqual(procedureDirs(dir), Object.keys(identities).sort());
        for (const [at, name] of Object.entries(identities))
          assert.equal(
            fs.readFileSync(path.join(dir, at, "blossm.yaml"), "utf8"),
            `${fs.readFileSync(
              path.join(
                templates,
                at.replace(/^(services|views)/, "template_$1"),
                "blossm.yaml",
              ),
              "utf8",
            )}
# The identity this procedure alone runs as. Its first deployment makes it.
runtimeServiceAccounts:
  development: ${name}@${P}.iam.gserviceaccount.com
`,
            at,
          );
        // No two share an identity, and config.yaml names none for them all.
        assert.equal(
          new Set(Object.values(identities)).size,
          Object.keys(identities).length,
        );
        const config = yaml.parse(
          fs.readFileSync(path.join(dir, "config.yaml"), "utf8"),
        );
        assert(!("runtimeServiceAccounts" in config.vendors.cloud.gcp));
      });

      it("is accepted by the project check's loader, for every procedure", () => {
        for (const [at, name] of Object.entries(identities)) {
          const loaded = load({ target: at, env: "development", cwd: dir });
          assert.equal(loaded.project, P);
          assert.equal(loaded.region, R);
          assert.equal(loaded.registry, `${R}-docker.pkg.dev/${P}/blossm`);
          assert.equal(
            loaded.build,
            `blossm-build@${P}.iam.gserviceaccount.com`,
          );
          const [own] = loaded.procedures;
          assert.equal(own.at, at);
          assert.equal(
            own.run.serviceAccount,
            `${name}@${P}.iam.gserviceaccount.com`,
          );
          // Stated as none, which is not the same as not stated.
          assert.equal(own.run.vpcConnector, null);
          assert.equal(own.run.ingress, "all");
          if (/_store$/.test(at))
            assert.equal(
              own.postgres.cloudSqlInstance,
              `${P}:${R}:blossm-pg`,
              at,
            );
        }
      });

      // What init cannot know and leaves empty: the project's number, and
      // for a satellite the root of the key its core gives it. A core's
      // projection also pushes each update through the core's own services,
      // which the starter does not hold.
      const number = `DRIFT project ${P}: its number is not config.yaml's computeUrlIds.development`;
      const nodeKey =
        "MISSING core node key: config.yaml names none: dependencies.core.network.keys.development";
      const calls = {
        "views/stores/dashboard/projection": [
          "UNKNOWN procedures it calls: not in this workspace, so not checked for: command push updates system, fact principals group core",
        ],
      };
      const beyond = (at) => (kind == "core" && calls[at]) || [];

      it("leaves the check nothing undecided but the placeholders it could not fill", async () => {
        for (const at of Object.keys(identities))
          assert.deepEqual(
            (await undecided(dir, at, network)).sort(),
            [
              number,
              ...beyond(at),
              ...(kind == "satellite" ? [nodeKey] : []),
            ].sort(),
            at,
          );
      });

      it("leaves the check nothing undecided once those are filled in", async () => {
        const file = path.join(dir, "config.yaml");
        const config = yaml.parse(fs.readFileSync(file, "utf8"));
        assert.equal(config.vendors.cloud.gcp.computeUrlIds.development, null);
        config.vendors.cloud.gcp.computeUrlIds.development = N;
        if (kind == "satellite") {
          const key = config.dependencies["core.network"].keys.development;
          assert.deepEqual(key, { root: null, secretName: "core-node-key" });
          key.root = "some-root";
        }
        fs.writeFileSync(file, yaml.stringify(config));
        for (const at of Object.keys(identities))
          assert.deepEqual(await undecided(dir, at, network), beyond(at), at);
      });
    });

  it("leaves a core without a core to name, and a satellite's answer route forwarded to its core", () => {
    const read = (kind, at) =>
      yaml.parse(fs.readFileSync(path.join(started(kind), at), "utf8"));
    const core = read("core", "config.yaml");
    assert(!("core" in core) && !("dependencies" in core));
    const satellite = read("satellite", "config.yaml");
    assert.deepEqual(satellite.core, {
      network: "core.network",
      registries: { development: CORE_REGISTRY },
    });
    assert.deepEqual(
      read(
        "satellite",
        "services/base/domains/challenge/command_gateway/blossm.yaml",
      ).commands,
      [
        {
          name: "answer",
          protection: "none",
          key: "challenge",
          service: "core",
          network: "$core",
        },
      ],
    );
  });

  it("writes the environment asked for, and only that one", () => {
    const dir = started("core", { env: ["--env", "production"] });
    const config = yaml.parse(
      fs.readFileSync(path.join(dir, "config.yaml"), "utf8"),
    );
    assert.equal(config.defaultEnv, "production");
    assert.deepEqual(config.environmentPrefixes, { production: "" });
    assert.equal(config.vendors.cloud.gcp.dnsZone, "example-network");
    assert.deepEqual(config.vendors.cloud.gcp.projects, { production: P });
    for (const at of procedureDirs(dir))
      assert.deepEqual(
        Object.keys(
          load({ target: at, env: "production", cwd: dir }).procedures[0]
            .procedure.runtimeServiceAccounts,
        ),
        ["production"],
      );
  });

  it("refuses a satellite that names no core, and writes nothing", () => {
    for (const args of [
      [],
      ["--core-network", "core.network"],
      ["--core-registry", CORE_REGISTRY],
    ]) {
      const result = init([
        "--network",
        "satellite.network",
        "--kind",
        "satellite",
        "--project",
        P,
        "--region",
        R,
        ...args,
      ]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /A satellite names its core/);
      assert(!fs.existsSync(result.dir));
    }
  });
});
