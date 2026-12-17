import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import yaml from "yaml";

import {
  apis,
  baseline,
  changes,
  names,
  postgres,
  standing,
} from "@blossm/gcp-project-contract";

import reader, { unattended } from "../src/project/gcloud.js";
import load, { Refusal } from "../src/project/load.js";
import { code, slice } from "../src/project/setup/plan.js";
import mutator, { spawned } from "../src/project/setup/gcloud.js";
import { flags, setup, writeNumber } from "../src/project/setup/index.js";
import { UnknownFlag } from "@blossm/normalize-cli/unknown_flag.js";
import { cliDir } from "./load.js";
import { PARENT, denied, failure } from "./project_check_stand_in.js";
import {
  BILLED,
  BILLING,
  BUILD,
  CREATE,
  DESCRIBE,
  ENABLE,
  GIVES,
  LEAK,
  MAKES,
  N,
  OPERATOR,
  P,
  POLICY,
  PUSH,
  R,
  REPOSITORY,
  ROLES,
  SECRETS,
  SERVICES,
  SOURCE,
  STANDING,
  aborted,
  accountExists,
  bare,
  bucketExists,
  builder,
  exhausted,
  exists,
  gcloud,
  giving,
  limited,
  looks,
  made,
  member,
  policies,
  reads,
  ringExists,
  settled,
  shared,
  silent,
  usageOff,
} from "./project_setup_stand_in.js";

// `blossm project setup` against a workspace `blossm init` wrote, with the
// parent and the billing account given as its flags, and with gcloud stood in for by
// a made-up project that answers reads and takes changes. No test runs
// gcloud: every one hands setup the stand-in, and while this file runs the
// first `gcloud` on the PATH is one that only writes down that it was
// reached, which the last test holds to never having happened.
const bin = path.join(cliDir, "blossm/bin/blossm");
const store = "services/animals/domains/bird/event_store";
const NUMBER = "vendors.cloud.gcp.computeUrlIds.development";
const ENABLED = `${ENABLE} ${apis.baseline.join(" ")} --project=${P} --format=none`;
const CREATED = `${CREATE} blossm --repository-format=docker --location=${R} --project=${P} --format=none`;

const made_ = [];
const temporary = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made_.push(dir);
  return dir;
};

// The workspace, as init writes it and its owner then fills it in: here
// with no store kept in PostgreSQL, so that setup has nothing of a
// database to see to. What it does for one that keeps a store there is
// tested in project_setup_postgres.js.
let starter;
const elsewhere = (text) =>
  text
    .replace("  eventStore: postgres", "  eventStore: mongodb")
    .replace("  viewStore: postgres", "  viewStore: mongodb");
const workspace = (change = (text) => text) => {
  const dir = temporary("blossm-project-setup-");
  fs.cpSync(starter, dir, { recursive: true });
  const file = path.join(dir, "config.yaml");
  fs.writeFileSync(file, change(elsewhere(fs.readFileSync(file, "utf8"))));
  return dir;
};
// The same, with config.yaml changed as what it says and not as text.
const configured = (change) =>
  workspace((text) => {
    const config = yaml.parse(text);
    change(config.vendors.cloud.gcp, config);
    return yaml.stringify(config);
  });
const numberIn = (dir) =>
  yaml.parse(fs.readFileSync(path.join(dir, "config.yaml"), "utf8")).vendors
    .cloud.gcp.computeUrlIds.development;

// Everything setup said, in any test, to look through for what it must not.
const said = [];
// Every argument any test had it hand gcloud.
const issued = [];
// Every wait it asked for, in place of waiting.
const slept = [];
const ran = async (state, { cwd = workspace(), ...options } = {}) => {
  const stand = gcloud(state);
  slept.length = 0;
  // The reads made between one change and the next, with every read a look
  // at the project as it then was would make.
  const between = [{ expected: looks(state), made: [] }];
  const run = async (args) => {
    const line = args.join(" ");
    const reading = / (describe|list|get-iam-policy)( |$)/.test(line);
    if (reading) between.at(-1).made.push(line);
    try {
      return await stand.run(args);
    } finally {
      if (!reading) between.push({ expected: looks(state), made: [] });
    }
  };
  const result = await setup({
    target: store,
    env: "development",
    project: P,
    account: OPERATOR,
    parent: PARENT,
    billingAccount: BILLING,
    cwd,
    run,
    sleep: async (time) => slept.push(time),
    ...options,
  }).finally(() => issued.push(...stand.ran.flat()));
  said.push(result.text, JSON.stringify(result.rows));
  return {
    ...result,
    ...stand,
    between,
    cwd,
    by: Object.fromEntries(result.rows.map((row) => [row.what, row])),
    statuses: Object.fromEntries(
      result.rows.map(({ what, status }) => [what, status]),
    ),
  };
};
const applied = (state, options = {}) =>
  ran(state, { apply: true, adopt: P, ...options });
// The rows of what every project holds after the baseline, in their order.
const HELD = [
  "build identity",
  "push identity",
  "build identity's project roles",
  "build identity writes to the registry",
  `source bucket ${SOURCE}`,
  "build identity on the source bucket",
  `secrets bucket ${SECRETS}`,
  "build identity on the secrets bucket",
  `roles bucket ${ROLES}`,
  "build identity on the roles bucket",
  "key ring secrets-bucket",
  "operator makes and uses a secret's key",
  "operator's project roles",
  "operator acts as the build identity",
  "operator uploads a build's source",
  "operator stores a secret",
  "build identity acts as the push identity",
];
const each = (rows, status) =>
  Object.fromEntries(rows.map((what) => [what, status]));
const READY = {
  [`project ${P}`]: "READY",
  parent: "READY",
  billing: "READY",
  "billing account": "READY",
  APIs: "READY",
  "registry blossm": "READY",
  ...each(HELD, "READY"),
  "setup authority": "READY",
  "slice 4 setup authority": "READY",
};
// With none of what is held after the baseline there yet.
const UNHELD = each(HELD, "MISSING");
// A project that has its APIs on and its registry, and nothing after them.
const based = () => ({
  ...made(),
  apis: [...apis.baseline],
  repositories: { [`${R}/blossm`]: { format: "DOCKER", bindings: [] } },
});
// A project setup has finished with, for the workspace given.
const done = () => settled(based());
// Each command as it was given, as one line.
const given = ({ ran }) => ran.map((args) => args.join(" "));
const read = (line) => `${line} --format=json --account=${OPERATOR}`;
// The changes made after the baseline's, as they are given: all of them
// but the one role the operator holds already, to run setup with.
const ALREADY = giving(["project", member, "roles/iam.serviceAccountAdmin"]);
const AFTER = STANDING.filter((line) => !line.startsWith(`${ALREADY} `));
// That every look at the project made exactly the reads of one, in their
// order, for what the project then held: once, or twice where config.yaml
// was written between two looks.
const looked = ({ between }, name) => {
  for (const { expected, made: reads_ } of between) {
    const once = expected.map(read);
    assert(reads_.length % once.length == 0 && reads_.length, name);
    for (let at = 0; at < reads_.length; at += once.length)
      assert.deepEqual(reads_.slice(at, at + once.length), once, name);
  }
};
const ENABLING = `${ENABLE} ${apis.baseline.join(" ")} --project=${P} --account=${OPERATOR} --format=none`;
const CREATING = `${CREATE} blossm --repository-format=docker --location=${R} --project=${P} --account=${OPERATOR} --format=none`;
const REGISTRY = "artifactregistry.googleapis.com";
// The number of a project that is not this one, for what is found to be
// another's.
const FOREIGN = "210987654321";
// What each change after the baseline's is said to do, and its command as
// a plan shows it: no address and no member, only what stands for them.
const WHERE = {
  project: "the project",
  repository: "the registry blossm",
  source: "the source bucket",
  secrets: "the secrets bucket",
  roles: "the roles bucket",
  push: "the push identity",
  build: "the build identity",
  ring: "the key ring secrets-bucket",
};
const DOES = [
  "create the build identity blossm-build",
  "create the push identity cloud-run-pubsub-invoker",
  "create the source bucket",
  "create the secrets bucket",
  "create the roles bucket",
  "create the key ring secrets-bucket",
  ...GIVES.map(
    ([on, who, role]) =>
      `give ${who == builder ? "the build identity" : "the operator"} ${role} on ${WHERE[on]}`,
  ),
];
const SHOWN = STANDING.map(
  (line) =>
    `gcloud ${line
      .replace(/ --format=none$/, " --account=<selected-account> --format=none")
      .replaceAll(builder, "<build-identity>")
      .replaceAll(member, "<selected-account>")
      .replaceAll(BUILD, "<build-identity>")
      .replaceAll(PUSH, "<push-identity>")
      .replace(/(--display-name=)(.*?)( --project=)/, "$1'$2'$3")}`,
);
// The steps of a plan for those of them given, numbered from `first`.
const steps = (lines, first = 1) =>
  lines
    .map((line, index) => {
      const at = STANDING.indexOf(line);
      return `  ${first + index}. ${DOES[at]}\n     ${SHOWN[at]}`;
    })
    .join("\n");
// And what is said of each once it is done.
const did = (lines, how = "done") =>
  lines
    .map((line) => `  ${how.padEnd(7)}  ${DOES[STANDING.indexOf(line)]}`)
    .join("\n");
// The name of each as the contract has it.
const idOf = (line) => Object.keys(standing.actions)[STANDING.indexOf(line)];
// A project charged for its own reads that has Artifact Registry on too.
const open = () => ({ ...made(), apis: [...made().apis, REGISTRY] });
const numbered = () =>
  workspace((text) => text.replace(/^( +development:)$/m, `$1 ${N}`));

