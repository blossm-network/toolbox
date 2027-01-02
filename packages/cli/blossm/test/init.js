import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import { grants, names, projectSetup } from "@blossm/gcp-project-contract";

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
const CORE_PROJECT = "example-core-development";
const CORE_REGISTRY = `${R}-docker.pkg.dev/${CORE_PROJECT}/blossm`;
const PREFIX = "development.";

// Each procedure and the name of the identity it alone runs as, which is
// made from where the procedure is.
const core = {
  "services/animals/domains/bird/event_store": "bird-event-store-b11dff",
  "services/animals/domains/bird/commands/chirp": "bird-chirp-811f26",
  "services/animals/domains/bird/command_gateway":
    "bird-command-gateway-f195ea",
  "views/stores/dashboard/view_store": "dashboard-view-store-bfda1f",
  "views/view_gateway": "view-gateway-dba548",
};
const kinds = {
  core: { network: "example.test", args: [], identities: core },
  satellite: {
    network: "satellite.test",
    args: ["--core-network", "core.test", "--core-registry", CORE_REGISTRY],
    identities: {
      ...core,
      "views/stores/dashboard/projection": "dashboard-projection-c2aae4",
      "services/base/domains/session/command_gateway":
        "session-command-gateway-339467",
      "services/base/domains/challenge/command_gateway":
        "challenge-command-gatew-1e4321",
    },
  },
};

const roots = [];
const init = (args, { existing, link } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-init-"));
  roots.push(root);
  // A link where the folder would be, to what `link` makes in the root.
  if (link) fs.symlinkSync(link(root), path.join(root, "starter"));
  // A folder already there: empty when `existing` is "", else holding it.
  if (existing != undefined) {
    fs.mkdirSync(path.join(root, "starter"));
    if (existing)
      fs.writeFileSync(path.join(root, "starter", existing), "kept");
  }
  const result = spawnSync(
    process.execPath,
    [path.join(cliDir, "blossm/bin/blossm"), "init", "starter", ...args],
    // Nothing on the PATH: init runs no other program.
    { cwd: root, encoding: "utf8", env: { PATH: "" } },
  );
  return { ...result, dir: path.join(root, "starter") };
};
// Every flag of a valid init, to change one of at a time.
const flags = (kind, changed = {}) =>
  Object.entries({
    network: kinds[kind].network,
    kind,
    project: P,
    region: R,
    "environment-prefix": PREFIX,
    ...(kind == "satellite" && {
      "core-network": "core.test",
      "core-registry": CORE_REGISTRY,
    }),
    ...changed,
  })
    .filter(([, value]) => value !== undefined)
    .flatMap(([name, value]) => [`--${name}`, value]);
const started = (kind, changed) => {
  const result = init(flags(kind, changed));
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
  const zone = `development-${network.replaceAll(".", "-")}`;
  const views = "blossm-views-postgres-password";
  return {
    ...gateway(),
    [`dns managed-zones describe ${zone} --project=${P}`]: {
      name: zone,
      dnsName: `${PREFIX}${network}.`,
      visibility: "public",
      dnssecConfig: { state: "on" },
    },
    [`dns managed-zones get-iam-policy ${zone} --project=${P}`]: policy(
      bind(builder, grants.build.zone),
    ),
    [`domains list-user-verified --project=${P}`]: [{ id: network }],
    [`sql databases describe blossm_views --instance=blossm-pg --project=${P}`]:
      { name: "blossm_views", instance: "blossm-pg", project: P },
    [`secrets describe ${views} --project=${P}`]: {
      name: `projects/${N}/secrets/${views}`,
      replication: { userManaged: { replicas: [{ location: R }] } },
      labels: { "blossm-password-state": "paired-v1" },
    },
    [`secrets versions list ${views} --project=${P}`]: [
      { name: `projects/${N}/secrets/${views}/versions/1`, state: "ENABLED" },
    ],
    [`secrets get-iam-policy ${views} --project=${P}`]: policy(
      bind(builder, grants.build.passwordSecret),
    ),
    // The core's repository, as its owner made it and granted on it.
    [`artifacts repositories describe blossm --location=${R} --project=${CORE_PROJECT}`]:
      {
        name: `projects/${CORE_PROJECT}/locations/${R}/repositories/blossm`,
        format: "DOCKER",
      },
    [`artifacts repositories get-iam-policy blossm --location=${R} --project=${CORE_PROJECT}`]:
      policy(bind(builder, grants.build.coreRepository)),
  };
};

