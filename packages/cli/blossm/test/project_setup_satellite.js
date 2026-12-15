import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import yaml from "yaml";

import { apis, changes, changesFor } from "@blossm/gcp-project-contract";

import { Refusal } from "../src/project/load.js";
import mutator from "../src/project/setup/gcloud.js";
import { flags, setup } from "../src/project/setup/index.js";
import { cliDir } from "./load.js";
import { PARENT, denied, failure } from "./project_check_stand_in.js";
import {
  BILLING,
  BUILD,
  CORE,
  CORE_DESCRIBED,
  CORE_GRANT,
  CORE_POLICY,
  CORE_R,
  CHOSEN,
  LEAK,
  N,
  OPERATOR,
  P,
  R,
  SOURCE,
  attachable,
  attached,
  builder,
  coreBuilder,
  gcloud,
  made,
  member,
  settled,
  silent,
} from "./project_setup_stand_in.js";

// `blossm project setup` for a network built around another's core: the
// one role it gives in the core's project, and only when it is told that
// project. gcloud is stood in for by a made-up project beside a made-up
// core. No test runs gcloud: every one hands setup the stand-in, and while
// this file runs the first `gcloud` on the PATH is one that only writes
// down that it was reached, which the last test holds to never having
// happened. Nothing is given anywhere but in the stand-in.
const bin = path.join(cliDir, "blossm/bin/blossm");
const store = "services/animals/domains/bird/event_store";
const READER = "roles/artifactregistry.reader";
const ADMIN = "roles/artifactregistry.admin";
const REPOSITORY = "core repository";
const READS = "build identity reads the core registry";
const AUTHORITY = "slice 8 setup authority";
const ID = "satellite:coreRegistryRead";
const NOT_READ = "not read until the core repository is READY";
// What config.yaml names for the key, which nothing here may say.
const ROOT = "Sentinel-Root";
const SECRET = "sentinel-secret-name";
// The one change, as it is run and as a plan says it.
const GRANT = [
  ...["artifacts", "repositories", "add-iam-policy-binding", "blossm"],
  `--location=${CORE_R}`,
  `--project=${CORE}`,
  `--member=serviceAccount:${BUILD}`,
  `--role=${READER}`,
  "--condition=None",
  `--account=${OPERATOR}`,
  "--format=none",
];
const PLANNED = `gcloud artifacts repositories add-iam-policy-binding blossm --location=<core-location> --project=<core-project> --member=<satellite-build-member> --role=${READER} --condition=None --account=<selected-account> --format=none`;
const DOES = `give the build identity ${READER} on the core repository`;

const made_ = [];
const temporary = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made_.push(dir);
  return dir;
};
// The workspaces, as init writes them for a satellite and for a core, with
// no store kept in PostgreSQL and the project's number written.
const starters = {};
const workspace = ({ kind = "satellite", change = () => {} } = {}) => {
  const dir = temporary("blossm-project-satellite-");
  fs.cpSync(starters[kind], dir, { recursive: true });
  const file = path.join(dir, "config.yaml");
  const config = yaml.parse(
    fs
      .readFileSync(file, "utf8")
      .replace("  eventStore: postgres", "  eventStore: mongodb")
      .replace("  viewStore: postgres", "  viewStore: mongodb"),
  );
  config.vendors.cloud.gcp.computeUrlIds.development = Number(N);
  if (kind == "satellite")
    config.dependencies["core.test"].keys.development = {
      root: ROOT,
      secretName: SECRET,
    };
  change(config);
  fs.writeFileSync(file, yaml.stringify(config));
  return dir;
};
// Every file of a workspace, with what it holds.
const files = (dir) =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [path.relative(dir, file), fs.readFileSync(file, "utf8")]),
  );

// A project that holds everything setup sees to for the workspace above.
const based = () =>
  settled({
    ...made(),
    apis: [...apis.baseline],
    repositories: { [`${R}/blossm`]: { format: "DOCKER", bindings: [] } },
  });
// The core's repository with one more binding, or one taken out.
const holding = (state, ...bindings) => {
  state.core.bindings.push(...bindings);
  return state;
};
const without = (state, role) => {
  state.core.bindings = state.core.bindings.filter(
    (binding) => binding.role != role,
  );
  return state;
};