describe("blossm project setup", () => {
  let reached, path_;
  before(function () {
    this.timeout(20000);
    // A `gcloud` that is found before any real one, for anything that gets
    // past the stand-in.
    const guard = temporary("blossm-no-gcloud-");
    reached = path.join(guard, "reached");
    fs.writeFileSync(
      path.join(guard, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${reached}"\nexit 1\n`,
      { mode: 0o755 },
    );
    path_ = process.env.PATH;
    process.env.PATH = `${guard}${path.delimiter}${path_}`;

    const root = temporary("blossm-project-setup-init-");
    const result = spawnSync(
      process.execPath,
      [
        bin,
        "init",
        "starter",
        ...["--network", "example.test", "--kind", "core"],
        ...["--project", P, "--region", R],
        ...["--environment-prefix", "development."],
      ],
      { cwd: root, encoding: "utf8", env: { PATH: "" } },
    );
    assert.equal(result.status, 0, result.stderr);
    starter = path.join(root, "starter");
  });
  after(function () {
    // Every workspace a test wrote, which is many by now.
    this.timeout(60000);
    process.env.PATH = path_;
    for (const dir of made_) fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("what it is told on the command line", () => {
    it("takes exactly its own flags, and plans unless told to apply", () => {
      assert.deepEqual(
        flags([
          ...["-e", "development", "--for", store],
          ...["--project", P, "--account", OPERATOR],
        ]),
        { env: "development", for: store, project: P, account: OPERATOR },
      );
      assert.deepEqual(
        flags([
          ...["--env=development", "-f", store, "-p", P, "-a", OPERATOR],
          ...["--apply", "--adopt", P],
        ]),
        {
          env: "development",
          for: store,
          project: P,
          account: OPERATOR,
          apply: true,
          adopt: P,
        },
      );
      assert.deepEqual(flags(["--plan"]), { plan: true });
      // What the project is under and who pays, each as every time it was
      // given, for one given twice to be refused.
      assert.deepEqual(
        flags(["--parent", PARENT, "--billing-account", BILLING]),
        { parent: [PARENT], billingAccount: [BILLING] },
      );
      assert.deepEqual(flags(["--parent=a", "--parent", "b"]), {
        parent: ["a", "b"],
      });
    });

    it("refuses a flag it does not have by its name alone, as every command does", () => {
      for (const [args, flag] of [
        [["--force"], "--force"],
        [["--yes"], "--yes"],
        [["-y"], "-y"],
        [["--quiet"], "--quiet"],
        [["--compatibility"], "--compatibility"],
        [[`--account=${OPERATOR}`, `--typo=${OPERATOR}`], "--typo"],
        [["--typo", OPERATOR], "--typo"],
        [["--toString"], "--toString"],
      ])
        assert.throws(
          () => flags(args),
          (error) =>
            error instanceof UnknownFlag &&
            error.message == `unknown or unexpected option: ${flag}`,
          args.join(" "),
        );
      const result = spawnSync(
        process.execPath,
        [
          path.join(cliDir, "blossm/bin/blossm"),
          ...["project", "setup", "-e", "development", `--typo=${OPERATOR}`],
        ],
        { cwd: os.tmpdir(), encoding: "utf8", env: { PATH: "" } },
      );
      assert.equal(result.status, 1);
      assert.match(
        result.stderr,
        /unknown or unexpected option: --typo error\n$/,
      );
      assert(!result.stderr.includes(OPERATOR));
    });

    it("refuses a word that is no flag and a flag with nothing after it", () => {
      for (const args of [
        ["--adopt"],
        ["--core-project"],
        ["--adopt-core"],
        ["--project"],
        ["--apply=yes"],
        [store],
        ["--account", OPERATOR, OPERATOR],
      ])
        assert.throws(
          () => flags(args),
          (error) =>
            error instanceof Refusal &&
            // What was typed is not said back: it can be an address.
            !error.message.includes(OPERATOR) &&
            /^"\$\(yarn --silent bin blossm\)" project setup takes: "\$\(yarn --silent bin blossm\)" project setup -e <env> --for <procedure> --project <project-id> --account <operator> --parent <organizations\/<id>\|folders\/<id>> --billing-account <id> \[--plan \| --apply --adopt <project-id>\] \[--confirm-sql-roles <instance>\] \[--core-project <core-project-id> \[--adopt-core <core-project-id>\]\] \[--service-subnet-range <CIDR>\]\.$/.test(
              error.message,
            ),
          args.join(" "),
        );
    });

    const refused = async (options, message, cwd) => {
      const state = made();
      await assert.rejects(
        ran(state, { cwd: cwd ?? workspace(), ...options }),
        (error) =>
          error instanceof Refusal &&
          message.test(error.message) &&
          !error.message.includes(OPERATOR),
        `${message}`,
      );
      return state;
    };
    // Refused with nothing asked of gcloud, read or change.
    const nothingAsked = async (options, message, cwd) => {
      const stand = gcloud(made());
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
        (error) =>
          error instanceof Refusal &&
          message.test(error.message) &&
          !error.message.includes(BILLING) &&
          !error.message.includes(PARENT.split("/")[1]),
        `${message}`,
      );
      assert.deepEqual(stand.ran, []);
    };

    it("refuses, before it reads, without the environment, the procedure, the project or the account", async () => {
      for (const absent of ["env", "target", "project", "account"])
        await nothingAsked(
          { [absent]: undefined },
          /^Name the environment, the procedure, the project and the account: -e <env> --for <procedure> --project <project-id> --account <operator>\.$/,
        );
      await refused({ account: "" }, /^Name the environment/);
    });

    it("refuses --plan with --apply, --adopt without --apply, and --apply without the project adopted by name", async () => {
      await nothingAsked(
        { plan: true, apply: true, adopt: P },
        /^--plan and --apply are not given together\.$/,
      );
      for (const options of [{ adopt: P }, { plan: true, adopt: P }])
        await nothingAsked(options, /^--adopt is given with --apply only\.$/);
      for (const adopt of [
        undefined,
        "",
        "another-project",
        `${P}-`,
        P.toUpperCase(),
      ])
        await nothingAsked(
          { apply: true, adopt },
          /^--apply changes a project only when --adopt names it too, exactly as --project does\.$/,
        );
    });

    it("refuses a project config.yaml does not name, however it is adopted", async () => {
      await nothingAsked(
        { project: "another-project", apply: true, adopt: "another-project" },
        /^config\.yaml's development project is not another-project\.$/,
      );
      await nothingAsked(
        { env: "production" },
        /^config\.yaml names no project for production\.$/,
      );
    });

    it("refuses, before it reads, without what the project is under and who pays, each given once and in its form", async () => {
      const NAME =
        /^Name what the project is under and the account that pays for it: --parent <organizations\/<id>\|folders\/<id>> --billing-account <id>\.$/;
      for (const [given, message] of [
        [{ parent: undefined }, NAME],
        [{ billingAccount: undefined }, NAME],
        [{ parent: undefined, billingAccount: undefined }, NAME],
        [{ parent: [] }, NAME],
        [
          { parent: "" },
          /^--parent must be organizations\/<id> or folders\/<id>\.$/,
        ],
        [{ parent: "projects/123" }, /^--parent must be/],
        [{ parent: [PARENT, PARENT] }, /^--parent is given once\.$/],
        [
          { billingAccount: "" },
          /^--billing-account must be a billing account id\.$/,
        ],
        [
          { billingAccount: `billingAccounts/${BILLING}` },
          /^--billing-account must be/,
        ],
        [
          { billingAccount: [BILLING, "9F8E7D-6C5B4A-392817"] },
          /^--billing-account is given once\.$/,
        ],
      ])
        for (const mode of [{}, { plan: true }, { apply: true, adopt: P }]) {
          const stand = gcloud(made());
          await assert.rejects(
            setup({
              target: store,
              env: "development",
              project: P,
              account: OPERATOR,
              parent: PARENT,
              billingAccount: BILLING,
              cwd: workspace(),
              run: stand.run,
              ...mode,
              ...given,
            }),
            (error) =>
              error instanceof Refusal &&
              message.test(error.message) &&
              // What was given is not said back.
              !/123|0A1B2C|9F8E7D|987654321098/.test(error.message),
            JSON.stringify(given),
          );
          assert.deepEqual(stand.ran, []);
        }
    });

    it("would change nothing, and exit 3, were a parent or an account ever left to a person: which needing both rules out", async () => {
      // Past setup's own refusal, at what it plans from.
      for (const given of [
        { parent: null, billingAccount: BILLING },
        { parent: PARENT, billingAccount: null },
      ]) {
        const loaded = load({
          target: store,
          env: "development",
          project: P,
          cwd: numbered(),
        });
        const found = await slice({
          ...loaded,
          ...given,
          account: OPERATOR,
          ...reader({ projects: [P], run: gcloud(done()).run }),
        });
        assert.deepEqual(
          found.blocking.map(({ status }) => status),
          ["EXTERNAL"],
        );
        assert.equal(code(found), 3);
        // With something to change as well, it still changes nothing.
        const unmade = await slice({
          ...load({ target: store, env: "development", cwd: workspace() }),
          ...given,
          account: OPERATOR,
          ...reader({ projects: [P], run: gcloud(made()).run }),
        });
        assert.deepEqual(unmade.actions, []);
        assert.notDeepEqual(unmade.planned, []);
      }
    });

    it("refuses a config.yaml that says what the project is under or who pays, and one that is malformed", async () => {
      const setupOf = (change) =>
        configured((gcp) => change(gcp.projectSetup.development, gcp));
      for (const [change, message] of [
        [
          (choices) => (choices.parent = PARENT),
          /^config\.yaml vendors\.cloud\.gcp\.projectSetup\.development\.parent is not a choice project setup has\.$/,
        ],
        [
          (choices) => (choices.parent = null),
          /projectSetup\.development\.parent is not a choice project setup has\.$/,
        ],
        [
          (choices) => (choices.billingAccount = BILLING),
          /projectSetup\.development\.billingAccount is not a choice project setup has\.$/,
        ],
        [
          (choices) => (choices.force = true),
          /projectSetup\.development\.force is not a choice project setup has\.$/,
        ],
        [
          (choices) => (choices.cloudSql.cpu = "many"),
          /projectSetup\.development\.cloudSql\.cpu must be a whole number of cores\.$/,
        ],
      ])
        await nothingAsked({ apply: true, adopt: P }, message, setupOf(change));
      // The database's choices may wait: they are another step's. And with
      // nothing said of the project's making at all there is nothing to
      // refuse: setup reads none of it.
      const result = await ran(made());
      assert.equal(result.code, 1);
      const unsaid = await ran(made(), {
        cwd: configured((gcp) => delete gcp.projectSetup),
      });
      assert.equal(unsaid.code, 1);
    });

    it("refuses a registry that is not the one it would make, in name, place or kind", async () => {
      const expected = new RegExp(
        `^config\\.yaml vendors\\.cloud\\.gcp\\.registries\\.development must be ${R}-docker\\.pkg\\.dev/${P}/blossm, the registry project setup makes\\.$`,
      );
      for (const registry of [
        `${R}-docker.pkg.dev/${P}/images`,
        `europe-west1-docker.pkg.dev/${P}/blossm`,
        `${R}-docker.pkg.dev/another-project/blossm`,
      ])
        await nothingAsked(
          { apply: true, adopt: P },
          expected,
          configured((gcp) => (gcp.registries.development = registry)),
        );
      assert.equal(names.registry(R, P), `${R}-docker.pkg.dev/${P}/blossm`);
    });

    it("refuses a build identity or a bucket that is not the one it would make, and says none of them back", async () => {
      for (const [change, message] of [
        [
          (gcp) =>
            (gcp.buildServiceAccounts.development = `deployer-sentinel@${P}.iam.gserviceaccount.com`),
          new RegExp(
            `^config\\.yaml vendors\\.cloud\\.gcp\\.buildServiceAccounts\\.development must be the address of the service account blossm-build in ${P}, the build identity project setup makes\\.$`,
          ),
        ],
        [
          (gcp) =>
            (gcp.buildServiceAccounts.development =
              "blossm-build@elsewhere-sentinel.iam.gserviceaccount.com"),
          /buildServiceAccounts\.development must be the address of the service account blossm-build in/,
        ],
        [
          (gcp) => (gcp.secretsBuckets.development = "bucket-sentinel"),
          new RegExp(
            `^config\\.yaml vendors\\.cloud\\.gcp\\.secretsBuckets\\.development must be ${SECRETS}, the secrets bucket project setup makes\\.$`,
          ),
        ],
        [
          (gcp) => delete gcp.secretsBuckets,
          /secretsBuckets\.development must be /,
        ],
        [
          (gcp) => (gcp.secretsBuckets.development = null),
          /secretsBuckets\.development must be /,
        ],
        [
          (gcp) => (gcp.rolesBuckets.development = "bucket-sentinel"),
          new RegExp(
            `^config\\.yaml vendors\\.cloud\\.gcp\\.rolesBuckets\\.development must be ${ROLES}, the roles bucket project setup makes\\.$`,
          ),
        ],
        [
          (gcp) => delete gcp.rolesBuckets.development,
          /rolesBuckets\.development must be /,
        ],
        // Each other's name is not its own.
        [
          (gcp) => (gcp.rolesBuckets.development = SECRETS),
          /rolesBuckets\.development must be /,
        ],
      ]) {
        const stand = gcloud(made());
        for (const mode of [{}, { apply: true, adopt: P }])
          await assert.rejects(
            setup({
              target: store,
              env: "development",
              project: P,
              account: OPERATOR,
              parent: PARENT,
              billingAccount: BILLING,
              cwd: configured(change),
              run: stand.run,
              ...mode,
            }),
            (error) =>
              error instanceof Refusal &&
              message.test(error.message) &&
              !/sentinel|@|gserviceaccount/.test(error.message),
            `${message}`,
          );
        assert.deepEqual(stand.ran, []);
      }
      // What `blossm init` writes is what it makes.
      const { gcp } = yaml.parse(
        fs.readFileSync(path.join(starter, "config.yaml"), "utf8"),
      ).vendors.cloud;
      assert.deepEqual(
        [
          gcp.buildServiceAccounts.development,
          gcp.secretsBuckets.development,
          gcp.rolesBuckets.development,
        ],
        [BUILD, SECRETS, ROLES],
      );
    });

    it("refuses what the current profile does not have: a shared identity, the default build account, GCR and a connector left unsaid", async () => {
      for (const [change, message] of [
        [
          (gcp) =>
            (gcp.runtimeServiceAccounts = {
              development: `shared@${P}.iam.gserviceaccount.com`,
            }),
          /runtimeServiceAccounts must be removed/,
        ],
        [
          (gcp) => delete gcp.buildServiceAccounts,
          /buildServiceAccounts\.development must be the email/,
        ],
        [
          (gcp) => (gcp.registries.development = `us.gcr.io/${P}`),
          /registries\.development must be an Artifact Registry path/,
        ],
        [
          (gcp) => (gcp.vpcConnectors = { development: null }),
          /vpcConnectors must be removed/,
        ],
      ])
        await nothingAsked(
          { apply: true, adopt: P },
          message,
          configured(change),
        );
      await nothingAsked({ target: "services/nowhere" }, /no blossm\.yaml/);
      const cwd = workspace();
      fs.writeFileSync(
        path.join(cwd, store, "blossm.yaml"),
        "domain: bird\nservice: animals\nprocedure: event-store\n",
      );
      await nothingAsked({}, /blossm\.yaml runtimeServiceAccounts/, cwd);
    });
  });

  describe("a plan", () => {
    it("says what it would do to a project that was just made, and does none of it", async () => {
      const state = made();
      const before = structuredClone(state);
      const result = await ran(state);
      assert.deepEqual(result.statuses, {
        ...READY,
        ...UNHELD,
        [`project ${P}`]: "MISSING",
        APIs: "MISSING",
        "registry blossm": "MISSING",
      });
      assert.deepEqual(result.actions, [
        "apis",
        "registry",
        "number",
        ...AFTER.map(idOf),
      ]);
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), []);
      assert.deepEqual(state, before);
      assert.equal(numberIn(result.cwd), null);
      const width = `source bucket ${SOURCE}`.length;
      const row = (status, what, detail) =>
        `${status.padEnd(7)}  ${what.padEnd(width)}  ${detail}`.trimEnd();
      assert.equal(
        result.text,
        `${[
          row(
            "MISSING",
            `project ${P}`,
            "config.yaml's computeUrlIds.development is not written",
          ),
          row("READY", "parent", "under the parent given"),
          row("READY", "billing", ""),
          row("READY", "billing account", "linked to the account given"),
          row(
            "MISSING",
            "APIs",
            `not enabled: ${apis.baseline
              .filter((name) => !state.apis.includes(name))
              .join(", ")}`,
          ),
          row(
            "MISSING",
            "registry blossm",
            `not read: ${REGISTRY} is not enabled`,
          ),
          row(
            "MISSING",
            "build identity",
            "not read: iam.googleapis.com is not enabled",
          ),
          row(
            "MISSING",
            "push identity",
            "not read: iam.googleapis.com is not enabled",
          ),
          row(
            "MISSING",
            "build identity's project roles",
            "lacks roles/logging.logWriter, roles/run.admin, roles/cloudtasks.queueAdmin, roles/pubsub.admin, roles/cloudscheduler.admin, roles/cloudkms.admin",
          ),
          row(
            "MISSING",
            "build identity writes to the registry",
            "lacks roles/artifactregistry.writer",
          ),
          row("MISSING", `source bucket ${SOURCE}`, "not there"),
          row(
            "MISSING",
            "build identity on the source bucket",
            "lacks roles/storage.objectViewer",
          ),
          row("MISSING", `secrets bucket ${SECRETS}`, "not there"),
          row(
            "MISSING",
            "build identity on the secrets bucket",
            "lacks roles/storage.admin",
          ),
          row("MISSING", `roles bucket ${ROLES}`, "not there"),
          row(
            "MISSING",
            "build identity on the roles bucket",
            "lacks roles/storage.admin",
          ),
          row(
            "MISSING",
            "key ring secrets-bucket",
            "not read: cloudkms.googleapis.com is not enabled",
          ),
          row(
            "MISSING",
            "operator makes and uses a secret's key",
            "lacks roles/cloudkms.admin, roles/cloudkms.cryptoKeyEncrypter",
          ),
          row(
            "MISSING",
            "operator's project roles",
            "lacks roles/cloudbuild.builds.editor, roles/serviceusage.serviceUsageConsumer, roles/logging.viewer, roles/cloudquotas.viewer, roles/storage.bucketViewer",
          ),
          row(
            "MISSING",
            "operator acts as the build identity",
            "lacks roles/iam.serviceAccountUser",
          ),
          row(
            "MISSING",
            "operator uploads a build's source",
            "lacks roles/storage.objectAdmin",
          ),
          row(
            "MISSING",
            "operator stores a secret",
            "lacks roles/storage.objectAdmin",
          ),
          row(
            "MISSING",
            "build identity acts as the push identity",
            "lacks roles/iam.serviceAccountUser",
          ),
          row("READY", "setup authority", ""),
          row("READY", "slice 4 setup authority", ""),
        ].join("\n")}

Plan:
  1. enable the baseline APIs
     gcloud services enable ${apis.baseline.join(" ")} --project=${P} --account=<selected-account> --format=none
  2. create the registry blossm
     gcloud artifacts repositories create blossm --repository-format=docker --location=${R} --project=${P} --account=<selected-account> --format=none
  3. write the project's number to config.yaml
     ${NUMBER}: ${N}
${steps(AFTER, 4)}

Nothing was changed. To make these changes: --apply --adopt ${P}`,
      );
      // The same with --plan said.
      const stated = await ran(made(), { plan: true });
      assert.equal(stated.text, result.text);
      assert.deepEqual(stated.changes(), []);
    });

    it("makes exactly the reads of one look, each once, as the account named and of the project named", async () => {
      assert.deepEqual(given(await ran(open())), looks(open()).map(read));
      // Of a project that holds it all: the baseline's five, then these, in
      // this order.
      assert.deepEqual(given(await ran(done(), { cwd: numbered() })), [
        ...reads.map(read),
        ...[
          `iam service-accounts describe ${BUILD}`,
          `iam service-accounts describe ${PUSH}`,
          `artifacts repositories get-iam-policy blossm --location=${R}`,
          `storage buckets describe gs://${SOURCE} --raw`,
          `storage buckets get-iam-policy gs://${SOURCE}`,
          `storage buckets describe gs://${SECRETS} --raw`,
          `storage buckets get-iam-policy gs://${SECRETS}`,
          `storage buckets describe gs://${ROLES} --raw`,
          `storage buckets get-iam-policy gs://${ROLES}`,
          "kms keyrings describe secrets-bucket --location=global",
          "kms keyrings get-iam-policy secrets-bucket --location=global",
          `iam service-accounts get-iam-policy ${BUILD}`,
          `iam service-accounts get-iam-policy ${PUSH}`,
        ].map((line) => read(`${line} --project=${P}`)),
      ]);
      // Resource Manager's reads are charged to the project itself.
      assert.deepEqual(
        reads.filter((line) => line.includes("--billing-project")),
        [DESCRIBE, POLICY],
      );
    });

    it("does not read the registry of a project that has Artifact Registry off", async () => {
      const result = await ran(made());
      // Nor an identity with IAM off, nor the key ring with Cloud KMS off:
      // only the buckets, since Cloud Storage is on.
      assert.deepEqual(given(result), [
        ...reads.slice(0, 4).map(read),
        ...[SOURCE, SECRETS, ROLES].map((name) =>
          read(`storage buckets describe gs://${name} --raw --project=${P}`),
        ),
      ]);
      assert.deepEqual(
        [
          result.by["registry blossm"].status,
          result.by["registry blossm"].actions,
        ],
        ["MISSING", ["registry"]],
      );
      for (const [what, action, api] of [
        ["build identity", "buildIdentity", "iam"],
        ["push identity", "pushIdentity", "iam"],
        ["key ring secrets-bucket", "secretsRing", "cloudkms"],
      ])
        assert.deepEqual(
          [
            result.by[what].status,
            result.by[what].detail,
            result.by[what].actions,
          ],
          [
            "MISSING",
            `not read: ${api}.googleapis.com is not enabled`,
            [action],
          ],
        );
      // Nor where what is on could not be read: then nothing is known of it.
      const state = made();
      state.faults[SERVICES] = denied;
      const unknown = await ran(state);
      assert.deepEqual(given(unknown), reads.slice(0, 4).map(shared).map(read));
      for (const what of [
        "registry blossm",
        "build identity",
        "build identity writes to the registry",
        `source bucket ${SOURCE}`,
        "operator uploads a build's source",
        "key ring secrets-bucket",
        "build identity acts as the push identity",
      ])
        assert.deepEqual(
          [unknown.by[what].status, unknown.by[what].detail],
          ["UNKNOWN", "not read: the project's APIs could not be read"],
          what,
        );
      assert.equal(unknown.code, 2);
    });

    it("plans only what is missing", async () => {
      // The APIs alone, for each API alone. What needs one that is off
      // cannot be read: it is planned for, and found to be there only once
      // the API is on. With Service Usage off nothing says what is on, and
      // every API is taken to be off.
      const unread = {
        [REGISTRY]: ["registry", "buildRegistryWrite"],
        "iam.googleapis.com": [
          "buildIdentity",
          "pushIdentity",
          "buildActsAsPush",
          "operatorActsAsBuild",
        ],
        "storage.googleapis.com": [
          "sourceBucket",
          "secretsBucket",
          "rolesBucket",
          "buildOnSourceBucket",
          "buildOnSecretsBucket",
          "buildOnRolesBucket",
          "operatorOnSourceBucket",
          "operatorOnSecretsBucket",
        ],
        "cloudkms.googleapis.com": ["secretsRing", "operatorOnSecretsRing"],
      };
      for (const off of apis.baseline) {
        const state = done();
        state.apis = state.apis.filter((name) => name != off);
        const result = await ran(state, { cwd: numbered() });
        const blind = off == apis.quota[0];
        const rows = blind ? Object.values(unread).flat() : (unread[off] ?? []);
        assert.deepEqual(
          result.actions,
          Object.keys(changes).filter(
            (id) => id == "apis" || rows.includes(id.split(":")[0]),
          ),
          off,
        );
        assert.equal(
          result.by.APIs.detail,
          `not enabled: ${blind ? apis.baseline.join(", ") : off}`,
        );
        assert.equal(result.code, 1);
      }
      // The registry alone: one of another name or in another place is not
      // it, and neither is what is held on one.
      const elsewhere = done();
      elsewhere.repositories = {
        [`${R}/images`]: elsewhere.repositories[`${R}/blossm`],
        "europe-west1/blossm": { format: "DOCKER", bindings: [] },
      };
      assert.deepEqual((await ran(elsewhere, { cwd: numbered() })).actions, [
        "registry",
        "buildRegistryWrite:roles/artifactregistry.writer",
      ]);
      // The number alone.
      const unwritten = await ran(done());
      assert.deepEqual(unwritten.actions, ["number"]);
      assert.match(
        unwritten.text,
        /\nPlan:\n {2}1\. write the project's number/,
      );
    });

    it("says No changes, and exits 0, for a project that holds it all", async () => {
      const result = await ran(done(), { cwd: numbered() });
      assert.deepEqual(result.statuses, READY);
      assert.deepEqual(result.actions, []);
      assert.equal(result.code, 0);
      assert.match(result.text, /\n\nNo changes\.$/);
      assert.deepEqual(result.changes(), []);
    });
  });

  // Each of these is tried with --apply and the project adopted, which is
  // all it takes to change a project that is not held back.
  describe("what holds it back from changing anything", () => {
    const heldBack = async (
      name,
      change,
      expected,
      code,
      cwd = workspace(),
    ) => {
      const state = open();
      change(state);
      const before = structuredClone({ ...state, faults: {} });
      const number = numberIn(cwd);
      const result = await applied(state, { cwd });
      assert.deepEqual(result.changes(), [], name);
      assert.deepEqual({ ...state, faults: {} }, before, name);
      assert.equal(result.code, code, name);
      for (const [what, status] of Object.entries(expected))
        assert.equal(result.by[what].status, status, `${name}: ${what}`);
      assert.deepEqual(result.actions, [], name);
      assert.match(
        result.text,
        /\n\nNothing is changed while these are not READY: [a-zA-Z0-9 '_-]+(, [a-zA-Z0-9 '_-]+)*\.$/,
        name,
      );
      assert(!result.text.includes("Plan:"), name);
      assert.equal(numberIn(cwd), number, name);
      return result;
    };

    it("a role the operator does not hold outright, each of the three alone", async () => {
      for (const role of baseline.roles) {
        const result = await heldBack(
          role,
          (state) => (state.roles = state.roles.filter((held) => held != role)),
          { "setup authority": "MISSING" },
          1,
        );
        // Only the role's name is said. Two of the three are asked for
        // what comes after the baseline as well.
        assert.equal(result.by["setup authority"].detail, `lacks ${role}`);
        assert.match(
          result.text,
          role == "roles/serviceusage.serviceUsageAdmin"
            ? /are not READY: setup authority\.$/
            : /are not READY: setup authority, slice 4 setup authority\.$/,
        );
      }
      // Held under a condition, through a group or by another: not held.
      for (const binding of [
        (role) => ({
          role,
          members: [member],
          condition: { title: "for a while", expression: "true" },
        }),
        (role) => ({ role, members: ["group:operators@example.test"] }),
        (role) => ({ role, members: [`serviceAccount:${OPERATOR}`] }),
      ]) {
        const result = await heldBack(
          "not outright",
          (state) => {
            state.roles = [];
            state.bindings.push(...baseline.roles.map(binding));
          },
          { "setup authority": "MISSING" },
          1,
        );
        assert.equal(
          result.by["setup authority"].detail,
          `lacks ${baseline.roles.join(", ")}`,
        );
      }
    });

    it("an operator who is the project's Owner or Editor", async () => {
      for (const role of ["roles/owner", "roles/editor"]) {
        const result = await heldBack(
          role,
          (state) => state.roles.push(role),
          { "setup authority": "DRIFT" },
          1,
        );
        assert.equal(result.by["setup authority"].detail, `holds ${role}`);
      }
    });

    it("a read that is refused, for each of the five reads", async () => {
      for (const line of reads) {
        const result = await heldBack(
          line,
          (state) => (state.faults[line] = denied),
          {},
          2,
        );
        const statuses = Object.values(result.statuses);
        assert(statuses.includes("UNKNOWN"), line);
      }
      const policy = await heldBack(
        "policy",
        (state) => (state.faults[POLICY] = denied),
        { "setup authority": "UNKNOWN" },
        2,
      );
      assert.equal(
        policy.by["setup authority"].detail,
        "permission denied, or the API is not enabled: roles/browser and roles/serviceusage.serviceUsageConsumer would let it be read",
      );
    });

    it("a refusal whose words say not found, which is never taken for absence", async () => {
      const refusal = failure(
        "PERMISSION_DENIED: Permission denied on resource, or it was not found (NOT_FOUND)",
      );
      for (const [line, what] of [
        [REPOSITORY, "registry blossm"],
        [DESCRIBE, `project ${P}`],
        [SERVICES, "APIs"],
        [BILLED, "billing"],
      ]) {
        const result = await heldBack(
          line,
          (state) => (state.faults[line] = refusal),
          { [what]: "UNKNOWN" },
          2,
        );
        assert.match(result.by[what].detail, /^permission denied/);
      }
      // Whereas a registry that is plainly not there is its to make.
      const plain = await ran(open());
      assert.equal(plain.by["registry blossm"].detail, "not there");
      assert(plain.actions.includes("registry"));
    });

    it("a read that gives no answer, an answer that is not whole, a login that has expired and a limit on asking", async () => {
      for (const [fault, detail] of [
        [silent(), "gcloud gave no answer in a minute"],
        [() => "{", "the answer was incomplete"],
        [
          failure("Please run: gcloud auth login to obtain new credentials"),
          "the login has expired or is missing: run `gcloud auth login`",
        ],
        [
          failure("RESOURCE_EXHAUSTED: Quota exceeded"),
          "rate limited: run it again in a minute",
        ],
        [
          Object.assign(new Error("spawn"), { code: "ENOENT" }),
          "gcloud is not installed, or is not on the PATH",
        ],
      ]) {
        const result = await heldBack(
          detail,
          (state) => (state.faults[SERVICES] = fault),
          { APIs: "UNKNOWN" },
          2,
        );
        assert.equal(result.by.APIs.detail, detail);
      }
    });

    it("a project that is not there, is not ACTIVE, is under another parent or has another number", async () => {
      await heldBack(
        "gone",
        (state) => delete state.project,
        { [`project ${P}`]: "MISSING", billing: "MISSING" },
        1,
      );
      await heldBack(
        "deleted",
        (state) => (state.project.lifecycleState = "DELETE_REQUESTED"),
        { [`project ${P}`]: "DRIFT" },
        1,
      );
      for (const parent of [
        { type: "organization", id: "111111111111" },
        { type: "folder", id: PARENT.split("/")[1] },
        undefined,
      ]) {
        const result = await heldBack(
          "parent",
          (state) => (state.project.parent = parent),
          { parent: "DRIFT" },
          1,
        );
        assert.equal(result.by.parent.detail, "under a different parent");
        assert(!result.text.includes("111111111111"));
      }
      // A number config.yaml already holds, which is not this project's.
      const other = await heldBack(
        "number",
        (state) => (state.project.projectNumber = "210987654321"),
        { [`project ${P}`]: "DRIFT" },
        1,
        numbered(),
      );
      assert.equal(numberIn(other.cwd), Number(N));
      assert.equal(
        other.by[`project ${P}`].detail,
        "its number is not config.yaml's computeUrlIds.development",
      );
    });

    it("billing that is off, or that another account pays", async () => {
      await heldBack(
        "off",
        (state) => (state.billing = { billingEnabled: false }),
        { billing: "MISSING", "billing account": "MISSING" },
        1,
      );
      const other = await heldBack(
        "another",
        (state) =>
          (state.billing.billingAccountName =
            "billingAccounts/9F8E7D-6C5B4A-392817"),
        { billing: "READY", "billing account": "DRIFT" },
        1,
      );
      assert.equal(
        other.by["billing account"].detail,
        "linked to a different account",
      );
      assert(!other.text.includes("9F8E7D"));
    });

    it("a registry that is there and is not Docker", async () => {
      const result = await heldBack(
        "maven",
        (state) => (state.repositories[`${R}/blossm`] = { format: "MAVEN" }),
        { "registry blossm": "DRIFT" },
        1,
      );
      assert.equal(result.by["registry blossm"].detail, "not Docker");
    });
  });

  describe("applying", () => {
    it("enables the APIs, then creates the registry, then writes the number, and checks again", async () => {
      const state = made();
      const cwd = workspace();
      const file = path.join(cwd, "config.yaml");
      fs.chmodSync(file, 0o640);
      const before = fs.readFileSync(file, "utf8");
      const result = await applied(state, { cwd });
      // In order: what it read, and after each change the whole project
      // read again, each thing only once its API was on and its policy only
      // once it was there.
      looked(result);
      assert.deepEqual(given(result).slice(0, 8), [
        ...looks(made()).map(read),
        ENABLING,
      ]);
      assert.deepEqual(result.changes(), [ENABLED, CREATED, ...AFTER]);
      // The project holds exactly what setup is to leave it with.
      const sorted = (project) => ({
        ...project,
        apis: [...project.apis].sort(),
      });
      assert.deepEqual(sorted(state), sorted(done()));
      assert.deepEqual(result.statuses, READY);
      assert.equal(result.code, 0);
      const width = `source bucket ${SOURCE}`.length;
      assert.equal(
        result.text,
        `Changed:
  done     enable the baseline APIs
  done     create the registry blossm
  done     write the project's number to config.yaml
${did(AFTER)}

${Object.keys(READY)
  .map((what) =>
    `READY  ${what.padEnd(width)}  ${{ parent: "under the parent given", "billing account": "linked to the account given" }[what] ?? ""}`.trimEnd(),
  )
  .join("\n")}

Every row is READY.`,
      );
      // config.yaml differs by the number alone, and is the file it was.
      assert.equal(
        fs.readFileSync(file, "utf8"),
        before.replace(/^( +development:)$/m, `$1 ${N}`),
      );
      assert.equal(numberIn(cwd), Number(N));
      assert.equal(fs.statSync(file).mode & 0o777, 0o640);
      assert.deepEqual(fs.readdirSync(cwd), fs.readdirSync(starter));
    });

    it("changes nothing and reads once when run again", async () => {
      const state = made();
      const cwd = workspace();
      await applied(state, { cwd });
      const held = structuredClone(state);
      const text = fs.readFileSync(path.join(cwd, "config.yaml"), "utf8");
      for (const again of [ran, applied]) {
        const result = await again(state, { cwd });
        assert.equal(result.code, 0);
        assert.deepEqual(result.changes(), []);
        assert.equal(result.ran.length, looks(state).length);
        assert.equal(result.ran.length, 18);
        assert.match(result.text, /\n\nNo changes\.$/);
        assert.deepEqual(result.statuses, READY);
      }
      assert.deepEqual(state, held);
      assert.equal(
        fs.readFileSync(path.join(cwd, "config.yaml"), "utf8"),
        text,
      );
      // With the roles for changing it taken away again, there is still
      // nothing to change, and so nothing they are needed for. What the
      // operator holds to deploy stays.
      const standing_ = GIVES.filter(
        ([on, who]) => on == "project" && who == member,
      ).map(([, , role]) => role);
      state.roles = ["roles/browser", ...standing_];
      const revoked = await applied(state, { cwd });
      assert.equal(revoked.code, 0);
      for (const what of ["setup authority", "slice 4 setup authority"])
        assert.deepEqual(revoked.by[what], {
          ...revoked.by[what],
          status: "READY",
          detail: "not needed: there is nothing to change",
        });
      // An Owner is still said to be one.
      state.roles.push("roles/owner");
      const owner = await applied(state, { cwd });
      assert.equal(owner.code, 1);
      assert.equal(owner.by["setup authority"].status, "DRIFT");
    });

    it("stops at an API enablement that only partly happened, and finishes when run again", async () => {
      const state = made();
      const cwd = workspace();
      state.faults[ENABLE] = (project) => {
        project.apis.push(...apis.baseline.slice(0, 5));
        throw failure("INTERNAL: the operation did not finish");
      };
      const first = await applied(state, { cwd });
      assert.deepEqual(first.changes(), [ENABLED]);
      assert.deepEqual(first.statuses, {
        ...READY,
        ...UNHELD,
        [`project ${P}`]: "MISSING",
        APIs: "MISSING",
        "registry blossm": "MISSING",
      });
      assert.equal(first.code, 1);
      assert.equal(numberIn(cwd), null);
      assert.deepEqual(state.repositories, {});
      assert.match(
        first.text,
        /^Changed:\n {2}failed {3}enable the baseline APIs: gcloud did not do it\n {2}not run {2}create the registry blossm\n {2}not run {2}write the project's number to config\.yaml\n {2}not run {2}create the build identity blossm-build\n/,
      );
      assert.match(
        first.text,
        /\n\nNot every row is READY: plan again to see what is left\.$/,
      );
      // What it read again is what is said: the APIs that did come on are
      // not asked for.
      assert(!first.by.APIs.detail.includes(apis.baseline[0]));
      assert(first.by.APIs.detail.includes("sqladmin.googleapis.com"));

      state.faults = {};
      const second = await applied(state, { cwd });
      // The whole command again: enabling what is on does not fail.
      assert.deepEqual(second.changes(), [ENABLED, CREATED, ...AFTER]);
      assert.equal(second.code, 0);
      assert.deepEqual(second.statuses, READY);
      assert.equal(numberIn(cwd), Number(N));
    });

    it("tries only the registry again when only the registry failed", async () => {
      const state = made();
      const cwd = workspace();
      state.faults[CREATE] = denied;
      const first = await applied(state, { cwd });
      assert.deepEqual(first.changes(), [ENABLED, CREATED]);
      assert.equal(first.code, 1);
      assert.deepEqual(first.statuses, {
        ...READY,
        ...UNHELD,
        [`project ${P}`]: "MISSING",
        "registry blossm": "MISSING",
      });
      assert.match(
        first.text,
        /\n {2}done {5}enable the baseline APIs\n {2}failed {3}create the registry blossm: permission denied, or the API is not enabled\n {2}not run {2}write/,
      );
      assert.equal(numberIn(cwd), null);

      state.faults = {};
      const second = await applied(state, { cwd });
      assert.deepEqual(second.changes(), [CREATED, ...AFTER]);
      assert.equal(second.code, 0);
      assert.equal(numberIn(cwd), Number(N));
    });

    it("reads the registry again at once when its making fails, and goes on in the same run if it is there and Docker", async () => {
      // Made by another between the read and the command.
      const raced = async (format) => {
        const state = made();
        const cwd = workspace();
        state.faults[CREATE] = (project) => {
          project.repositories[`${R}/blossm`] = { format, bindings: [] };
          throw exists;
        };
        return { state, cwd, result: await applied(state, { cwd }) };
      };
      const docker = await raced("DOCKER");
      assert.deepEqual(docker.result.statuses, READY);
      assert.equal(docker.result.code, 0);
      assert.equal(numberIn(docker.cwd), Number(N));
      // Read again straight after the command, before the number is written.
      looked(docker.result);
      const lines = given(docker.result);
      assert.equal(lines[lines.indexOf(CREATING) + 1], read(SERVICES));
      assert.match(
        docker.result.text,
        /^Changed:\n {2}done {5}enable the baseline APIs\n {2}done {5}create the registry blossm\n {2}done {5}write the project's number to config\.yaml\n {2}done {5}create the build identity blossm-build\n/,
      );
      assert.match(docker.result.text, /\n\nEvery row is READY\.$/);

      const maven = await raced("MAVEN");
      assert.equal(maven.result.by["registry blossm"].status, "DRIFT");
      assert.equal(maven.result.code, 1);
      assert.equal(numberIn(maven.cwd), null);
      assert.match(
        maven.result.text,
        /\n {2}failed {3}create the registry blossm: gcloud did not do it\n {2}not run {2}write/,
      );
      // And it is never made over.
      maven.state.faults = {};
      const blocked = await applied(maven.state, { cwd: maven.cwd });
      assert.deepEqual(blocked.changes(), []);
      assert.equal(maven.state.repositories[`${R}/blossm`].format, "MAVEN");

      // No answer in time, with the registry made.
      const late = made();
      late.faults[CREATE] = (project, make) => {
        make();
        throw silent();
      };
      const made_ = await applied(late);
      assert.deepEqual(made_.statuses, READY);
      assert.equal(made_.code, 0);
      assert.equal(numberIn(made_.cwd), Number(N));
      assert.match(made_.text, /\n {2}done {5}create the registry blossm\n/);

      // No answer in time, and no registry: it is plainly still to make.
      const never = made();
      never.faults[CREATE] = silent();
      const unmade = await applied(never);
      assert.equal(unmade.by["registry blossm"].status, "MISSING");
      assert.equal(unmade.code, 1);
      assert.equal(numberIn(unmade.cwd), null);
      assert.match(
        unmade.text,
        /failed {3}create the registry blossm: gcloud gave no answer in a minute\n {2}not run {2}write/,
      );

      // No answer, and then no telling: nothing is proved.
      const unknown = made();
      unknown.faults[CREATE] = (project) => {
        project.faults[REPOSITORY] = denied;
        throw silent();
      };
      const unproved = await applied(unknown);
      assert.equal(unproved.by["registry blossm"].status, "UNKNOWN");
      assert.equal(unproved.code, 2);
      assert.equal(numberIn(unproved.cwd), null);
    });

    it("looks at the whole project again once the APIs are on, and stops at what it then finds", async () => {
      // A registry that could not be seen while its API was off.
      const hidden = async (format) => {
        const state = made();
        state.repositories[`${R}/blossm`] = { format, bindings: [] };
        return { state, result: await applied(state) };
      };
      const maven = await hidden("MAVEN");
      assert.deepEqual(maven.result.changes(), [ENABLED]);
      assert.equal(maven.result.by["registry blossm"].status, "DRIFT");
      assert.equal(maven.result.code, 1);
      assert.equal(numberIn(maven.result.cwd), null);
      assert.match(
        maven.result.text,
        /^Changed:\n {2}done {5}enable the baseline APIs\n {2}not run {2}create the registry blossm\n {2}not run {2}write the project's number to config\.yaml\n {2}not run {2}create the build identity blossm-build\n/,
      );
      // One that is as it should be is left as it is, and setup goes on.
      const docker = await hidden("DOCKER");
      assert.deepEqual(docker.result.changes(), [ENABLED, ...AFTER]);
      assert.equal(docker.result.code, 0);
      assert.equal(numberIn(docker.result.cwd), Number(N));
      assert.match(
        docker.result.text,
        /^Changed:\n {2}done {5}enable the baseline APIs\n {2}already {2}create the registry blossm\n {2}done {5}write the project's number to config\.yaml\n {2}done {5}create the build identity blossm-build\n/,
      );

      // A read that proves nothing, of the registry or of the project.
      for (const line of [REPOSITORY, DESCRIBE, POLICY, BILLED, SERVICES]) {
        const state = made();
        state.faults[ENABLE] = (project, make) => {
          make();
          project.faults[line] = denied;
        };
        const result = await applied(state);
        assert.deepEqual(result.changes(), [ENABLED], line);
        assert.equal(result.code, 2, line);
        assert.equal(numberIn(result.cwd), null, line);
        assert.deepEqual(state.repositories, {}, line);
      }
      // Another's number, seen only now.
      const other = made();
      other.faults[ENABLE] = (project, make) => {
        make();
        project.project.lifecycleState = "DELETE_REQUESTED";
      };
      const gone = await applied(other);
      assert.deepEqual(gone.changes(), [ENABLED]);
      assert.equal(gone.code, 1);
      assert.equal(numberIn(gone.cwd), null);

      // APIs whose enabling failed and that are all on when read again are
      // on: setup goes on in the same run.
      const lost = made();
      lost.faults[ENABLE] = (project, make) => {
        make();
        throw silent();
      };
      const sure = await applied(lost);
      assert.deepEqual(sure.changes(), [ENABLED, CREATED, ...AFTER]);
      assert.deepEqual(sure.statuses, READY);
      assert.equal(numberIn(sure.cwd), Number(N));
      assert.equal(sure.code, 0);
      assert.match(
        sure.text,
        /^Changed:\n {2}done {5}enable the baseline APIs\n {2}done {5}create the registry blossm\n {2}done {5}write/,
      );
      // But not past another row that then holds it back.
      const held = made();
      held.repositories[`${R}/blossm`] = { format: "MAVEN" };
      held.faults[ENABLE] = lost.faults[ENABLE];
      const stopped = await applied(held);
      assert.deepEqual(stopped.changes(), [ENABLED]);
      assert.equal(stopped.code, 1);
      assert.equal(numberIn(stopped.cwd), null);
      assert.match(
        stopped.text,
        /^Changed:\n {2}done {5}enable the baseline APIs\n {2}not run {2}create/,
      );

      // APIs said to be enabled that are not on when read again.
      const idle = made();
      idle.faults[ENABLE] = () => "";
      const still = await applied(idle);
      assert.deepEqual(still.changes(), [ENABLED]);
      assert.equal(still.code, 1);
      assert.match(
        still.text,
        /^Changed:\n {2}failed {3}enable the baseline APIs: not shown by what was read afterwards\n {2}not run {2}create/,
      );
    });
  });

  describe("a project with no API on yet", () => {
    const SHARED = reads.slice(0, 4).map(shared).map(read);
    // The baseline's three, then everything after them.
    const EVERYTHING = ["apis", "registry", "number", ...AFTER.map(idOf)];

    it("is read without being charged, and planned for from its APIs up", async () => {
      const state = bare();
      const before = structuredClone(state);
      const result = await ran(state);
      assert.deepEqual(given(result), SHARED);
      assert(!given(result).some((line) => line.includes("billing-project")));
      assert.deepEqual(result.statuses, {
        ...READY,
        ...UNHELD,
        [`project ${P}`]: "MISSING",
        APIs: "MISSING",
        "registry blossm": "MISSING",
      });
      assert.equal(
        result.by.APIs.detail,
        `not enabled: ${apis.baseline.join(", ")}`,
      );
      assert.deepEqual(result.actions, EVERYTHING);
      assert.equal(result.code, 1);
      assert.deepEqual(state, before);
    });

    it("is charged for its own reads once setup has its APIs on, and is finished in one run", async () => {
      const state = bare();
      const result = await applied(state);
      looked(result);
      assert.deepEqual(given(result).slice(0, 5), [...SHARED, ENABLING]);
      assert(
        given(result)
          .slice(5)
          .filter((line) => /^projects (describe|get-iam-policy) /.test(line))
          .every((line) => line.includes(`--billing-project=${P}`)),
      );
      assert.deepEqual(result.changes(), [ENABLED, CREATED, ...AFTER]);
      assert.deepEqual(result.statuses, READY);
      assert.equal(result.code, 0);
      assert.equal(numberIn(result.cwd), Number(N));
      assert.deepEqual(slept, []);
    });

    it("is not charged with only one of Service Usage and Cloud Resource Manager on", async () => {
      for (const one of apis.quota) {
        const state = { ...bare(), apis: [one] };
        const result = await ran(state);
        // Service Usage alone answers for the APIs. Without it they are
        // known to be off from how it refuses.
        assert.deepEqual(given(result), SHARED, one);
        assert.equal(result.code, 1, one);
        assert.deepEqual(result.actions, EVERYTHING, one);
      }
    });

    it("is not taken to have its APIs off by a refusal that does not say so of Service Usage and of it", async () => {
      for (const refusal of [
        usageOff("another-project"),
        failure(
          `PERMISSION_DENIED: reason: SERVICE_DISABLED service: cloudresourcemanager.googleapis.com consumer: projects/${P}`,
        ),
        failure(`PERMISSION_DENIED: The caller does not have permission (403)`),
        exhausted,
      ]) {
        const state = bare();
        state.faults[SERVICES] = refusal;
        const result = await applied(state);
        assert.equal(result.by.APIs.status, "UNKNOWN");
        assert.equal(result.code, 2);
        assert.deepEqual(result.changes(), []);
        assert.deepEqual(result.actions, []);
        assert.deepEqual(state.apis, []);
        // And is still not charged.
        assert(!given(result).some((line) => line.includes("billing-project")));
      }
    });

    it("waits a minute and asks once more when the shared project is asked too often", async () => {
      for (const line of [SERVICES, DESCRIBE, BILLED, POLICY]) {
        const state = bare();
        state.faults[line] = limited(1);
        const result = await applied(state);
        assert.equal(result.code, 0, line);
        assert.deepEqual(slept, [60_000], line);
        const asked = read(shared(line));
        assert.deepEqual(
          given(result).slice(0, 5),
          [
            ...SHARED.slice(0, SHARED.indexOf(asked) + 1),
            ...SHARED.slice(SHARED.indexOf(asked)),
          ],
          line,
        );
      }
    });

    it("changes nothing when it is asked too often a second time, and asks no third", async () => {
      for (const line of [SERVICES, DESCRIBE, BILLED, POLICY]) {
        const state = bare();
        state.faults[line] = limited(2);
        const result = await applied(state);
        assert.equal(result.code, 2, line);
        assert.deepEqual(slept, [60_000], line);
        assert.equal(given(result).length, 5, line);
        assert.deepEqual(result.changes(), [], line);
        assert.deepEqual(state.apis, [], line);
        assert(
          result.rows.some(
            ({ status, detail }) =>
              status == "UNKNOWN" &&
              detail == "rate limited: run it again in a minute",
          ),
          line,
        );
      }
    });

    it("does not wait or ask again for a read charged to the project", async () => {
      for (const line of [DESCRIBE, POLICY]) {
        const state = open();
        state.faults[line] = limited(1);
        const result = await applied(state);
        assert.equal(result.code, 2, line);
        assert.deepEqual(slept, [], line);
        assert.deepEqual(given(result), looks(open()).map(read), line);
      }
    });

    it("is stood in for by a gcloud that takes the first reads only one at a time and in their order", async () => {
      const argv = (line) => [...line.split(" "), "--format=json"];
      const together = gcloud(bare());
      const [first, second] = await Promise.allSettled([
        together.run(argv(SERVICES)),
        together.run(argv(BILLED)),
      ]);
      assert.equal(first.status, "rejected");
      assert.match(second.reason.message, /two of the first reads at once/);
      for (const order of [
        [BILLED],
        [SERVICES, BILLED],
        [SERVICES, shared(DESCRIBE), shared(POLICY)],
        [SERVICES, REPOSITORY],
      ]) {
        const { run } = gcloud(bare());
        const last = order.pop();
        for (const line of order) await run(argv(line)).catch(() => {});
        await assert.rejects(run(argv(last)), /out of its order/, last);
      }
      // The project's own reads, charged wrongly either way.
      const charged = gcloud(made());
      await charged.run(argv(SERVICES));
      await assert.rejects(
        charged.run(argv(shared(DESCRIBE))),
        /not charged to the project/,
      );
      const uncharged = gcloud(bare());
      await uncharged.run(argv(SERVICES)).catch(() => {});
      await assert.rejects(uncharged.run(argv(DESCRIBE)), (error) =>
        /PERMISSION_DENIED/.test(error.stderr),
      );
      // What needs an API that is off.
      const off = gcloud(bare(), { ordered: false });
      for (const line of [SERVICES, REPOSITORY, CREATED])
        await assert.rejects(off.run(argv(line)), (error) =>
          /SERVICE_DISABLED/.test(error.stderr),
        );
    });
  });

  describe("when config.yaml cannot be written", () => {
    it("leaves the project as it made it when config.yaml cannot be written, and writes it when run again", async () => {
      const state = made();
      const cwd = workspace();
      const result = await applied(state, {
        cwd,
        write: () => {
          throw Object.assign(new Error(`EACCES: ${LEAK}`), { code: "EACCES" });
        },
      });
      assert.equal(result.code, 70);
      assert.deepEqual(result.changes(), [ENABLED, CREATED]);
      assert.deepEqual(result.statuses, {
        ...READY,
        ...UNHELD,
        [`project ${P}`]: "MISSING",
      });
      // And goes no further: what comes after is not run.
      assert.match(
        result.text,
        /\n {2}failed {3}write the project's number to config\.yaml: config\.yaml could not be written \(EACCES\)\n {2}not run {2}create the build identity blossm-build\n/,
      );
      assert.equal(numberIn(cwd), null);

      const again = await applied(state, { cwd });
      assert.deepEqual(again.changes(), AFTER);
      assert.equal(again.code, 0);
      assert.equal(numberIn(cwd), Number(N));
      assert.match(
        again.text,
        /^Changed:\n {2}done {5}write the project's number to config\.yaml\n {2}done {5}create the build identity blossm-build\n/,
      );
    });
  });

  describe("the identities, buckets, key ring and roles that come after the baseline", () => {
    // What a change is found by: its command, as it is given but for its
    // account and its saying nothing.
    const key = (line) => line.replace(/ --format=none$/, "");
    // The read that says whether a change is done.
    const readOf = (line) =>
      line.startsWith("projects ")
        ? POLICY
        : `${line.split(" ").slice(0, 2).join(" ")} ${line.includes(" create ") ? "describe" : "get-iam-policy"}`;
    const sorted = (state) => ({
      ...state,
      apis: [...state.apis].sort(),
      faults: {},
    });
    // A project that holds it all but for one role one member is to hold.
    const lacking = ([on, who, role]) => {
      const state = done();
      if (on == "project" && who == member)
        state.roles = state.roles.filter((held) => held != role);
      else {
        const { bindings } = on == "project" ? state : policies(state)[on];
        const held = bindings.find(
          (binding) => binding.role == role && binding.members.includes(who),
        );
        held.members = held.members.filter((other) => other != who);
      }
      return state;
    };
    const AGENT = `serviceAccount:service-${N}@serverless-robot-prod.iam.gserviceaccount.com`;
    // A project whatever order its roles and members were given in.
    const normal = (state) =>
      JSON.parse(JSON.stringify(sorted(state)), (name, value) =>
        ["roles", "members"].includes(name) ? [...value].sort() : value,
      );

    it("plans them for a project that has the baseline and none of them, and does none of it", async () => {
      const state = based();
      const before = structuredClone(state);
      const result = await ran(state, { cwd: numbered() });
      assert.deepEqual(result.actions, AFTER.map(idOf));
      assert.equal(result.actions.length, 27);
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), []);
      assert.deepEqual(state, before);
      assert.deepEqual(result.statuses, { ...READY, ...UNHELD });
      // No policy of a thing that is not there was read.
      assert.deepEqual(given(result), looks(state).map(read));
      assert.equal(result.ran.length, 12);
      assert(
        !given(result).some((line) =>
          / (iam service-accounts|storage buckets|kms keyrings) get-iam-policy /.test(
            line,
          ),
        ),
      );
      assert(
        result.text.endsWith(
          `READY    setup authority
READY    slice 4 setup authority

Plan:
${steps(AFTER)}

Nothing was changed. To make these changes: --apply --adopt ${P}`,
        ),
      );
      // Six things, each before any role is given, and twenty-one roles.
      assert.deepEqual(AFTER.slice(0, 6), STANDING.slice(0, 6));
      assert.deepEqual(
        STANDING.slice(0, 6).map((line) =>
          key(line).replace(` --project=${P}`, ""),
        ),
        MAKES,
      );
      assert.match(
        result.text,
        /\nPlan:\n {2}1\. create the build identity blossm-build\n {5}gcloud iam service-accounts create blossm-build --display-name='Blossm build and deploy' --project=example-network-development --account=<selected-account> --format=none\n {2}2\. create the push identity cloud-run-pubsub-invoker\n/,
      );
      assert.match(
        result.text,
        /\n {2}7\. give the build identity roles\/logging\.logWriter on the project\n {5}gcloud projects add-iam-policy-binding example-network-development --member=<build-identity> --role=roles\/logging\.logWriter --condition=None --account=<selected-account> --format=none\n/,
      );
    });

    it("makes each thing, then gives each role, one at a time and in their order, and has nothing left to do", async () => {
      const state = based();
      const cwd = numbered();
      const result = await applied(state, { cwd });
      assert.deepEqual(result.changes(), AFTER);
      // After every one of them the whole project was read again.
      looked(result);
      assert.equal(result.between.length, AFTER.length + 1);
      assert.deepEqual(result.statuses, READY);
      assert.equal(result.code, 0);
      assert.deepEqual(sorted(state), sorted(done()));
      assert.equal(result.text.split("\n\n")[0], `Changed:\n${did(AFTER)}`);
      assert.match(result.text, /\n\nEvery row is READY\.$/);
      for (const again of [ran, applied]) {
        const second = await again(state, { cwd });
        assert.deepEqual(second.changes(), []);
        assert.equal(second.code, 0);
        assert.match(second.text, /\n\nNo changes\.$/);
        assert.deepEqual(given(second), looks(state).map(read));
      }
      assert.deepEqual(sorted(state), sorted(done()));
    });

    it("plans and gives one role alone where one alone is not held", async () => {
      for (const [index, pair] of GIVES.entries()) {
        const line = STANDING[6 + index];
        const state = lacking(pair);
        const result = await ran(state, { cwd: numbered() });
        // The one role the operator holds to run setup with is given with
        // the others' leave, which is then not held either.
        if (line.startsWith(`${ALREADY} `)) {
          assert.deepEqual(result.planned, [idOf(line)]);
          assert.deepEqual(result.actions, []);
          assert.equal(result.by["slice 4 setup authority"].status, "MISSING");
          continue;
        }
        assert.deepEqual(result.actions, [idOf(line)], line);
        assert.equal(result.code, 1);
        const made_ = await applied(state, { cwd: numbered() });
        assert.deepEqual(made_.changes(), [line]);
        assert.equal(made_.code, 0, line);
        assert.equal(made_.text.split("\n\n")[0], `Changed:\n${did([line])}`);
        // The same members hold the same roles as in a project that never
        // lacked it, in whatever order they were given.
        assert.deepEqual(normal(state), normal(done()), line);
        assert.deepEqual((await ran(state, { cwd: numbered() })).actions, []);
      }
    });

    it("plans a thing that is not there with every role held on it, alone", async () => {
      for (const [gone, lines] of [
        [
          (state) => delete state.accounts[BUILD],
          [
            STANDING[0],
            giving(["build", member, "roles/iam.serviceAccountUser"]),
          ],
        ],
        [
          (state) => delete state.accounts[PUSH],
          [
            STANDING[1],
            giving(["push", builder, "roles/iam.serviceAccountUser"]),
          ],
        ],
        [
          (state) => delete state.buckets[SOURCE],
          [
            STANDING[2],
            giving(["source", builder, "roles/storage.objectViewer"]),
            giving(["source", member, "roles/storage.objectAdmin"]),
          ],
        ],
        [
          (state) => delete state.buckets[SECRETS],
          [
            STANDING[3],
            giving(["secrets", builder, "roles/storage.admin"]),
            giving(["secrets", member, "roles/storage.objectAdmin"]),
          ],
        ],
        [
          (state) => delete state.buckets[ROLES],
          [STANDING[4], giving(["roles", builder, "roles/storage.admin"])],
        ],
        [
          (state) => delete state.rings["global/secrets-bucket"],
          [
            STANDING[5],
            giving(["ring", member, "roles/cloudkms.admin"]),
            giving(["ring", member, "roles/cloudkms.cryptoKeyEncrypter"]),
          ],
        ],
      ]) {
        const expected = lines.map((line) =>
          STANDING.find(
            (whole) => whole == line || whole.startsWith(`${line} `),
          ),
        );
        const state = done();
        gone(state);
        const result = await ran(state, { cwd: numbered() });
        assert.deepEqual(result.actions, expected.map(idOf));
        const made_ = await applied(state, { cwd: numbered() });
        assert.deepEqual(made_.changes(), expected);
        assert.equal(made_.code, 0);
        assert.deepEqual(sorted(state), sorted(done()));
      }
    });

    // Each of these is tried with --apply and the project adopted, on a
    // project that has everything after the baseline still to make but the
    // one thing that conflicts.
    const heldBack = async (name, change, what, detail, code = 1) => {
      const state = based();
      change(state);
      const before = structuredClone({ ...state, faults: {} });
      const result = await applied(state, { cwd: numbered() });
      assert.deepEqual(result.changes(), [], name);
      assert.deepEqual({ ...state, faults: {} }, before, name);
      assert.equal(result.code, code, name);
      for (const row of [what].flat())
        assert.deepEqual(
          [result.by[row].status, result.by[row].detail],
          [code == 2 ? "UNKNOWN" : "DRIFT", detail],
          `${name}: ${row}`,
        );
      assert.deepEqual(result.actions, [], name);
      assert.notDeepEqual(result.planned, [], name);
      assert(!result.text.includes("Plan:"), name);
      assert(
        result.text.includes(
          "\n\nNothing is changed while these are not READY: ",
        ),
        name,
      );
      return result;
    };
    const bucket = (state, name, change = {}) =>
      (state.buckets[name] = {
        location: R,
        uniform: true,
        prevention: "enforced",
        owner: N,
        bindings: [],
        ...change,
      });

    it("changes nothing while an identity is disabled or another project's", async () => {
      for (const [address, what] of [
        [BUILD, "build identity"],
        [PUSH, "push identity"],
      ]) {
        await heldBack(
          "disabled",
          (state) =>
            (state.accounts[address] = { disabled: true, bindings: [] }),
          what,
          "disabled",
        );
        await heldBack(
          "foreign",
          (state) =>
            (state.accounts[address] = {
              projectId: "foreign-project-sentinel",
              bindings: [],
            }),
          what,
          "of another project",
        );
        // One the answer does not say is anyone's proves nothing, disabled
        // or not: it is not taken for another's, and nothing is changed.
        for (const disabled of [false, true])
          await heldBack(
            "unsaid",
            (state) =>
              (state.accounts[address] = {
                projectId: null,
                disabled,
                bindings: [],
              }),
            what,
            "the answer does not say whose project it is in",
            2,
          );
      }
    });

    it("changes nothing while a bucket is another project's, elsewhere or not private, or the key ring another's", async () => {
      for (const [name, what] of [
        [SOURCE, `source bucket ${SOURCE}`],
        [SECRETS, `secrets bucket ${SECRETS}`],
        [ROLES, `roles bucket ${ROLES}`],
      ]) {
        for (const [change, detail] of [
          [{ owner: FOREIGN }, "not this project's"],
          [{ location: "europe-west1" }, `not in ${R}`],
          [{ location: "us" }, `not in ${R}`],
          [{ uniform: false }, "access is not uniform"],
          [{ prevention: "inherited" }, "public access is not prevented"],
          [
            {
              owner: FOREIGN,
              location: "us",
              uniform: false,
              prevention: "inherited",
            },
            `not this project's, not in ${R}, access is not uniform, public access is not prevented`,
          ],
        ])
          await heldBack(
            detail,
            (state) => bucket(state, name, change),
            what,
            detail,
          );
        // One the answer does not say is anyone's proves nothing: it is
        // not taken for another's, and nothing is changed.
        await heldBack(
          "unsaid",
          (state) => bucket(state, name, { owner: null }),
          what,
          "the answer does not say whose project it is in",
          2,
        );
      }
      await heldBack(
        "ring",
        (state) =>
          (state.rings["global/secrets-bucket"] = {
            project: "foreign-project-sentinel",
            bindings: [],
          }),
        "key ring secrets-bucket",
        "not this project's key ring",
      );
    });

    it("changes nothing while a policy of one of its things is open to everyone", async () => {
      for (const everyone of ["allUsers", "allAuthenticatedUsers"]) {
        const open_ = [{ role: "roles/viewer", members: [everyone] }];
        for (const [name, change, what] of [
          [
            "source",
            (state) => bucket(state, SOURCE, { bindings: open_ }),
            [
              "build identity on the source bucket",
              "operator uploads a build's source",
            ],
          ],
          [
            "secrets",
            (state) => bucket(state, SECRETS, { bindings: open_ }),
            [
              "build identity on the secrets bucket",
              "operator stores a secret",
            ],
          ],
          [
            "roles",
            (state) => bucket(state, ROLES, { bindings: open_ }),
            "build identity on the roles bucket",
          ],
          [
            "ring",
            (state) =>
              (state.rings["global/secrets-bucket"] = { bindings: open_ }),
            "operator makes and uses a secret's key",
          ],
          [
            "build",
            (state) => (state.accounts[BUILD] = { bindings: open_ }),
            "operator acts as the build identity",
          ],
          [
            "push",
            (state) => (state.accounts[PUSH] = { bindings: open_ }),
            "build identity acts as the push identity",
          ],
          [
            "registry",
            (state) => (state.repositories[`${R}/blossm`].bindings = open_),
            "build identity writes to the registry",
          ],
        ])
          await heldBack(
            name,
            change,
            what,
            "its policy is open to the public",
          );
      }
    });

    it("changes nothing while the build identity holds a role it is not to hold, or it or the operator is an Owner or an Editor", async () => {
      const condition = { title: "for a while", expression: "true" };
      for (const given_ of [{}, { condition }]) {
        const stray = (role) => [{ role, members: [builder], ...given_ }];
        for (const [name, change, what, detail] of [
          [
            "project",
            (state) => state.bindings.push(...stray("roles/cloudtasks.admin")),
            "build identity's project roles",
            "holds roles/cloudtasks.admin",
          ],
          [
            "owner",
            (state) => state.bindings.push(...stray("roles/owner")),
            "build identity's project roles",
            "holds roles/owner",
          ],
          [
            "editor",
            (state) => state.bindings.push(...stray("roles/editor")),
            "build identity's project roles",
            "holds roles/editor",
          ],
          [
            "leave to grant",
            (state) =>
              state.bindings.push(
                ...stray("roles/resourcemanager.projectIamAdmin"),
              ),
            "build identity's project roles",
            "holds roles/resourcemanager.projectIamAdmin",
          ],
          [
            "source",
            (state) =>
              bucket(state, SOURCE, { bindings: stray("roles/storage.admin") }),
            [
              "build identity on the source bucket",
              "operator uploads a build's source",
            ],
            "the build identity holds roles/storage.admin",
          ],
          [
            "secrets",
            (state) =>
              bucket(state, SECRETS, {
                bindings: stray("roles/storage.objectAdmin"),
              }),
            [
              "build identity on the secrets bucket",
              "operator stores a secret",
            ],
            "the build identity holds roles/storage.objectAdmin",
          ],
          [
            "roles",
            (state) =>
              bucket(state, ROLES, {
                bindings: stray("roles/storage.objectAdmin"),
              }),
            "build identity on the roles bucket",
            "the build identity holds roles/storage.objectAdmin",
          ],
          [
            "ring",
            (state) =>
              (state.rings["global/secrets-bucket"] = {
                bindings: stray("roles/cloudkms.admin"),
              }),
            "operator makes and uses a secret's key",
            "the build identity holds roles/cloudkms.admin",
          ],
          [
            "itself",
            (state) =>
              (state.accounts[BUILD] = {
                bindings: stray("roles/iam.serviceAccountUser"),
              }),
            "operator acts as the build identity",
            "the build identity holds roles/iam.serviceAccountUser",
          ],
          [
            "push",
            (state) =>
              (state.accounts[PUSH] = {
                bindings: stray("roles/iam.serviceAccountTokenCreator"),
              }),
            "build identity acts as the push identity",
            "the build identity holds roles/iam.serviceAccountTokenCreator",
          ],
          [
            "registry",
            (state) =>
              (state.repositories[`${R}/blossm`].bindings = stray(
                "roles/artifactregistry.admin",
              )),
            "build identity writes to the registry",
            "the build identity holds roles/artifactregistry.admin",
          ],
        ])
          await heldBack(name, change, what, detail);
      }
      // The operator, as the baseline has it.
      for (const role of ["roles/owner", "roles/editor"]) {
        const result = await heldBack(
          role,
          (state) => state.roles.push(role),
          ["setup authority", "operator's project roles"],
          `holds ${role}`,
        );
        assert.match(
          result.text,
          /are not READY: operator's project roles, setup authority\.$/,
        );
      }
      // What a later step gives the build identity is not in its way: its
      // leave to grant, held to the one role.
      const later = based();
      later.bindings.push({
        role: "roles/resourcemanager.projectIamAdmin",
        members: [builder],
        condition: {
          title: "grant-cloudsql-client-only",
          expression:
            "api.getAttribute('iam.googleapis.com/modifiedGrantsByRole', []).hasOnly(['roles/cloudsql.client'])",
        },
      });
      const went = await applied(later, { cwd: numbered() });
      assert.equal(went.code, 0);
      assert.deepEqual(went.changes(), AFTER);
      // A load balancer's roles are, in a workspace that names none.
      await heldBack(
        "balancer",
        (state) =>
          state.bindings.push({
            role: "roles/compute.loadBalancerAdmin",
            members: [builder],
          }),
        "build identity's project roles",
        "holds roles/compute.loadBalancerAdmin",
      );
    });

    it("neither gives nor takes the read a deployment gives the build identity on the secrets and roles buckets", async () => {
      const read = "roles/storage.objectViewer";
      const condition = { title: "for a while", expression: "true" };
      const reads = (more) => [{ role: read, members: [builder], ...more }];
      for (const more of [{}, { condition }]) {
        // A project setup finished with, deployed to since.
        const state = done();
        for (const on of ["secrets", "roles"])
          policies(state)[on].bindings.push(...reads(more));
        const before = structuredClone(sorted(state));
        for (const again of [ran, applied]) {
          const result = await again(state, { cwd: numbered() });
          assert.deepEqual(result.statuses, READY);
          assert.deepEqual(result.planned, []);
          assert.deepEqual(result.actions, []);
          assert.deepEqual(result.changes(), []);
          assert.equal(result.code, 0);
          assert.match(result.text, /\n\nNo changes\.$/);
          assert.deepEqual(sorted(state), before);
        }
        // What setup gives there is still its own to give, alone, and the
        // read is left as it was.
        for (const on of ["secrets", "roles"]) {
          const pair = [on, builder, "roles/storage.admin"];
          const line =
            STANDING[
              6 + GIVES.findIndex((other) => isDeepStrictEqual(other, pair))
            ];
          const lacks = lacking(pair);
          policies(lacks)[on].bindings.push(...reads(more));
          const plan = await ran(lacks, { cwd: numbered() });
          assert.deepEqual(plan.actions, [idOf(line)], on);
          assert.equal(
            plan.by[`build identity on the ${on} bucket`].detail,
            "lacks roles/storage.admin",
          );
          const result = await applied(lacks, { cwd: numbered() });
          assert.deepEqual(result.changes(), [line], on);
          assert.equal(result.code, 0);
          assert.deepEqual(result.statuses, READY);
          assert.deepEqual(
            policies(lacks)[on].bindings.filter(({ role }) => role == read),
            reads(more),
          );
        }
      }
      // No change setup can make names it but the one on the source bucket.
      assert.deepEqual(
        GIVES.filter(([, , role]) => role == read),
        [["source", builder, read]],
      );
    });

    it("changes nothing while one of Google's own accounts is there without its role, and makes or grants none", async () => {
      const result = await heldBack(
        "agent",
        (state) =>
          state.bindings.push({ role: "roles/viewer", members: [AGENT] }),
        [],
        "",
      );
      assert.deepEqual(
        [
          result.by["Google's service agent for run"].status,
          result.by["Google's service agent for run"].detail,
        ],
        ["MISSING", "without its default role roles/run.serviceAgent"],
      );
      assert.equal(
        result.by["Google's service agent for run"].actions,
        undefined,
      );
      // One that is not made yet is nothing to setup: it has no row, and
      // setup never exits 3.
      const none = await ran(based(), { cwd: numbered() });
      assert(!Object.keys(none.by).some((what) => what.includes("agent")));
      // One that is there as Google made it is said to be, and left.
      const state = based();
      state.bindings.push({ role: "roles/run.serviceAgent", members: [AGENT] });
      const made_ = await applied(state, { cwd: numbered() });
      assert.equal(made_.code, 0);
      assert.equal(made_.by["Google's service agent for run"].status, "READY");
      assert.deepEqual(made_.changes(), AFTER);
      assert.deepEqual(
        state.bindings.find(({ members }) => members.includes(AGENT)),
        { role: "roles/run.serviceAgent", members: [AGENT] },
      );
    });

    it("gives a role outright where it is held only under a condition or through a group, and leaves what is there", async () => {
      const condition = { title: "for a while", expression: "true" };
      for (const [index, pair] of GIVES.entries()) {
        const [on, who, role] = pair;
        const line = STANDING[6 + index];
        if (line.startsWith(`${ALREADY} `)) continue;
        for (const held of [
          { role, members: [who], condition },
          { role, members: ["group:everyone-here@example.test"] },
          {
            role,
            members: [
              who == member ? `serviceAccount:${OPERATOR}` : `user:${BUILD}`,
            ],
          },
        ]) {
          const state = lacking(pair);
          const { bindings } = on == "project" ? state : policies(state)[on];
          bindings.push(structuredClone(held));
          const plan = await ran(state, { cwd: numbered() });
          assert.deepEqual(plan.actions, [idOf(line)], line);
          const result = await applied(state, { cwd: numbered() });
          assert.deepEqual(result.changes(), [line]);
          assert.equal(result.code, 0);
          // What was there is there still, as it was.
          assert(
            bindings.some((binding) => isDeepStrictEqual(binding, held)),
            line,
          );
        }
      }
    });

    it("leaves every other binding, member and thing as it was", async () => {
      const state = based();
      const others = [
        { role: "roles/viewer", members: ["user:someone-else@example.test"] },
        // A role the build identity is to hold, held by another already.
        {
          role: "roles/run.admin",
          members: ["user:someone-else@example.test"],
        },
        {
          role: "roles/run.admin",
          members: [builder],
          condition: { title: "for a while", expression: "true" },
        },
        {
          role: "roles/storage.bucketViewer",
          members: ["group:deployers@example.test"],
        },
      ];
      state.bindings.push(...structuredClone(others));
      const kept = [
        {
          role: "roles/storage.admin",
          members: ["user:someone-else@example.test"],
        },
        {
          role: "roles/storage.objectAdmin",
          members: ["group:deployers@example.test"],
        },
      ];
      bucket(state, SECRETS, { bindings: structuredClone(kept) });
      state.buckets["another-bucket"] = bucket({ buckets: {} }, "x");
      state.accounts[`runtime@${P}.iam.gserviceaccount.com`] = { bindings: [] };
      const owner = structuredClone(state.bindings[0]);
      const result = await applied(state, { cwd: numbered() });
      assert.equal(result.code, 0);
      // The secrets bucket was there: it is not made again.
      assert.deepEqual(
        result.changes(),
        AFTER.filter((line) => line != STANDING[3]),
      );
      assert.deepEqual(state.bindings[0], owner);
      assert.deepEqual(state.bindings[1], others[0]);
      // Added to the binding that was there, beside who was in it.
      assert.deepEqual(state.bindings[2], {
        role: "roles/run.admin",
        members: ["user:someone-else@example.test", builder],
      });
      assert.deepEqual(state.bindings.slice(3, 5), others.slice(2));
      assert.deepEqual(state.buckets[SECRETS].bindings, [
        {
          role: "roles/storage.admin",
          members: ["user:someone-else@example.test", builder],
        },
        {
          role: "roles/storage.objectAdmin",
          members: ["group:deployers@example.test", member],
        },
      ]);
      assert.deepEqual(
        state.buckets["another-bucket"],
        bucket({ buckets: {} }, "x"),
      );
      assert.deepEqual(state.accounts[`runtime@${P}.iam.gserviceaccount.com`], {
        bindings: [],
      });
      assert.deepEqual(
        Object.keys(state.accounts).sort(),
        [BUILD, PUSH, `runtime@${P}.iam.gserviceaccount.com`].sort(),
      );
    });

    it("asks of whoever runs it six roles on the project, each outright, and changes nothing without any one of them", async () => {
      const ASKED = [
        "roles/browser",
        "roles/artifactregistry.admin",
        "roles/iam.serviceAccountAdmin",
        "roles/storage.admin",
        "roles/cloudkms.admin",
        "roles/resourcemanager.projectIamAdmin",
      ];
      assert.deepEqual(standing.roles, ASKED);
      const condition = { title: "for a while", expression: "true" };
      for (const role of ASKED)
        for (const instead of [
          [],
          [{ role, members: [member], condition }],
          [{ role, members: ["group:operators@example.test"] }],
        ]) {
          const state = based();
          state.roles = state.roles.filter((held) => held != role);
          state.bindings.push(...instead);
          const before = structuredClone(state);
          const result = await applied(state, { cwd: numbered() });
          assert.deepEqual(result.changes(), [], role);
          assert.deepEqual(state, before, role);
          assert.equal(result.code, 1, role);
          assert.deepEqual(
            [
              result.by["slice 4 setup authority"].status,
              result.by["slice 4 setup authority"].detail,
            ],
            ["MISSING", `lacks ${role}`],
          );
          // The baseline's roles are not asked for: nothing of the
          // baseline's is to change.
          assert.equal(result.by["setup authority"].status, "READY");
          assert.match(
            result.text,
            /are not READY: slice 4 setup authority\.$/,
          );
          assert.match(
            result.text,
            new RegExp(
              `\\nMISSING {2}slice 4 setup authority +lacks ${role}\\n\\nNothing is changed`,
            ),
          );
        }
      // Without the role the baseline alone asks for, it goes on.
      const state = based();
      state.roles = state.roles.filter(
        (held) => held != "roles/serviceusage.serviceUsageAdmin",
      );
      const went = await applied(state, { cwd: numbered() });
      assert.equal(went.code, 0);
      assert.deepEqual(went.changes(), AFTER);
      assert.equal(
        went.by["setup authority"].detail,
        "not needed: there is nothing to change",
      );
      // And with only the baseline's to do, only the baseline's are asked.
      const numberless = done();
      numberless.roles = numberless.roles.filter(
        (held) =>
          ![
            "roles/storage.admin",
            "roles/cloudkms.admin",
            "roles/resourcemanager.projectIamAdmin",
          ].includes(held),
      );
      const wrote = await applied(numberless);
      assert.equal(wrote.code, 0);
      assert.equal(numberIn(wrote.cwd), Number(N));
      assert.equal(
        wrote.by["slice 4 setup authority"].detail,
        "not needed: there is nothing to change",
      );
      // On a project just made, both are asked for before anything is done.
      for (const role of new Set([...ASKED, ...baseline.roles])) {
        const fresh = bare();
        fresh.roles = fresh.roles.filter((held) => held != role);
        const none = await applied(fresh);
        assert.deepEqual(none.changes(), [], role);
        assert.equal(none.code, 1, role);
        assert.deepEqual(fresh.apis, [], role);
      }
      // A policy that could not be read proves nothing of them.
      const unread = based();
      unread.faults[POLICY] = denied;
      const unknown = await applied(unread, { cwd: numbered() });
      assert.deepEqual(unknown.changes(), []);
      assert.equal(unknown.code, 2);
      assert.equal(unknown.by["slice 4 setup authority"].status, "UNKNOWN");
    });

    it("changes nothing while a read of any of them is refused, gives no answer or answers in part", async () => {
      const state = done();
      const lines = looks(state).slice(5);
      assert.equal(lines.length, 13);
      for (const line of lines)
        for (const [fault, detail] of [
          [
            denied,
            /^permission denied, or the API is not enabled: roles\/[a-zA-Z.]+ would let it be read$/,
          ],
          [silent(), /^gcloud gave no answer in a minute$/],
          [() => "{", /^the answer was incomplete$/],
          [
            failure("INTERNAL: something else"),
            /^the read failed for another reason: run `gcloud [^`@]+` to see why$/,
          ],
        ]) {
          // On a project with the thing there and one role on it still to
          // give, or the thing still to make.
          for (const from of [
            based,
            () => lacking(GIVES[10]),
            () => lacking(GIVES[7]),
          ]) {
            const project = from();
            if (!looks(project).includes(line)) continue;
            project.faults[line.replace(` --project=${P}`, "")] = fault;
            const before = structuredClone({ ...project, faults: {} });
            const result = await applied(project, { cwd: numbered() });
            assert.deepEqual(result.changes(), [], line);
            assert.deepEqual({ ...project, faults: {} }, before);
            assert.equal(result.code, 2, line);
            const unknown = result.rows.filter(
              ({ status }) => status == "UNKNOWN",
            );
            assert(unknown.length, line);
            // The row the read decides says why. A row held on a thing
            // that could not be read may find no policy, which proves
            // nothing either.
            assert(
              unknown.some((row) => detail.test(row.detail)),
              line,
            );
            for (const row of unknown)
              assert(
                detail.test(row.detail) ||
                  row.detail ==
                    "its policy was not found, where nothing showed the thing missing",
                row.detail,
              );
          }
        }
      // A thing whose policy is not found, where nothing said the thing was
      // missing, proves nothing either.
      const odd = done();
      odd.faults[`storage buckets get-iam-policy gs://${SOURCE}`] =
        failure("NOT_FOUND: 404");
      const result = await applied(lackingIn(odd), { cwd: numbered() });
      assert.equal(result.code, 2);
      assert.deepEqual(result.changes(), []);
      assert.deepEqual(
        [
          result.by["build identity on the source bucket"].status,
          result.by["build identity on the source bucket"].detail,
        ],
        [
          "UNKNOWN",
          "its policy was not found, where nothing showed the thing missing",
        ],
      );
    });
    // A project with one role on the roles bucket still to give.
    const lackingIn = (state) => {
      state.buckets[ROLES].bindings = [];
      return state;
    };

    it("takes each change as done only when what is read afterwards shows it, whatever gcloud answered", async function () {
      this.timeout(120000);
      const twice = [
        accountExists,
        accountExists,
        bucketExists,
        bucketExists,
        bucketExists,
        ringExists,
      ];
      for (const [index, line] of AFTER.entries()) {
        const upTo = AFTER.slice(0, index + 1);
        const rest = AFTER.slice(index + 1);
        const stopped = (result, why, code = 1) => {
          assert.deepEqual(result.changes(), upTo, line);
          assert.equal(result.code, code, line);
          assert.equal(
            result.text.split("\n\n")[0],
            [
              "Changed:",
              ...(index ? [did(AFTER.slice(0, index))] : []),
              `${did([line], "failed")}: ${why}`,
              ...(rest.length ? [did(rest, "not run")] : []),
            ].join("\n"),
            line,
          );
          assert.match(
            result.text,
            /\n\nNot every row is READY: plan again to see what is left\.$/,
          );
        };
        // It fails and nothing is changed: setup stops there, and goes on
        // from there when run again, with nothing done twice.
        for (const [fault, why] of [
          [denied, "permission denied, or the API is not enabled"],
          [failure("INTERNAL: no"), "gcloud did not do it"],
          [silent(), "gcloud gave no answer in a minute"],
          [aborted, "gcloud did not do it"],
          // It says it is done, and nothing shows that it is.
          [() => "", "not shown by what was read afterwards"],
        ]) {
          const state = based();
          const cwd = numbered();
          state.faults[key(line)] = fault;
          stopped(await applied(state, { cwd }), why);
          state.faults = {};
          const second = await applied(state, { cwd });
          assert.deepEqual(second.changes(), AFTER.slice(index), line);
          assert.equal(second.code, 0, line);
          assert.deepEqual(sorted(state), sorted(done()), line);
        }
        // It fails after it was done, or another did it first: it is
        // there when read again, and setup goes on in the same run.
        for (const error of [
          silent(),
          failure("INTERNAL: no"),
          index < 6 ? twice[index] : aborted,
        ]) {
          const state = based();
          state.faults[key(line)] = (project, make) => {
            make();
            throw error;
          };
          const result = await applied(state, { cwd: numbered() });
          assert.deepEqual(result.changes(), AFTER, line);
          assert.equal(result.code, 0, line);
          assert.equal(result.text.split("\n\n")[0], `Changed:\n${did(AFTER)}`);
          assert.deepEqual(sorted(state), sorted(done()), line);
        }
        // It is done, and then nothing can be told: nothing is proved, and
        // nothing more is done.
        const unknown = based();
        unknown.faults[key(line)] = (project, make) => {
          make();
          project.faults[readOf(line)] = denied;
        };
        stopped(
          await applied(unknown, { cwd: numbered() }),
          "not shown by what was read afterwards",
          2,
        );
      }
    });

    it("stops at a thing that is made wrongly, and never mends it", async () => {
      for (const [index, name] of [SOURCE, SECRETS, ROLES].entries())
        for (const wrong of [
          { location: "us" },
          { uniform: false },
          { prevention: "inherited" },
          { owner: FOREIGN },
        ]) {
          const state = based();
          const line = STANDING[2 + index];
          state.faults[key(line)] = (project, make) => {
            make();
            Object.assign(project.buckets[name], wrong);
          };
          const result = await applied(state, { cwd: numbered() });
          assert.deepEqual(result.changes(), AFTER.slice(0, 3 + index));
          assert.equal(result.code, 1);
          assert.equal(
            result.by[Object.keys(UNHELD)[4 + 2 * index]].status,
            "DRIFT",
          );
          assert(
            result.text.includes(
              `${did([line], "failed")}: not shown by what was read afterwards\n`,
            ),
          );
          const held = structuredClone(state.buckets[name]);
          state.faults = {};
          const again = await applied(state, { cwd: numbered() });
          assert.deepEqual(again.changes(), []);
          assert.deepEqual(state.buckets[name], held);
        }
      // An identity that comes back disabled.
      const state = based();
      state.faults[key(STANDING[0])] = (project, make) => {
        make();
        project.accounts[BUILD].disabled = true;
      };
      const result = await applied(state, { cwd: numbered() });
      assert.deepEqual(result.changes(), AFTER.slice(0, 1));
      assert.equal(result.by["build identity"].status, "DRIFT");
      assert.equal(result.code, 1);
    });

    it("compares what the project is under and who pays with what was given every time it looks again", async () => {
      for (const at of [0, 6, 20, 26])
        for (const [change, what] of [
          [
            (project) =>
              (project.project.parent = {
                type: "folder",
                id: "another-number",
              }),
            "parent",
          ],
          [
            (project) =>
              (project.billing.billingAccountName =
                "billingAccounts/9F8E7D-6C5B4A-392817"),
            "billing account",
          ],
        ]) {
          const state = based();
          state.faults[key(AFTER[at])] = (project, make) => {
            make();
            change(project);
          };
          const result = await applied(state, { cwd: numbered() });
          assert.deepEqual(result.changes(), AFTER.slice(0, at + 1));
          assert.equal(result.by[what].status, "DRIFT");
          assert.equal(result.code, 1);
          assert(!/another-number|9F8E7D/.test(result.text));
        }
    });

    it("is stood in for by a gcloud that takes only the changes setup makes, one at a time", async () => {
      const argv = (line) => line.split(" ");
      const fails = async (state, line, why) => {
        const before = structuredClone(state);
        await assert.rejects(
          gcloud(state, { ordered: false }).run(argv(line)),
          why,
          line,
        );
        assert.deepEqual(state, before, line);
      };
      const give = giving(["source", builder, "roles/storage.objectViewer"]);
      for (const line of [
        `storage buckets set-iam-policy gs://${SOURCE} policy.json --project=${P}`,
        `storage buckets remove-iam-policy-binding gs://${SOURCE} --member=${builder} --role=roles/storage.objectViewer --project=${P}`,
        `storage buckets update gs://${SOURCE} --no-public-access-prevention --project=${P}`,
        `storage buckets delete gs://${SOURCE} --project=${P}`,
        `iam service-accounts delete ${BUILD} --project=${P}`,
        `iam service-accounts disable ${BUILD} --project=${P}`,
        `projects set-iam-policy ${P} policy.json`,
        `projects remove-iam-policy-binding ${P} --member=${member} --role=roles/owner`,
        // Its own, without saying no condition is meant, with a condition,
        // with a flag it does not take, or for another project.
        `${give.replace(" --condition=None", "")} --project=${P}`,
        `${give.replace("--condition=None", "--condition=expression=true,title=t")} --project=${P}`,
        `${give} --project=${P} --quiet`,
        `${give} --project=${P} --all`,
        `${give} --project=another-project`,
        `${MAKES[2]} --project=${P} --enable-hierarchical-namespace`,
        `${MAKES[0]} --project=${P} --quiet`,
      ])
        await fails(done(), line, /The stand-in has no answer for/);
      // A role for an identity that is not there, or on a thing that is not.
      const early = based();
      early.buckets[SOURCE] = bucket({ buckets: {} }, "x");
      await fails(early, `${give} --project=${P}`, (error) =>
        /INVALID_ARGUMENT/.test(error.stderr),
      );
      await fails(
        based(),
        `${giving(["ring", member, "roles/cloudkms.admin"])} --project=${P}`,
        (error) => /NOT_FOUND/.test(error.stderr),
      );
      // A thing made twice.
      for (const [index, error] of [
        /ALREADY_EXISTS/,
        /ALREADY_EXISTS/,
        /409/,
        /409/,
        /409/,
        /ALREADY_EXISTS/,
      ].entries())
        await fails(done(), `${MAKES[index]} --project=${P}`, ({ stderr }) =>
          error.test(stderr),
        );
      // What needs an API that is off.
      for (const line of [
        MAKES[0],
        MAKES[2],
        MAKES[5],
        `iam service-accounts describe ${BUILD}`,
        "kms keyrings describe secrets-bucket --location=global",
      ])
        await fails(bare(), `${line} --project=${P}`, ({ stderr }) =>
          /SERVICE_DISABLED/.test(stderr),
        );
      // A bucket is only as private as it is asked to be.
      const loose = based();
      await gcloud(loose, { ordered: false }).run(
        argv(`storage buckets create gs://${SOURCE} --project=${P}`),
      );
      assert.deepEqual(
        [
          loose.buckets[SOURCE].location,
          loose.buckets[SOURCE].uniform,
          loose.buckets[SOURCE].prevention,
        ],
        ["us", false, "inherited"],
      );
      // And a second command while a change is being made fails.
      const both = gcloud(based(), { ordered: false });
      const [first, second] = await Promise.allSettled([
        both.run(argv(`${MAKES[0]} --project=${P}`)),
        both.run(argv(`${MAKES[1]} --project=${P}`)),
      ]);
      assert.equal(first.status, "fulfilled");
      assert.match(
        second.reason.message,
        /a command while a change was being made/,
      );
    });
  });

  describe("the number it writes", () => {
    const write = (text, ...given) => {
      const number = given.length ? given[0] : N;
      const env = "development";
      const dir = temporary("blossm-project-number-");
      const file = path.join(dir, "config.yaml");
      fs.writeFileSync(file, text, { mode: 0o600 });
      const written = () => fs.readFileSync(file, "utf8");
      return {
        dir,
        file,
        written,
        go: () => writeNumber({ file, env, number }),
      };
    };
    const config = `# Kept.
vendors:
  cloud:
    gcp:
      computeUrlIds:
        # The number.
        development:
        production: 555555555555 # Another's.
      # After it.
      dnsZone: zone
`;

    it("goes where the number is missing, with every other byte, the comments and the file's mode kept", () => {
      const { dir, file, written, go } = write(config);
      go();
      assert.equal(
        written(),
        config.replace("development:\n", `development: ${N}\n`),
      );
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      // Whole, or not at all: nothing is left beside it.
      assert.deepEqual(fs.readdirSync(dir), ["config.yaml"]);
      // One written as null, and one with no place yet.
      for (const [from, to] of [
        ["development:\n", "development: null\n"],
        ["development:\n", "development: ~ # None yet.\n"],
      ]) {
        const other = write(config.replace(from, to));
        other.go();
        assert.equal(
          yaml.parse(other.written()).vendors.cloud.gcp.computeUrlIds
            .development,
          Number(N),
        );
        assert.match(other.written(), /# Another's\.\n {6}# After it\.\n/);
      }
    });

    it("goes in as a line of its own where the environment has no place yet, with every byte that was there kept", () => {
      // After the last environment there, whatever follows it on its line.
      const absent = config.replace("        development:\n", "");
      const none = write(absent);
      none.go();
      assert.equal(
        none.written(),
        absent.replace(
          "# Another's.\n",
          `# Another's.\n        development: ${N}\n`,
        ),
      );
      assert.equal(fs.statSync(none.file).mode & 0o777, 0o600);
      // However it is laid out: other widths, quotes, blank lines, tabs in
      // comments, and no line end at the end of the file.
      for (const [text, after] of [
        [
          `vendors:\n    cloud:\n        gcp:\n            computeUrlIds:\n                "production":   '555'   #\ttabbed\n\n\n            dnsZone:   zone   \n`,
          `                "production":   '555'   #\ttabbed\n`,
        ],
        [
          `vendors: {cloud: {gcp: {dnsZone: zone}}}\nother:\n  - a\n`.replace(
            "{cloud: {gcp: {dnsZone: zone}}}",
            "\n  cloud:\n    gcp:\n      computeUrlIds:\n        staging: 1\n        production: 2",
          ),
          "        production: 2\n",
        ],
        [
          "vendors:\n  cloud:\n    gcp:\n      computeUrlIds:\n        production: 2",
          "        production: 2",
        ],
      ]) {
        const other = write(text);
        other.go();
        const at = text.indexOf(after) + after.length;
        const indent = after.match(/^ */)[0];
        assert.equal(
          other.written(),
          `${text.slice(0, at)}${after.endsWith("\n") ? "" : "\n"}${indent}development: ${N}\n${text.slice(at)}`,
          text,
        );
        assert.equal(
          yaml.parse(other.written()).vendors.cloud.gcp.computeUrlIds
            .development,
          Number(N),
        );
      }
    });

    it("is not written where there is no line to put it after, and nothing is", () => {
      for (const text of [
        config.replace(
          / {6}computeUrlIds:\n(.*\n){3}/,
          "      computeUrlIds: { production: 555555555555 }\n",
        ),
        config.replace(
          / {6}computeUrlIds:\n(.*\n){3}/,
          "      computeUrlIds:\n",
        ),
        config.replace(/ {6}computeUrlIds:\n(.*\n){3}/, ""),
      ]) {
        assert.notEqual(text, config);
        const other = write(text);
        assert.throws(other.go, /could not be written to as it is laid out/);
        assert.equal(other.written(), text);
        assert.deepEqual(fs.readdirSync(other.dir), ["config.yaml"]);
      }
    });

    it("never goes over a number that is another's, and is nothing to do for the same one", () => {
      const held = config.replace(
        "development:\n",
        "development: 210987654321\n",
      );
      const other = write(held);
      assert.throws(other.go, /holds another number/);
      assert.equal(other.written(), held);
      assert.deepEqual(fs.readdirSync(other.dir), ["config.yaml"]);
      const same = write(
        config.replace("development:\n", `development: "${N}"\n`),
      );
      same.go();
      assert.equal(
        same.written(),
        config.replace("development:\n", `development: "${N}"\n`),
      );
    });

    it("is only ever a project number", () => {
      for (const number of [
        undefined,
        null,
        "",
        "12a",
        "-5",
        "1e3",
        "0",
        "99999999999999999999",
        `${N}\nnetwork: other.test`,
      ]) {
        const { written, go } = write(config, number);
        assert.throws(go, /not a project number/, `${number}`);
        assert.equal(written(), config);
      }
    });
  });

  describe("what it runs gcloud with", () => {
    it("is gcloud itself, given no input, a minute, and made to ask its questions", async () => {
      const calls = [];
      let ended = 0;
      const exec = (file, args, options, callback) => {
        calls.push({ file, args, options });
        setImmediate(() => callback(null, "out", ""));
        return { stdin: { end: () => ended++ } };
      };
      const held = process.env.CLOUDSDK_CORE_DISABLE_PROMPTS;
      // An operator who has turned gcloud's questions off.
      process.env.CLOUDSDK_CORE_DISABLE_PROMPTS = "1";
      try {
        assert.equal(await spawned(["services", "enable"], exec), "out");
      } finally {
        if (held === undefined)
          delete process.env.CLOUDSDK_CORE_DISABLE_PROMPTS;
        else process.env.CLOUDSDK_CORE_DISABLE_PROMPTS = held;
      }
      const [{ file, args, options }] = calls;
      assert.equal(file, "gcloud");
      assert.deepEqual(args, ["services", "enable"]);
      assert.equal(ended, 1);
      assert.equal(options.timeout, 60_000);
      assert.equal(options.env.CLOUDSDK_CORE_DISABLE_PROMPTS, "0");
      assert.deepEqual(
        Object.keys(options).sort(),
        Object.keys(unattended()).sort(),
      );
      // What gcloud printed goes with the failure, for its kind to be told.
      const failing = (file, args, options, callback) => {
        setImmediate(() => callback(new Error("failed"), "", "why"));
        return { stdin: { end() {} } };
      };
      await assert.rejects(spawned([], failing), { stderr: "why" });
    });

    it("has no --quiet and no answer given for it, in any command it makes", async () => {
      const result = await applied(made());
      assert.equal(result.changes().length, 2 + AFTER.length);
      for (const args of result.ran) {
        assert(!args.some((arg) => /^(--quiet|-q)$/.test(arg)));
        assert.equal(
          args.filter((arg) => arg == `--account=${OPERATOR}`).length,
          1,
        );
        // Each is of the one project, and of no other.
        const of = args.filter((arg) => /^--(billing-)?project=/.test(arg));
        assert(args.includes(P) || of.length, args.join(" "));
        for (const arg of of) assert.equal(arg.split("=")[1], P);
      }
    });

    it("can change nothing but what the contract names, each as the contract words it", async () => {
      const state = made();
      const stand = gcloud(state);
      const { apply, shown } = mutator({
        project: P,
        region: R,
        account: OPERATOR,
        run: stand.run,
      });
      for (const not of [
        "projects create",
        "projects delete",
        "projects move",
        "projects update",
        "billing projects link",
        "billing projects unlink",
        "projects add-iam-policy-binding",
        "projects set-iam-policy",
        "projects remove-iam-policy-binding",
        "artifacts repositories add-iam-policy-binding",
        "artifacts repositories delete",
        "artifacts repositories update",
        "services disable",
        "run deploy",
        "builds submit",
        "secrets versions access",
        "secrets create",
        "iam service-accounts create",
        "iam service-accounts delete",
        "iam service-accounts disable",
        "iam service-accounts set-iam-policy",
        "storage buckets update",
        "storage buckets delete",
        "storage buckets set-iam-policy",
        "storage buckets remove-iam-policy-binding",
        "kms keyrings set-iam-policy",
        "kms keys create",
        ["projects", "delete", P],
        ["services", "disable", "run.googleapis.com"],
        [
          "secrets",
          "versions",
          "access",
          "1",
          "--secret=blossm-postgres-password",
        ],
        // A command of its own, as words or as arguments, and one of its
        // own given another role, member or thing.
        STANDING[0],
        STANDING[0].split(" "),
        giving(["project", builder, "roles/owner"]),
        "buildProjectRoles:roles/owner",
        "buildProjectRoles:roles/editor",
        "operatorProjectRoles:roles/owner",
        "buildProjectRoles:roles/storage.admin",
        "buildOnSourceBucket:roles/storage.admin",
        "operatorOnRolesBucket:roles/storage.objectAdmin",
        "buildProjectRoles",
        "buildProjectRoles:",
        `buildProjectRoles:roles/run.admin --member=${member}`,
        // What the contract has that is no command, and what every object has.
        "number",
        "authority",
        "standingAuthority",
        "runAgent",
        "constructor",
        "__proto__",
        "toString",
        undefined,
      ]) {
        await assert.rejects(
          async () => apply(not),
          /^Error: That is not a change project setup makes\.$/,
          `${not}`,
        );
        assert.throws(() => shown(not), /not a change project setup makes/);
      }
      assert.deepEqual(stand.ran, []);
      assert.deepEqual(state, made());
      // Everything it has, by the names the contract has them under.
      // But for what it does for a store kept in PostgreSQL, which
      // project_setup_postgres.js holds it to.
      const ids = Object.keys(changes).filter(
        (id) => changes[id].argv && !Object.hasOwn(postgres.actions, id),
      );
      assert.deepEqual(ids, [
        "apis",
        "registry",
        "buildIdentity",
        "pushIdentity",
        "sourceBucket",
        "secretsBucket",
        "rolesBucket",
        "secretsRing",
        "buildProjectRoles:roles/logging.logWriter",
        "buildProjectRoles:roles/run.admin",
        "buildProjectRoles:roles/cloudtasks.queueAdmin",
        "buildProjectRoles:roles/pubsub.admin",
        "buildProjectRoles:roles/cloudscheduler.admin",
        "buildProjectRoles:roles/cloudkms.admin",
        "buildRegistryWrite:roles/artifactregistry.writer",
        "buildOnSourceBucket:roles/storage.objectViewer",
        "buildOnSecretsBucket:roles/storage.admin",
        "buildOnRolesBucket:roles/storage.admin",
        "buildActsAsPush:roles/iam.serviceAccountUser",
        "operatorProjectRoles:roles/cloudbuild.builds.editor",
        "operatorProjectRoles:roles/serviceusage.serviceUsageConsumer",
        "operatorProjectRoles:roles/logging.viewer",
        "operatorProjectRoles:roles/iam.serviceAccountAdmin",
        "operatorProjectRoles:roles/cloudquotas.viewer",
        "operatorProjectRoles:roles/storage.bucketViewer",
        "operatorActsAsBuild:roles/iam.serviceAccountUser",
        "operatorOnSourceBucket:roles/storage.objectAdmin",
        "operatorOnSecretsBucket:roles/storage.objectAdmin",
        "operatorOnSecretsRing:roles/cloudkms.admin",
        "operatorOnSecretsRing:roles/cloudkms.cryptoKeyEncrypter",
      ]);
      assert.deepEqual(Object.keys(changes), [
        ...ids.slice(0, 2),
        "number",
        ...ids.slice(2),
        ...Object.keys(postgres.actions),
      ]);
      // Each as it is shown, with no address and no member, and as it is
      // run: for the one project, as the one account, saying nothing.
      assert.deepEqual(ids.slice(2).map(shown), SHOWN);
      for (const id of ids) assert.deepEqual(await apply(id), {}, id);
      assert.deepEqual(stand.changes(), [ENABLED, CREATED, ...STANDING]);
      assert.deepEqual(given(stand).slice(2), [
        ...STANDING.map((line) =>
          line.replace(
            / --format=none$/,
            ` --account=${OPERATOR} --format=none`,
          ),
        ),
      ]);
      // Which leaves the project holding exactly what it is to hold.
      assert.deepEqual(
        { ...state, apis: [...state.apis].sort() },
        { ...done(), apis: [...apis.baseline].sort() },
      );
      // A failure is its kind, and not what gcloud printed.
      assert.deepEqual(await apply("registry"), {
        failed: "gcloud did not do it",
      });
    });
  });

  // The command itself, with a `gcloud` of the test's own first on the PATH:
  // the stand-in above as a program, which keeps the project in a file and
  // writes down what it is asked, with what it was given to ask it with.
  describe("from the command line", () => {
    let dir, asked, kept;
    const program = () => {
      dir = temporary("blossm-stand-in-gcloud-");
      asked = path.join(dir, "asked");
      kept = path.join(dir, "project.json");
      fs.writeFileSync(asked, "");
      fs.writeFileSync(
        path.join(dir, "gcloud"),
        `#!/usr/bin/env node
(async () => {
  const fs = require("node:fs");
  const { gcloud, faulty } = await import(${JSON.stringify(
    pathToFileURL(path.join(cliDir, "blossm/test/project_setup_stand_in.js"))
      .href,
  )});
  // Answers only once nothing more can be typed to it.
  for await (const typed of process.stdin) void typed;
  const args = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify({
    args,
    prompts: process.env.CLOUDSDK_CORE_DISABLE_PROMPTS ?? null,
  }) + "\\n");
  const state = JSON.parse(fs.readFileSync(${JSON.stringify(kept)}, "utf8"));
  const faults = state.faults;
  state.faults = faulty(faults);
  try {
    process.stdout.write(await gcloud(state, { ordered: false }).run(args));
    fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify({ ...state, faults }));
  } catch (error) {
    process.stderr.write(\`ERROR: \${error.stderr ?? error.message}\\n\`);
    process.exitCode = 1;
  }
})();
`,
        { mode: 0o755 },
      );
    };
    const keep = (state) => fs.writeFileSync(kept, JSON.stringify(state));
    const held = () => JSON.parse(fs.readFileSync(kept, "utf8"));
    const lines = () =>
      fs
        .readFileSync(asked, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    const blossm = (cwd, ...args) => {
      const result = spawnSync(
        process.execPath,
        [bin, "project", "setup", ...args],
        {
          cwd,
          encoding: "utf8",
          env: {
            PATH: `${dir}${path.delimiter}${path.dirname(process.execPath)}`,
            // As an operator who has turned gcloud's questions off has it.
            CLOUDSDK_CORE_DISABLE_PROMPTS: "1",
          },
        },
      );
      said.push(result.stdout, result.stderr);
      return result;
    };
    const named = [
      ...["-e", "development", "--for", store],
      ...["--project", P, "--account", OPERATOR],
      ...["--parent", PARENT, "--billing-account", BILLING],
    ];

    it("plans for a project with no API on, applies, and then has nothing left to do", () => {
      program();
      keep(bare());
      const cwd = workspace();
      const plan = blossm(cwd, ...named, "--plan");
      assert.equal(plan.status, 1, plan.stderr);
      assert.equal(plan.stderr, "");
      assert.match(
        plan.stdout,
        /^MISSING {2}project example-network-development +config\.yaml's computeUrlIds\.development is not written\n/,
      );
      assert.match(
        plan.stdout,
        /\nPlan:\n {2}1\. enable the baseline APIs\n {5}gcloud services enable [a-z. ]+ --project=example-network-development --account=<selected-account> --format=none\n {2}2\. create the registry blossm\n/,
      );
      assert.match(
        plan.stdout,
        /--apply --adopt example-network-development\n$/,
      );
      assert(!/UNKNOWN/.test(plan.stdout));
      assert.deepEqual(held(), bare());
      assert.equal(numberIn(cwd), null);
      // Four reads, none charged to the project, and none of the registry.
      assert.deepEqual(
        lines().map(({ args }) => args.join(" ")),
        reads.slice(0, 4).map(shared).map(read),
      );

      fs.writeFileSync(asked, "");
      const apply = blossm(cwd, ...named, "--apply", "--adopt", P);
      assert.equal(apply.status, 0, apply.stderr);
      assert.match(apply.stdout, /\n\nEvery row is READY\.\n$/);
      assert.equal(numberIn(cwd), Number(N));
      const now = held();
      assert.deepEqual(
        { ...now, apis: now.apis.sort() },
        { ...done(), apis: [...apis.baseline].sort() },
      );
      const calls = lines();
      // What the project is under and who pays went to no gcloud and into
      // no file.
      for (const id of [BILLING, PARENT.split("/")[1]]) {
        assert(!JSON.stringify(calls).includes(id));
        assert(
          !fs.readFileSync(path.join(cwd, "config.yaml"), "utf8").includes(id),
        );
        assert(!(plan.stdout + apply.stdout + apply.stderr).includes(id));
      }
      const asked_ = calls.map(({ args }) => args.join(" "));
      assert.deepEqual(asked_.slice(0, 5), [
        ...reads.slice(0, 4).map(shared).map(read),
        ENABLING,
      ]);
      // Every change it made, in order, as the one account. Nothing else
      // it ran was anything but a read.
      assert.deepEqual(
        asked_.filter(
          (line) => !/ (describe|list|get-iam-policy)( |$)/.test(line),
        ),
        [
          ENABLING,
          CREATING,
          ...AFTER.map((line) =>
            line.replace(
              / --format=none$/,
              ` --account=${OPERATOR} --format=none`,
            ),
          ),
        ],
      );
      // Every one was made to ask, and each had its input closed: the
      // stand-in answers only once it is.
      for (const { prompts } of calls) assert.equal(prompts, "0");

      fs.writeFileSync(asked, "");
      const again = blossm(cwd, ...named);
      assert.equal(again.status, 0, again.stderr);
      assert.match(again.stdout, /\n\nNo changes\.\n$/);
      assert.equal(lines().length, looks(done()).length);
      for (const { args } of lines())
        assert.match(args.join(" "), / (describe|list|get-iam-policy) /);
    }).timeout(120000);

    it("exits 64 with nothing asked when refused, 2 when a read proves nothing and 70 on a fault of its own", () => {
      program();
      keep(made());
      const cwd = workspace();
      for (const [args, message] of [
        [
          [...named, "--apply"],
          /^Refused: --apply changes a project only when --adopt names it too, exactly as --project does\.\n$/,
        ],
        [
          [...named, "--plan", "--apply", "--adopt", P],
          /^Refused: --plan and --apply are not given together\.\n$/,
        ],
        [
          [...named, "--adopt", P],
          /^Refused: --adopt is given with --apply only\.\n$/,
        ],
        [
          [...named, "--apply", "--adopt", P, "stray"],
          /^Refused: "\$\(yarn --silent bin blossm\)" project setup takes: /,
        ],
        [
          ["-e", "development", "--for", store, "--project", P],
          /^Refused: Name the environment, the procedure, the project and the account/,
        ],
        [
          named.slice(0, 8),
          /^Refused: Name what the project is under and the account that pays for it: /,
        ],
        [
          [...named.slice(0, 8), "--parent", PARENT],
          /^Refused: Name what the project is under/,
        ],
        [
          [
            ...named.slice(0, 8),
            "--billing-account",
            BILLING,
            "--apply",
            "--adopt",
            P,
          ],
          /^Refused: Name what the project is under/,
        ],
        [
          [...named, "--parent", PARENT],
          /^Refused: --parent is given once\.\n$/,
        ],
        [
          [...named, "--billing-account", BILLING, "--apply", "--adopt", P],
          /^Refused: --billing-account is given once\.\n$/,
        ],
        [
          [
            ...named.slice(0, 8),
            "--parent",
            "projects/123",
            "--billing-account",
            BILLING,
          ],
          /^Refused: --parent must be organizations\/<id> or folders\/<id>\.\n$/,
        ],
        [
          [...named.slice(0, 8), "--parent=", "--billing-account", BILLING],
          /^Refused: --parent must be/,
        ],
        [
          [
            ...named.slice(0, 8),
            "--parent",
            PARENT,
            "--billing-account",
            "0a1b2c",
          ],
          /^Refused: --billing-account must be a billing account id\.\n$/,
        ],
        [
          [...named.slice(0, 8), "--parent", PARENT, "--billing-account"],
          /^Refused: "\$\(yarn --silent bin blossm\)" project setup takes: /,
        ],
        [
          [...named.slice(0, 8), "--billing-account", BILLING, "--parent"],
          /^Refused: "\$\(yarn --silent bin blossm\)" project setup takes: /,
        ],
        [
          ["--for", store, "--project", P, "--account", OPERATOR],
          /^Refused: Name the environment/,
        ],
        [
          [
            ...named.slice(0, 4),
            "--project",
            "another-project",
            "--account",
            OPERATOR,
            ...named.slice(8),
          ],
          /^Refused: config\.yaml's development project is not another-project\.\n$/,
        ],
      ]) {
        const refused = blossm(cwd, ...args);
        assert.equal(refused.status, 64, args.join(" "));
        assert.match(refused.stderr, message);
        assert.equal(refused.stdout, "");
        assert(
          !/0A1B2C|0a1b2c|987654321098|projects\/123/.test(refused.stderr),
        );
      }
      assert.deepEqual(lines(), []);
      assert.deepEqual(held(), made());

      // Refused reads, with what gcloud printed about them.
      keep({
        ...made(),
        faults: Object.fromEntries(reads.map((line) => [line, "denied"])),
      });
      const unknown = blossm(cwd, ...named, "--apply", "--adopt", P);
      assert.equal(unknown.status, 2, unknown.stderr);
      assert.match(
        unknown.stdout,
        /^UNKNOWN {2}project example-network-development +permission denied, or the API is not enabled: roles\/browser would let it be read\n/,
      );
      assert(
        unknown.stdout.endsWith(
          `\n\nNothing is changed while these are not READY: ${[
            "project example-network-development",
            "parent",
            "billing",
            "billing account",
            "APIs",
            "registry blossm",
            ...HELD,
            "setup authority",
            "slice 4 setup authority",
          ].join(", ")}.\n`,
        ),
      );
      // The registry is not read where the APIs could not be.
      assert.equal(lines().length, 4);

      // An answer no read expects: it stops, says only the kind of fault
      // and changes nothing.
      fs.writeFileSync(asked, "");
      keep({ ...made(), faults: { [SERVICES]: "nonsense" } });
      const fault = blossm(cwd, ...named, "--apply", "--adopt", P);
      assert.equal(fault.status, 70);
      assert.equal(fault.stdout, "");
      assert.equal(
        fault.stderr,
        "Failed: project setup stopped on a fault of its own (TypeError). Plan again to see what the project holds.\n",
      );
      for (const { args } of lines())
        assert.match(args.join(" "), / (describe|list|get-iam-policy) /);
      assert.equal(numberIn(cwd), null);
    }).timeout(120000);
  });

  // Last, over everything every test above had it say.
  describe("what it lets out", () => {
    it("is never the operator's address, a member, the billing account or what gcloud printed", () => {
      assert(said.length > 1000, `${said.length}`);
      const all = said.join("\n");
      for (const never of [
        OPERATOR,
        OPERATOR.split("@")[0],
        "example.test",
        "user:",
        "serviceAccount:",
        "group:",
        BILLING,
        "billingAccounts",
        ...LEAK.split(" "),
        "ya29",
        "etag",
        "bindings",
        "ERROR",
        "PERMISSION_DENIED",
        "ALREADY_EXISTS",
        "INTERNAL",
        PARENT.split("/")[1],
        PARENT,
        // Nor an identity's address, anything a policy held, or what was
        // found to be another's.
        BUILD,
        PUSH,
        "gserviceaccount",
        "@",
        "projectEditor",
        "projectOwner",
        "legacyBucket",
        "allUsers",
        "allAuthenticatedUsers",
        "ABORTED",
        "INVALID_ARGUMENT",
        "NOT_FOUND",
        "HTTPError",
        "sentinel",
        FOREIGN,
        "another-number",
      ])
        assert(!all.includes(never), never);
      // What may be said is said: the project and its number, the region,
      // the names of the buckets, of the identities and of the key ring,
      // and the names of roles.
      for (const may of [
        P,
        `${NUMBER}: ${N}`,
        `--location=${R}`,
        `gs://${SOURCE}`,
        `gs://${SECRETS}`,
        `gs://${ROLES}`,
        "create blossm-build ",
        "create cloud-run-pubsub-invoker ",
        "keyrings create secrets-bucket ",
        // But for the one role nobody can run setup without, which is so
        // never left to give.
        ...GIVES.map(([, , role]) => `--role=${role} `).filter(
          (flag) => !ALREADY.includes(flag),
        ),
        ...standing.roles.map((role) => `lacks ${role}`),
        "--member=<build-identity> ",
        "--member=<selected-account> ",
        "add-iam-policy-binding <push-identity> ",
        "add-iam-policy-binding <build-identity> ",
      ])
        assert(all.includes(may), may);
      assert(!/--member=(?!<(build-identity|selected-account)> )/.test(all));
      // Nor was what the project is under or who pays handed to gcloud.
      assert(issued.length > 1000);
      for (const never of [BILLING, PARENT, PARENT.split("/")[1]])
        assert(!issued.some((arg) => arg.includes(never)), never);
      // The commands a plan shows stand the account's place in.
      assert(all.includes("--account=<selected-account>"));
      assert(!/--account=(?!<selected-account>)/.test(all));
    });

    it("was all said without gcloud itself being reached", () => {
      assert.equal(fs.existsSync(reached), false);
    });
  });
});