// The rows a ready project leaves neither READY nor a person's to confirm,
// nor the first deployment's to make: it has not been deployed to.
const undecided = async (dir, at, network) => {
  const { rows } = await check({
    target: at,
    env: "development",
    cwd: dir,
    account: OPERATOR,
    run: stand(project(network)).run,
  });
  return rows
    .filter(
      ({ status }) => !["READY", "EXTERNAL", "WILL CREATE"].includes(status),
    )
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

      it("writes the same config.yaml from the README's own command", () => {
        const readme = fs.readFileSync(
          path.join(cliDir, "../../README.md"),
          "utf8",
        );
        const [, command] = readme.match(
          new RegExp(
            `<!-- owner-excerpt:start init-${kind} -->\\n\`\`\`sh\\n"\\$\\(npm root\\)/\\.bin/blossm" init my-network (.*)\\n\`\`\`\\n<!-- owner-excerpt:end init-${kind} -->`,
          ),
        );
        const result = init(command.split(" "));
        assert.equal(result.status, 0, result.stderr);
        assert.equal(
          fs.readFileSync(path.join(result.dir, "config.yaml"), "utf8"),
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
          // Attached to nothing: init writes no switch of the cache.
          assert.equal(own.run.redis, false);
          assert.equal(own.run.ingress, "all");
          if (/_store$/.test(at))
            assert.equal(
              own.postgres.cloudSqlInstance,
              `${P}:${R}:blossm-pg`,
              at,
            );
        }
      });

      it("leaves every choice of project setup empty, under the keys setup reads", () => {
        const { projectSetup: written } = yaml.parse(
          fs.readFileSync(path.join(dir, "config.yaml"), "utf8"),
        ).vendors.cloud.gcp;
        assert.deepEqual(Object.keys(written), ["development"]);
        assert.deepEqual(projectSetup(written.development), {
          cloudSql: {
            cpu: null,
            memory: null,
            availability: null,
            storageSize: null,
            backupStartTime: null,
          },
        });
        // What the project is under and who pays are never written: they
        // are given to the commands that compare them.
        assert.deepEqual(Object.keys(written.development), ["cloudSql"]);
        const text = fs.readFileSync(path.join(dir, "config.yaml"), "utf8");
        assert(!/parent:|billingAccount|secret,/i.test(text));
        assert.match(
          text,
          /# What the project is under and the account that pays for it are\n +# given to `"\$\(npm root\)\/\.bin\/blossm" project check` and\n +# `"\$\(npm root\)\/\.bin\/blossm" project setup` when they are run,\n +# with --parent and --billing-account, and are not written here\./,
        );
        // Each is written, not left for the reader to supply.
        assert.deepEqual(Object.keys(written.development.cloudSql), [
          "cpu",
          "memory",
          "availability",
          "storageSize",
          "backupStartTime",
        ]);
      });

      // What init cannot know and leaves empty: the project's number, and
      // for a satellite the root of the key its core gives it.
      const number = `MISSING project ${P}: config.yaml's computeUrlIds.development is not written`;
      const nodeKey =
        "MISSING core node key: config.yaml names none: dependencies.<core-network>.keys.development";

      it("leaves the check nothing undecided but the placeholders it could not fill", async () => {
        for (const at of Object.keys(identities))
          assert.deepEqual(
            (await undecided(dir, at, network)).sort(),
            [number, ...(kind == "satellite" ? [nodeKey] : [])].sort(),
            at,
          );
      });

      it("leaves the check nothing MISSING, in DRIFT or UNKNOWN once those are filled in", async () => {
        const file = path.join(dir, "config.yaml");
        const config = yaml.parse(fs.readFileSync(file, "utf8"));
        assert.equal(config.vendors.cloud.gcp.computeUrlIds.development, null);
        config.vendors.cloud.gcp.computeUrlIds.development = N;
        if (kind == "satellite") {
          const key = config.dependencies["core.test"].keys.development;
          assert.deepEqual(key, { root: null, secretName: "core-node-key" });
          key.root = "some-root";
        }
        fs.writeFileSync(file, yaml.stringify(config));
        for (const at of Object.keys(identities))
          assert.deepEqual(await undecided(dir, at, network), [], at);
      });
    });

  it("gives a core no core to name, no forwarding gateway and no projection it could not deploy", () => {
    const dir = started("core");
    const config = yaml.parse(
      fs.readFileSync(path.join(dir, "config.yaml"), "utf8"),
    );
    assert(!("core" in config) && !("dependencies" in config));
    assert(!fs.existsSync(path.join(dir, "services/base")));
    assert(!fs.existsSync(path.join(dir, "views/stores/dashboard/projection")));
    assert(fs.existsSync(path.join(dir, "views/README.md")));
  });

  it("forwards a satellite's session and challenge routes to its core, each as protected as the core's", () => {
    const dir = started("satellite");
    const read = (at) =>
      yaml.parse(fs.readFileSync(path.join(dir, at), "utf8"));
    assert.deepEqual(read("config.yaml").core, {
      network: "core.test",
      registries: { development: CORE_REGISTRY },
    });
    const to = { service: "core", network: "$core" };
    assert.deepEqual(
      read("services/base/domains/session/command_gateway/blossm.yaml")
        .commands,
      [
        { name: "start", protection: "context", ...to },
        { name: "save", privileges: "none", ...to },
        { name: "change-scene", protection: "context", ...to },
        { name: "terminate", protection: "context", ...to },
      ],
    );
    assert.deepEqual(
      read("services/base/domains/challenge/command_gateway/blossm.yaml")
        .commands,
      [{ name: "answer", protection: "none", key: "challenge", ...to }],
    );
  });

  it("writes the environment and the prefix asked for, and only those", () => {
    const dir = started("core", {
      env: "production",
      "environment-prefix": "",
    });
    const config = yaml.parse(
      fs.readFileSync(path.join(dir, "config.yaml"), "utf8"),
    );
    assert.equal(config.defaultEnv, "production");
    assert.deepEqual(config.environmentPrefixes, { production: "" });
    assert.equal(config.vendors.cloud.gcp.dnsZones.production, "example-test");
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

  // A procedure added later is named as the starter's are.
  describe("a procedure scaffolded into the workspace", function () {
    // Each test starts the CLI as a process, several times over; the default
    // two seconds is not enough on a busy machine.
    this.timeout(20000);
    const scaffold = (cwd, kind, name) =>
      spawnSync(
        process.execPath,
        [path.join(cliDir, "blossm/bin/blossm"), kind, "init", name].flat(),
        { cwd, encoding: "utf8", env: { PATH: "" } },
      );
    for (const kind of [
      "command",
      "fact",
      "job",
      "event-store",
      "projection",
      "view-store",
      "view-composite",
      "command-gateway",
      "fact-gateway",
      "view-gateway",
    ])
      it(`names a new ${kind}'s own runtime identity in each of the workspace's environments`, () => {
        const dir = started("core");
        const file = path.join(dir, "config.yaml");
        const config = yaml.parse(fs.readFileSync(file, "utf8"));
        config.vendors.cloud.gcp.projects.production = "example-network";
        fs.writeFileSync(file, yaml.stringify(config));
        const result = scaffold(path.join(dir, "services"), kind, "added");
        assert.equal(result.status, 0, result.stderr);
        const template = fs.readFileSync(
          path.join(
            cliDir,
            "blossm/src",
            kind.replace("-", "_"),
            "init/template/blossm.yaml",
          ),
          "utf8",
        );
        const name = names.runtimeIdentity("services/added");
        assert.match(name, /^added-[0-9a-f]{6}$/);
        assert.equal(
          fs.readFileSync(path.join(dir, "services/added/blossm.yaml"), "utf8"),
          `${template}
# The identity this procedure alone runs as. Its first deployment makes it.
runtimeServiceAccounts:
  development: ${name}@${P}.iam.gserviceaccount.com
  production: ${name}@example-network.iam.gserviceaccount.com
`,
        );
      });

    it("names an identity Google takes for a folder that starts with a digit, or has no letter", () => {
      const dir = started("core");
      for (const [folder, name] of [
        ["1bird", "p-1bird-11e506"],
        ["---", names.runtimeIdentity("services/---")],
      ]) {
        // A folder that starts with a dash is typed as a path, or it would
        // be read as a flag.
        const result = scaffold(
          path.join(dir, "services"),
          "command",
          `./${folder}`,
        );
        assert.equal(result.status, 0, result.stderr);
        assert.match(name, /^p-/);
        const at = `services/${folder}`;
        assert.deepEqual(
          yaml.parse(fs.readFileSync(path.join(dir, at, "blossm.yaml"), "utf8"))
            .runtimeServiceAccounts,
          { development: `${name}@${P}.iam.gserviceaccount.com` },
        );
        // And a deployment takes it.
        assert.equal(
          load({ target: at, env: "development", cwd: dir }).procedures[0].run
            .serviceAccount,
          `${name}@${P}.iam.gserviceaccount.com`,
        );
      }
    });

    it("is refused outside a workspace, and nothing is written", () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-init-"));
      roots.push(root);
      const result = scaffold(root, "command", "added");
      assert.equal(result.status, 1);
      assert.match(result.stderr, /No config\.yaml that names a project/);
      assert.deepEqual(fs.readdirSync(root), []);
    });

    it("refuses a folder that holds anything, and leaves it as it was", () => {
      const dir = started("core");
      const at = path.join(dir, "services/added");
      fs.mkdirSync(at);
      fs.writeFileSync(path.join(at, "blossm.yaml"), "kept");
      const result = scaffold(path.join(dir, "services"), "command", "added");
      assert.equal(result.status, 1, result.stdout);
      assert.match(
        result.stderr,
        /added is already there and is not an empty folder: init writes only into a new or empty folder, and wrote nothing\./,
      );
      assert.deepEqual(fs.readdirSync(at), ["blossm.yaml"]);
      assert.equal(
        fs.readFileSync(path.join(at, "blossm.yaml"), "utf8"),
        "kept",
      );
    });

    it("refuses a flag it does not have, and nothing is written", () => {
      const dir = started("core");
      const result = scaffold(path.join(dir, "services"), "command", [
        "added",
        "--typo=value",
      ]);
      assert.equal(result.status, 1, result.stdout);
      assert.match(
        result.stderr,
        /unknown or unexpected option: --typo error\n/,
      );
      assert.doesNotMatch(result.stderr, /value/);
      assert(!fs.existsSync(path.join(dir, "services/added")));
    });

    it("has no template that names a database library", () => {
      for (const file of fs.globSync("**/template*/**/blossm.yaml", {
        cwd: path.join(cliDir, "blossm/src"),
      }))
        assert.doesNotMatch(
          fs.readFileSync(path.join(cliDir, "blossm/src", file), "utf8"),
          /mongoose|mongo-esque/i,
          file,
        );
    });
  });

  it("refuses a folder that holds anything, and leaves it as it was", () => {
    const result = init(flags("core"), { existing: "mine.txt" });
    assert.equal(result.status, 1, result.stdout);
    assert.match(
      result.stderr,
      /starter is already there and is not an empty folder: init writes only into a new or empty folder, and wrote nothing\./,
    );
    assert.deepEqual(fs.readdirSync(result.dir), ["mine.txt"]);
    assert.equal(
      fs.readFileSync(path.join(result.dir, "mine.txt"), "utf8"),
      "kept",
    );
  });

  for (const [what, target] of [
    ["an empty folder", (root) => fs.mkdirSync(path.join(root, "elsewhere"))],
    [
      "a file",
      (root) => fs.writeFileSync(path.join(root, "elsewhere"), "kept"),
    ],
    ["nothing", () => {}],
  ])
    it(`refuses a link to ${what}, and writes nothing through it`, () => {
      const result = init(flags("core"), {
        link: (root) => {
          target(root);
          return path.join(root, "elsewhere");
        },
      });
      assert.equal(result.status, 1, result.stdout);
      assert.match(
        result.stderr,
        /starter is already there and is not an empty folder: init writes only into a new or empty folder, and wrote nothing\./,
      );
      const root = path.dirname(result.dir);
      assert(fs.lstatSync(result.dir).isSymbolicLink());
      assert.deepEqual(
        fs.readdirSync(root).sort(),
        what == "nothing" ? ["starter"] : ["elsewhere", "starter"],
      );
      if (what == "an empty folder")
        assert.deepEqual(fs.readdirSync(path.join(root, "elsewhere")), []);
      if (what == "a file")
        assert.equal(
          fs.readFileSync(path.join(root, "elsewhere"), "utf8"),
          "kept",
        );
    });

  it("writes into an empty folder that is already there", () => {
    const result = init(flags("core"), { existing: "" });
    assert.equal(result.status, 0, result.stderr);
    assert(fs.existsSync(path.join(result.dir, "config.yaml")));
  });

  it("refuses a flag it does not have, writes nothing and removes nothing", () => {
    const fresh = init([...flags("core"), "--typo", "value"]);
    assert.equal(fresh.status, 1, fresh.stdout);
    assert.match(fresh.stderr, /unknown or unexpected option: --typo error\n/);
    assert(!fs.existsSync(fresh.dir));
  });

  // Each is refused before the target is looked at: nothing is written, and
  // a folder already there is left as it was.
  const long = "a".repeat(30);
  for (const [name, kind, changed, message] of [
    [
      "no environment prefix",
      "core",
      { "environment-prefix": undefined },
      /environment-prefix/,
    ],
    [
      "a prefix that does not end with a dot",
      "core",
      { "environment-prefix": "development" },
      /--environment-prefix must be/,
    ],
    [
      "a network that is not a domain name",
      "core",
      { network: "example" },
      /--network must be a domain name/,
    ],
    [
      "a network in upper case",
      "core",
      { network: "Example.test" },
      /--network must be a domain name/,
    ],
    [
      "a network with a path",
      "core",
      { network: "example.test/x" },
      /--network must be a domain name/,
    ],
    [
      "a project that is not a project id",
      "core",
      { project: "Example_Project" },
      /--project must be a Google Cloud project id/,
    ],
    [
      "a project id that is too long",
      "core",
      { project: `p${long}` },
      /--project must be a Google Cloud project id/,
    ],
    [
      "a region that is not one",
      "core",
      { region: "us-east1-b" },
      /--region must be a Google Cloud region/,
    ],
    [
      "a network whose zone would start with a digit",
      "core",
      { network: "1example.test", "environment-prefix": "" },
      /The DNS zone these give, 1example-test, is not a name it can have/,
    ],
    [
      "a network whose zone would be too long",
      "core",
      { network: `${long}.${long}.test` },
      /The DNS zone these give/,
    ],
    [
      "a core given a core",
      "core",
      { "core-network": "core.test" },
      /are for --kind satellite/,
    ],
    [
      "a satellite with no core network",
      "satellite",
      { "core-network": undefined },
      /A satellite names its core/,
    ],
    [
      "a satellite with no core registry",
      "satellite",
      { "core-registry": undefined },
      /A satellite names its core/,
    ],
    [
      "a satellite that is its own core",
      "satellite",
      { "core-network": "satellite.test" },
      /--core-network is this network/,
    ],
    [
      "a core network that is not a domain name",
      "satellite",
      { "core-network": "core" },
      /--core-network must be a domain name/,
    ],
    [
      "a core registry that is not Artifact Registry",
      "satellite",
      { "core-registry": `us.gcr.io/${CORE_PROJECT}` },
      /--core-registry must be <region>-docker\.pkg\.dev\/<project>\/blossm/,
    ],
    [
      "a core registry under another repository",
      "satellite",
      { "core-registry": `${R}-docker.pkg.dev/${CORE_PROJECT}/images` },
      /--core-registry must be/,
    ],
    [
      "a core registry with an image on it",
      "satellite",
      { "core-registry": `${CORE_REGISTRY}/image` },
      /--core-registry must be/,
    ],
    [
      "a core registry with no region",
      "satellite",
      { "core-registry": `us-docker.pkg.dev/${CORE_PROJECT}/blossm` },
      /--core-registry must be/,
    ],
    [
      "a satellite whose core registry is in its own project",
      "satellite",
      { "core-registry": `${R}-docker.pkg.dev/${P}/blossm` },
      /--core-registry is a repository of --project: a satellite's core is in another project\./,
    ],
  ])
    it(`refuses ${name}, writes nothing and removes nothing`, () => {
      const fresh = init(flags(kind, changed));
      assert.equal(fresh.status, 1, fresh.stdout);
      assert.match(fresh.stderr, message);
      assert(!fs.existsSync(fresh.dir));
      const existing = init(flags(kind, changed), { existing: "mine.txt" });
      assert.equal(existing.status, 1);
      assert.match(existing.stderr, message);
      assert.deepEqual(fs.readdirSync(existing.dir), ["mine.txt"]);
      assert.equal(
        fs.readFileSync(path.join(existing.dir, "mine.txt"), "utf8"),
        "kept",
      );
    });
});