// Everything setup said, in any test, to look through for what it must not.
const said = [];
// Every project any test ran it against, for commands of the core's
// project the stand-in did not know.
const states = [];
const reading = (line) => / (describe|list|get-iam-policy)( |$)/.test(line);
const ran = async (state, { cwd = workspace(), ...options } = {}) => {
  states.push(state);
  const stand = gcloud(state);
  const logs = [];
  const result = await setup({
    target: store,
    env: "development",
    project: P,
    account: OPERATOR,
    parent: PARENT,
    billingAccount: BILLING,
    cwd,
    run: stand.run,
    sleep: async () => {},
    log: (line) => logs.push(line),
    ...options,
  }).finally(() => said.push(...logs));
  said.push(result.text, JSON.stringify(result.rows));
  const lines = stand.ran.map((args) => args.join(" "));
  return {
    ...result,
    ...stand,
    cwd,
    // Every command of the core's project, in the order it was run.
    core: lines.filter((line) => line.includes(CORE)),
    by: Object.fromEntries(result.rows.map((row) => [row.what, row])),
    statuses: Object.fromEntries(
      result.rows.map(({ what, status }) => [what, status]),
    ),
  };
};
const told = { coreProject: CORE };
const planned = (state, options) => ran(state, { ...told, ...options });
const applied = (state, options) =>
  ran(state, { ...told, apply: true, adopt: P, adoptCore: CORE, ...options });
const read = (line) => `${line} --format=json --account=${OPERATOR}`;
const slice8 = ({ by }) =>
  Object.fromEntries(
    [REPOSITORY, READS, AUTHORITY]
      .filter((what) => by[what])
      .map((what) => [what, [by[what].status, by[what].detail]]),
  );

describe("blossm project setup, for a network built around another's core", () => {
  let reached_, path_;
  before(function () {
    this.timeout(30000);
    const guard = temporary("blossm-no-gcloud-");
    reached_ = path.join(guard, "reached");
    fs.writeFileSync(
      path.join(guard, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${reached_}"\nexit 1\n`,
      { mode: 0o755 },
    );
    path_ = process.env.PATH;
    process.env.PATH = `${guard}${path.delimiter}${path_}`;

    for (const [kind, args] of [
      ["core", ["--network", "example.test", "--kind", "core"]],
      [
        "satellite",
        [
          ...["--network", "satellite.test", "--kind", "satellite"],
          ...["--core-network", "core.test"],
          ...["--core-registry", `${CORE_R}-docker.pkg.dev/${CORE}/blossm`],
        ],
      ],
    ]) {
      const root = temporary("blossm-project-satellite-init-");
      const result = spawnSync(
        process.execPath,
        [
          ...[bin, "init", "starter", ...args],
          ...["--project", P, "--region", R],
          ...["--environment-prefix", "development."],
        ],
        { cwd: root, encoding: "utf8", env: { PATH: "" } },
      );
      assert.equal(result.status, 0, result.stderr);
      starters[kind] = path.join(root, "starter");
    }
  });
  after(function () {
    this.timeout(60000);
    process.env.PATH = path_;
    for (const dir of made_) fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("without the core's project named", () => {
    it("reads and changes nothing of the core, plans nothing for it and has no row of it", async () => {
      for (const state of [
        attachable(based()),
        attached(based()),
        based(),
        // A core whose policy would conflict is still none of its concern.
        holding(attachable(based()), { role: READER, members: ["allUsers"] }),
      ]) {
        const kept = JSON.stringify(state);
        for (const options of [{}, { apply: true, adopt: P }]) {
          const result = await ran(state, options);
          assert.equal(result.code, 0, result.text);
          assert.deepEqual(result.core, []);
          assert.deepEqual(result.changes(), []);
          assert.deepEqual(slice8(result), {});
          assert(
            !result.rows.some(({ id }) => `${id}`.startsWith("satellite")),
          );
          assert(!result.text.includes("core"));
          assert.equal(JSON.stringify(state), kept);
        }
      }
    });
  });

  describe("what it refuses before reading anything", () => {
    const WRONG = "sentinel-wrong-project";
    const refused = async (options, message, cwd) => {
      const state = attachable(based());
      const kept = JSON.stringify(state);
      const stand = gcloud(state);
      await assert.rejects(
        setup({
          target: store,
          env: "development",
          project: P,
          account: OPERATOR,
          parent: PARENT,
          billingAccount: BILLING,
          cwd: cwd ?? workspace(),
          run: stand.run,
          ...options,
        }),
        (error) => {
          said.push(error.message);
          return (
            error instanceof Refusal &&
            message.test(error.message) &&
            // What was given is never said back.
            ![WRONG, CORE, "Sentinel"].some((never) =>
              error.message.includes(never),
            )
          );
        },
        `${message}`,
      );
      assert.deepEqual(stand.ran, []);
      assert.equal(JSON.stringify(state), kept);
    };
    const apply = { apply: true, adopt: P };

    it("a core's project given twice, or one that is no project id", async () => {
      await refused(
        { coreProject: [CORE, CORE] },
        /^--core-project is given once\.$/,
      );
      await refused(
        { ...apply, coreProject: CORE, adoptCore: [CORE, CORE] },
        /^--adopt-core is given once\.$/,
      );
      for (const coreProject of ["", "Sentinel_Project", `projects/${CORE}`])
        await refused(
          { coreProject },
          /^--core-project must be a Google Cloud project id\.$/,
        );
      await refused(
        { ...apply, coreProject: CORE, adoptCore: "Sentinel_Project" },
        /^--adopt-core must be a Google Cloud project id\.$/,
      );
    });

    it("--adopt-core with a plan or with no core named, and an apply with a core that is not named again, exactly", async () => {
      for (const options of [
        { coreProject: CORE, adoptCore: CORE },
        { plan: true, coreProject: CORE, adoptCore: CORE },
        { ...apply, adoptCore: CORE },
        { adoptCore: CORE },
      ])
        await refused(
          options,
          /^--adopt-core is given with --apply and --core-project only\.$/,
        );
      for (const adoptCore of [undefined, WRONG, P, `${CORE}-two`])
        await refused(
          { ...apply, coreProject: CORE, adoptCore },
          /^--apply gives a role in a core's project only when --adopt-core names it too, exactly as --core-project does\.$/,
        );
    });

    it("a core that is not the one config.yaml's core registry is in, or is this project", async () => {
      const other =
        /^--core-project must be the project of config\.yaml's core\.registries\.development, which must be <region>-docker\.pkg\.dev\/<project>\/blossm in another project than this one\.$/;
      await refused({ coreProject: WRONG }, other);
      await refused({ ...apply, coreProject: WRONG, adoptCore: WRONG }, other);
      for (const options of [
        { coreProject: P },
        { ...apply, coreProject: P, adoptCore: P },
      ])
        await refused(
          options,
          /^--core-project is the core's project, which is another than --project\.$/,
        );
      // Nor where config.yaml names no repository that can be a core's.
      for (const change of [
        (config) => delete config.core.registries,
        (config) => (config.core.registries.development = null),
        (config) => (config.core.registries.development = `gcr.io/${CORE}`),
        (config) =>
          (config.core.registries.development = `${CORE_R}-docker.pkg.dev/${CORE}/images`),
        (config) =>
          (config.core.registries.development = `${R}-docker.pkg.dev/${P}/blossm`),
      ])
        await refused({ coreProject: CORE }, other, workspace({ change }));
    });

    it("a core named for a network that is its own core", async () => {
      for (const options of [
        { coreProject: CORE },
        { ...apply, coreProject: CORE, adoptCore: CORE },
      ])
        await refused(
          options,
          /^--core-project is for a network built around another's core: config\.yaml names no core but its own\.$/,
          workspace({ kind: "core" }),
        );
    });

    it("a key config.yaml says as anything but a root and a secret's name, whether or not a core is named", async () => {
      for (const options of [{}, { coreProject: CORE }])
        await refused(
          options,
          /^config\.yaml dependencies\.<core-network>\.keys\.development must hold a root and a secretName, each text where it is given\.$/,
          workspace({
            change: (config) =>
              (config.dependencies["core.test"].keys.development.root = 7),
          }),
        );
    });

    it("takes each flag every time it is given, and neither from anywhere but the command line", () => {
      assert.deepEqual(
        flags([
          ...["--core-project", CORE, "--core-project", P],
          ...["--adopt-core", CORE],
        ]),
        { coreProject: [CORE, P], adoptCore: [CORE] },
      );
      assert.deepEqual(flags(["--plan"]), { plan: true });
    });
  });

  describe("a plan", () => {
    it("says the one change with nothing of the core in it, and changes nothing", async () => {
      const state = attachable(based());
      const kept = JSON.stringify(state);
      const result = await planned(state);
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), []);
      assert.equal(JSON.stringify(state), kept);
      assert.deepEqual(slice8(result), {
        [REPOSITORY]: ["READY", ""],
        [READS]: ["MISSING", `lacks ${READER}`],
        [AUTHORITY]: ["READY", ""],
      });
      assert.deepEqual(result.actions, [ID]);
      // The core's repository and then its policy, each read once.
      assert.deepEqual(result.core, [CORE_DESCRIBED, CORE_POLICY].map(read));
      // After everything of the project's own, and what whoever runs it
      // holds for it after what they hold for the rest.
      const asks = ({ what }) =>
        / setup authority$|^setup authority$/.test(what);
      assert.deepEqual(
        result.rows
          .filter((row) => !asks(row))
          .slice(-2)
          .map(({ what }) => what),
        [REPOSITORY, READS],
      );
      assert.equal(result.rows.at(-1).what, AUTHORITY);
      assert(
        result.text.endsWith(
          [
            "",
            "Plan:",
            `  1. ${DOES}`,
            `     ${PLANNED}`,
            "",
            `Nothing was changed. To make these changes: --apply --adopt ${P} --adopt-core <core-project>`,
          ].join("\n"),
        ),
        result.text,
      );
      // The key the core gives is not setup's: it has no row here.
      assert(!("core node key" in result.by));
    });

    it("has nothing to do, and says so, for a core that already gives the role", async () => {
      for (const state of [
        attached(based()),
        // The role that sets the policy is not asked for while nothing is
        // to change.
        without(attached(based()), ADMIN),
      ]) {
        const kept = JSON.stringify(state);
        for (const run of [planned, applied]) {
          const result = await run(state);
          assert.equal(result.code, 0, result.text);
          assert.deepEqual(result.changes(), []);
          assert.deepEqual(slice8(result), {
            [REPOSITORY]: ["READY", ""],
            [READS]: ["READY", ""],
            [AUTHORITY]: ["READY", "not needed: there is nothing to change"],
          });
          assert(result.text.endsWith("\n\nNo changes."));
          assert.equal(JSON.stringify(state), kept);
        }
      }
    });
  });

  describe("applying", () => {
    it("runs the one command, exactly, leaves every other binding as it was, and then has nothing to do", async () => {
      const state = holding(
        attachable(based()),
        { role: READER, members: ["user:someone-else@example.test"] },
        {
          role: READER,
          members: [builder],
          condition: { title: "until", expression: "request.time < x" },
        },
      );
      const others = structuredClone(state.core.bindings);
      const project = JSON.stringify({ ...state, core: undefined });
      const cwd = workspace();
      const before = files(cwd);
      const result = await applied(state, { cwd });
      assert.equal(result.code, 0, result.text);
      assert.deepEqual(result.applied, [{ id: ID }]);
      // The one command, argument for argument, and no other change.
      assert.deepEqual(
        result.ran.filter((args) => !reading(args.join(" "))),
        [GRANT],
      );
      // Read before it, and all of it read again after.
      assert.deepEqual(result.core, [
        read(CORE_DESCRIBED),
        read(CORE_POLICY),
        GRANT.join(" "),
        read(CORE_DESCRIBED),
        read(CORE_POLICY),
      ]);
      // Added to the binding that has no condition, beside what was there.
      assert.deepEqual(state.core.bindings, [
        others[0],
        others[1],
        { role: READER, members: ["user:someone-else@example.test", builder] },
        others[3],
      ]);
      assert.equal(JSON.stringify({ ...state, core: undefined }), project);
      assert.deepEqual(slice8(result), {
        [REPOSITORY]: ["READY", ""],
        [READS]: ["READY", ""],
        [AUTHORITY]: ["READY", "not needed: there is nothing to change"],
      });
      assert(
        result.text.startsWith(`Changed:\n  done     ${DOES}\n`),
        result.text,
      );
      assert(result.text.endsWith("\n\nEvery row is READY."));
      // Nothing is written: no receipt, and config.yaml as it was.
      assert.deepEqual(files(cwd), before);

      const again = await applied(state, { cwd });
      assert.equal(again.code, 0);
      assert.deepEqual(again.changes(), []);
      assert(again.text.endsWith("\n\nNo changes."));
    });

    it("gives the role last, after everything of the project's own, the build identity among it", async () => {
      const state = attachable({
        ...made(),
        apis: [...apis.baseline],
        repositories: { [`${R}/blossm`]: { format: "DOCKER", bindings: [] } },
      });
      const plan = await planned(state);
      assert.equal(plan.actions.at(-1), ID);
      assert(plan.actions.indexOf("buildIdentity") != -1);
      const result = await applied(state);
      assert.equal(result.code, 0, result.text);
      const done = result.changes();
      assert.equal(done.at(-1), `${CORE_GRANT} --format=none`);
      assert.equal(done.filter((line) => line.includes(CORE)).length, 1);
      assert(
        done.findIndex((line) =>
          line.startsWith("iam service-accounts create blossm-build "),
        ) != -1,
      );
      assert.deepEqual(state.core.bindings.at(-1), {
        role: READER,
        members: [builder],
      });
    });

    it("is not run where another gave the role first", async () => {
      // The source bucket's role is still to give, and while it is given
      // another gives the build identity its role in the core.
      const state = attachable(based());
      const source = state.buckets[SOURCE].bindings;
      source.splice(
        source.findIndex(({ members }) => members.includes(builder)),
        1,
      );
      state.faults["storage buckets add-iam-policy-binding"] = (
        held,
        make,
        usual,
      ) => {
        held.core.bindings.push({ role: READER, members: [builder] });
        return usual();
      };
      const result = await applied(state);
      assert.equal(result.code, 0, result.text);
      assert.deepEqual(result.applied, [
        { id: "buildOnSourceBucket:roles/storage.objectViewer" },
        { id: ID, already: true },
      ]);
      assert.deepEqual(
        result.changes().filter((line) => line.includes(CORE)),
        [],
      );
    });

    it("takes the role as given by what is read afterwards, and never by what the command said", async () => {
      // Given, and then said to have failed, cut short or unanswered.
      for (const fault of [
        failure("ABORTED: There were concurrent policy changes"),
        denied,
        silent(),
      ]) {
        const state = attachable(based());
        state.faults[CORE_GRANT] = (held, make) => {
          make();
          throw fault;
        };
        const result = await applied(state);
        assert.equal(result.code, 0, result.text);
        assert.deepEqual(result.applied, [{ id: ID }]);
        assert.deepEqual(result.changes(), [`${CORE_GRANT} --format=none`]);
      }
      // Not given, whatever was said: it stops, and is not tried again.
      for (const [fault, why, code] of [
        [denied, "permission denied, or the API is not enabled", 1],
        [failure("INTERNAL: something else"), "gcloud did not do it", 1],
        [silent(), "gcloud gave no answer in a minute", 1],
        // Said to have worked, with nothing given.
        [() => "", "not shown by what was read afterwards", 1],
      ]) {
        const state = attachable(based());
        state.faults[CORE_GRANT] = fault;
        const result = await applied(state);
        assert.equal(result.code, code, result.text);
        assert.deepEqual(result.applied, [{ id: ID, failed: why }]);
        assert.deepEqual(result.changes(), [`${CORE_GRANT} --format=none`]);
        assert.deepEqual(slice8(result)[READS], ["MISSING", `lacks ${READER}`]);
        assert(
          result.text.endsWith(
            "\n\nNot every row is READY: plan again to see what is left.",
          ),
        );
        assert(
          !state.core.bindings.some(
            ({ role, members }) => role == READER && members.includes(builder),
          ),
        );
      }
    });

    it("proves nothing, and stops, where the policy read afterwards is not one or is refused", async () => {
      for (const after of [
        () => JSON.stringify([{ leak: LEAK }]),
        () => JSON.stringify({ bindings: null, etag: "Sentinel-Etag" }),
        () => {
          throw denied;
        },
      ]) {
        const state = attachable(based());
        let reads = 0;
        state.faults[CORE_POLICY] = (held, make, usual) =>
          ++reads > 1 ? after() : usual();
        const result = await applied(state);
        assert.equal(result.code, 2, result.text);
        assert.deepEqual(result.applied, [
          { id: ID, failed: "not shown by what was read afterwards" },
        ]);
        assert.equal(result.by[READS].status, "UNKNOWN");
        assert.deepEqual(result.changes(), [`${CORE_GRANT} --format=none`]);
      }
    });

    it("stops where it is told to, before the change", async () => {
      const stopping = new AbortController();
      stopping.abort();
      const state = attachable(based());
      const result = await applied(state, { signal: stopping.signal });
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), []);
    });
  });

  describe("what holds it back", () => {
    // Nothing is changed, of the core or of the project: the source
    // bucket's role is still to give in each of these, and is not given.
    const held = async (state, expected, code) => {
      const source = state.buckets[SOURCE].bindings;
      source.splice(
        source.findIndex(({ members }) => members.includes(builder)),
        1,
      );
      const kept = JSON.stringify(state);
      for (const run of [planned, applied]) {
        const result = await run(state);
        assert.equal(result.code, code, result.text);
        assert.deepEqual(result.changes(), []);
        assert.deepEqual(result.actions, []);
        assert.deepEqual(slice8(result), expected);
        assert.match(
          result.text,
          /\nNothing is changed while these are not READY: /,
        );
      }
      assert.equal(JSON.stringify(state), kept);
    };
    const READY = ["READY", ""];
    const UNNEEDED = ["READY", "not needed: there is nothing to change"];
    const UNFORMED = ["UNKNOWN", "the answer is not in the form expected"];
    const NO_AUTHORITY = ["MISSING", `lacks ${ADMIN} on the core repository`];
    const wanting = {
      [REPOSITORY]: READY,
      [READS]: ["MISSING", `lacks ${READER}`],
    };

    it("is whoever runs it not holding the role that sets the policy, outright, on the repository itself", async () => {
      for (const bindings of [
        [],
        [{ role: ADMIN, members: ["user:someone-else@example.test"] }],
        [{ role: ADMIN, members: ["group:operators@example.test"] }],
        [
          {
            role: ADMIN,
            members: [member],
            condition: { title: "until", expression: "request.time < x" },
          },
        ],
        [{ role: "roles/artifactregistry.repoAdmin", members: [member] }],
        [{ role: "roles/owner", members: [member] }],
      ])
        await held(
          holding(without(attachable(based()), ADMIN), ...bindings),
          { ...wanting, [AUTHORITY]: NO_AUTHORITY },
          1,
        );
      // Held on the project it is run for, it is not held on the core's.
      const state = without(attachable(based()), ADMIN);
      assert(state.roles.includes(ADMIN));
      await held(state, { ...wanting, [AUTHORITY]: NO_AUTHORITY }, 1);
    });

    it("is a repository that is not there, is not that repository, or could not be read: its policy is then not read", async () => {
      const blocked = (status, detail) => ({
        [REPOSITORY]: [status, detail],
        [READS]: [status, NOT_READ],
        [AUTHORITY]: UNNEEDED,
      });
      const gone = based();
      await held(gone, blocked("MISSING", "not there"), 1);
      const other = attachable(based());
      other.core.format = "MAVEN";
      await held(other, blocked("DRIFT", "not Docker"), 1);
      const another = attachable(based());
      another.core.name = `projects/${P}/locations/${CORE_R}/repositories/blossm`;
      await held(
        another,
        blocked("UNKNOWN", "the answer is not this repository's"),
        2,
      );
      const refused = attachable(based());
      refused.faults[CORE_DESCRIBED] = denied;
      await held(
        refused,
        blocked(
          "UNKNOWN",
          `permission denied, or the API is not enabled: ${READER} would let it be read`,
        ),
        2,
      );
      const nonsense = attachable(based());
      nonsense.faults[CORE_DESCRIBED] = () => JSON.stringify([{ leak: LEAK }]);
      await held(nonsense, blocked(...UNFORMED), 2);
      for (const state of [gone, other, another, refused, nonsense]) {
        const result = await planned(state);
        assert.deepEqual(result.core, [read(CORE_DESCRIBED)]);
      }
    });

    it("is a policy that is refused, is not one or does not say its bindings: nothing is proved, and nothing given", async () => {
      const refused = attachable(based());
      refused.faults[CORE_POLICY] = denied;
      const unread = [
        "UNKNOWN",
        "permission denied, or the API is not enabled: roles/artifactregistry.viewer would let it be read",
      ];
      await held(
        refused,
        { [REPOSITORY]: READY, [READS]: unread, [AUTHORITY]: unread },
        2,
      );
      for (const answer of [
        [{ leak: LEAK }],
        { bindings: null, etag: "Sentinel-Etag" },
        { bindings: { leak: LEAK } },
        { bindings: [{ role: ADMIN, members: member }] },
        [],
      ]) {
        const state = attachable(based());
        state.faults[CORE_POLICY] = () => JSON.stringify(answer);
        await held(
          state,
          { [REPOSITORY]: READY, [READS]: UNFORMED, [AUTHORITY]: UNFORMED },
          2,
        );
      }
    });

    it("is a policy that says no bindings, or an empty list of them: the role is not held, and neither is the leave to give it", async () => {
      // As gcloud prints a policy nobody holds a role in: its etag alone.
      const empty = attachable(based());
      empty.core.bindings = [];
      const none = {
        ...wanting,
        [AUTHORITY]: NO_AUTHORITY,
      };
      await held(empty, none, 1);
      for (const answer of [
        { etag: "Sentinel-Etag" },
        { etag: "Sentinel-Etag", version: 1 },
        { bindings: [], etag: "Sentinel-Etag" },
        {},
      ]) {
        const state = attachable(based());
        state.faults[CORE_POLICY] = () => JSON.stringify(answer);
        await held(state, none, 1);
      }
    });

    it("is a policy open to everyone, or the build identity holding another role there: neither is ever mended", async () => {
      for (const [binding, detail] of [
        [
          { role: READER, members: ["allUsers"] },
          "its policy is open to the public",
        ],
        [
          { role: READER, members: [coreBuilder, "allAuthenticatedUsers"] },
          "its policy is open to the public",
        ],
        ...[
          "roles/artifactregistry.writer",
          "roles/artifactregistry.repoAdmin",
          ADMIN,
          "roles/owner",
          "roles/editor",
        ].map((role) => [
          { role, members: [builder] },
          `the build identity holds ${role}`,
        ]),
      ])
        for (const base of [attachable, attached])
          await held(
            holding(base(based()), binding),
            {
              [REPOSITORY]: READY,
              [READS]: ["DRIFT", detail],
              [AUTHORITY]: UNNEEDED,
            },
            1,
          );
    });
  });

  describe("what can be asked of it", () => {
    const satellite = {
      env: "development",
      named: true,
      core: { location: CORE_R, project: CORE, repository: "blossm" },
      keyed: true,
    };
    const change = (given, run) =>
      mutator({
        project: P,
        region: R,
        account: OPERATOR,
        choices: CHOSEN,
        satellite: given,
        run:
          run ??
          (async () => {
            throw new Error("nothing is to be run");
          }),
      });

    it("is the one change of a core there is, by its name alone, and only where the core was named", async () => {
      const own = Object.keys(changesFor(undefined, satellite)).filter(
        (id) => !Object.hasOwn(changes, id),
      );
      assert.deepEqual(own, [ID]);
      const ranWith = [];
      const made_ = change(satellite, async (args) => ranWith.push(args));
      assert.equal(made_.shown(ID), PLANNED);
      assert.deepEqual(await made_.apply(ID), {});
      assert.deepEqual(ranWith, [GRANT]);
      // No other change it can make names the core's project or a
      // repository of another project.
      for (const id of Object.keys(changes).filter((id) => changes[id].argv)) {
        const line = made_.shown(id);
        assert(!line.includes("core") && line.includes(P), id);
      }
      for (const id of [
        "satellite:coreRepository",
        "satellite:coreRegistryRead:roles/artifactregistry.writer",
        "satellite:nodeKey",
        "satelliteAuthority",
        `${ID} `,
        GRANT.join(" "),
        [ID],
        undefined,
      ]) {
        await assert.rejects(
          made_.apply(id),
          /^Error: That is not a change project setup makes\.$/,
        );
        assert.throws(
          () => made_.shown(id),
          /^Error: That is not a change project setup makes\.$/,
        );
      }
      // With no core named, or none that can be read, there is no such
      // change to ask for.
      for (const given of [
        undefined,
        { ...satellite, core: undefined },
        { ...satellite, named: false, core: undefined },
      ])
        await assert.rejects(
          change(given).apply(ID),
          /That is not a change project setup makes/,
        );
      assert.equal(ranWith.length, 1);
    });

    it("has a stand-in that takes no other command of the core's project: none that makes, changes, sets or takes away, and no other role, member or place", async () => {
      const grant = GRANT.filter((arg) => !arg.startsWith("--account="));
      const swapped = (from, to) =>
        grant.map((arg) => (arg.startsWith(from) ? to : arg));
      const of = (...words) => [
        ...["artifacts", "repositories", ...words],
        `--location=${CORE_R}`,
        `--project=${CORE}`,
        "--format=none",
      ];
      const strange = [
        of("create", "blossm", "--repository-format=docker"),
        of("update", "blossm", "--description=sentinel"),
        of("delete", "blossm"),
        of("set-iam-policy", "blossm", "policy.json"),
        of(
          "remove-iam-policy-binding",
          "blossm",
          `--member=${coreBuilder}`,
          "--role=roles/artifactregistry.writer",
        ),
        of("add-iam-policy-binding", "blossm"),
        swapped("--role=", "--role=roles/artifactregistry.writer"),
        swapped("--role=", `--role=${ADMIN}`),
        swapped("--member=", `--member=${member}`),
        swapped("--member=", "--member=allUsers"),
        swapped("--member=", `--member=${coreBuilder}`),
        swapped("--location=", `--location=${R}`),
        swapped("blossm", "images"),
        swapped("--condition=", "--condition=expression=true,title=sentinel"),
        grant.filter((arg) => arg != "--condition=None"),
        swapped("--format=", "--format=json"),
        [...grant, "--quiet"],
        ["projects", "add-iam-policy-binding", CORE, ...grant.slice(6)],
        ["projects", "describe", CORE],
        ["projects", "get-iam-policy", CORE, "--format=json"],
        ["services", "enable", "run.googleapis.com", `--project=${CORE}`],
        of("describe", "images"),
        of("list"),
        ["storage", "buckets", "describe", `gs://${CORE}_cloudbuild`],
      ];
      const state = attachable(based());
      const kept = JSON.stringify(state.core);
      const stand = gcloud(state, { ordered: false });
      for (const args of strange)
        await assert.rejects(
          stand.run(args),
          /The stand-in was asked wrongly: a command of the core's project it does not know/,
          args.join(" "),
        );
      assert.equal(state.strangers.length, strange.length);
      assert.equal(JSON.stringify(state.core), kept);
      // And takes the one it knows.
      await stand.run(GRANT);
      assert.deepEqual(state.core.bindings.at(-1), {
        role: READER,
        members: [builder],
      });
    });
  });

  // The command itself, with a `gcloud` of the test's own first on the
  // PATH: the stand-in as a program, which keeps the project in a file.
  describe("from the command line", () => {
    it("plans, applies and then has nothing left to do, and refuses a core that is not named again", function () {
      // Each run starts the command anew, which a loaded machine is slow at.
      this.timeout(240000);
      const dir = temporary("blossm-stand-in-gcloud-");
      const kept = path.join(dir, "project.json");
      const asked = path.join(dir, "asked");
      fs.writeFileSync(asked, "");
      fs.writeFileSync(
        path.join(dir, "gcloud"),
        `#!/usr/bin/env node
(async () => {
  const fs = require("node:fs");
  const { gcloud } = await import(${JSON.stringify(
    pathToFileURL(path.join(cliDir, "blossm/test/project_setup_stand_in.js"))
      .href,
  )});
  for await (const typed of process.stdin) void typed;
  const args = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(asked)}, args.join(" ") + "\\n");
  const state = JSON.parse(fs.readFileSync(${JSON.stringify(kept)}, "utf8"));
  try {
    process.stdout.write(await gcloud(state, { ordered: false }).run(args));
    fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify(state));
  } catch (error) {
    fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify(state));
    process.stderr.write(\`ERROR: \${error.stderr ?? error.message}\\n\`);
    process.exitCode = 1;
  }
})();
`,
        { mode: 0o755 },
      );
      fs.writeFileSync(kept, JSON.stringify(attachable(based())));
      const cwd = workspace();
      const before = files(cwd);
      const blossm = (...args) => {
        const result = spawnSync(
          process.execPath,
          [
            ...[bin, "project", "setup"],
            ...["-e", "development", "--for", store],
            ...["--project", P, "--account", OPERATOR],
            ...["--parent", PARENT, "--billing-account", BILLING],
            ...args,
          ],
          {
            cwd,
            encoding: "utf8",
            env: {
              PATH: `${dir}${path.delimiter}${path.dirname(process.execPath)}`,
            },
          },
        );
        said.push(result.stdout, result.stderr);
        return result;
      };
      const lines = () =>
        fs.readFileSync(asked, "utf8").trim().split("\n").filter(Boolean);
      const now = () => JSON.parse(fs.readFileSync(kept, "utf8"));

      // Refused before gcloud is asked anything, and nothing said back.
      for (const [args, message] of [
        [
          ["--core-project", CORE, "--core-project", CORE],
          "Refused: --core-project is given once.\n",
        ],
        [
          ["--core-project", "Sentinel_Project"],
          "Refused: --core-project must be a Google Cloud project id.\n",
        ],
        [
          ["--plan", "--core-project", CORE, "--adopt-core", CORE],
          "Refused: --adopt-core is given with --apply and --core-project only.\n",
        ],
        [
          ["--apply", "--adopt", P, "--core-project", CORE],
          "Refused: --apply gives a role in a core's project only when --adopt-core names it too, exactly as --core-project does.\n",
        ],
        [
          [
            ...["--apply", "--adopt", P, "--core-project", CORE],
            ...["--adopt-core", "sentinel-wrong-project"],
          ],
          "Refused: --apply gives a role in a core's project only when --adopt-core names it too, exactly as --core-project does.\n",
        ],
        [
          ["--core-project", "sentinel-wrong-project"],
          "Refused: --core-project must be the project of config.yaml's core.registries.development, which must be <region>-docker.pkg.dev/<project>/blossm in another project than this one.\n",
        ],
      ]) {
        const refused = blossm(...args);
        assert.equal(refused.status, 64, args.join(" "));
        assert.equal(refused.stderr, message);
        assert.equal(refused.stdout, "");
        assert.deepEqual(lines(), []);
      }

      // Without the core named, nothing of it is asked.
      const local = blossm("--plan");
      assert.equal(local.status, 0, local.stdout + local.stderr);
      assert(!lines().some((line) => line.includes(CORE)));

      fs.writeFileSync(asked, "");
      const plan = blossm("--plan", "--core-project", CORE);
      assert.equal(plan.status, 1, plan.stderr);
      assert.equal(plan.stderr, "");
      assert(
        plan.stdout.endsWith(
          `\nPlan:\n  1. ${DOES}\n     ${PLANNED}\n\nNothing was changed. To make these changes: --apply --adopt ${P} --adopt-core <core-project>\n`,
        ),
        plan.stdout,
      );
      assert(lines().every(reading));
      assert.deepEqual(now(), attachable(based()));
      if (process.env.BLOSSM_SHOW_PLAN) console.log(plan.stdout);

      fs.writeFileSync(asked, "");
      const apply = blossm(
        ...["--apply", "--adopt", P],
        ...["--core-project", CORE, "--adopt-core", CORE],
      );
      assert.equal(apply.status, 0, apply.stdout + apply.stderr);
      assert(
        apply.stdout.startsWith(`Changed:\n  done     ${DOES}\n`),
        apply.stdout,
      );
      assert.match(apply.stdout, /\n\nEvery row is READY\.\n$/);
      assert.deepEqual(
        lines().filter((line) => !reading(line)),
        [GRANT.join(" ")],
      );
      assert.deepEqual(now(), attached(based()));

      const again = blossm("--plan", "--core-project", CORE);
      assert.equal(again.status, 0, again.stderr);
      assert.match(again.stdout, /\n\nNo changes\.\n$/);
      assert.deepEqual(now().strangers, []);
      // Nothing was written to the workspace by any of it.
      assert.deepEqual(files(cwd), before);
    });
  });

  describe("in all of it", () => {
    it("lets out nothing of the core, the key, an address, a member, a policy or who pays", () => {
      const everything = said.join("\n");
      assert(everything.includes(PLANNED) && everything.includes(REPOSITORY));
      for (const never of [
        CORE,
        `${CORE_R}`,
        "-docker.pkg.dev/e",
        "core.test",
        ROOT,
        SECRET,
        "sentinel",
        "Sentinel",
        OPERATOR,
        BUILD,
        "serviceAccount:",
        "user:",
        "group:",
        "someone-else",
        "project-owner",
        BILLING,
        PARENT,
        PARENT.split("/")[1],
        ...LEAK.split(" "),
        "CETAG",
        '"bindings"',
        '"members"',
        '"etag"',
      ])
        assert(!everything.includes(never), never);
    });

    it("asked nothing of the core's project but the three commands known of it", () => {
      assert(states.length > 50);
      for (const state of states) assert.deepEqual(state.strangers, []);
    });

    it("never reached a gcloud that was not the stand-in", () => {
      assert(!fs.existsSync(reached_));
    });
  });
});
