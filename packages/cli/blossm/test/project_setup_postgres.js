import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import { apis, changes, postgres } from "@blossm/gcp-project-contract";

import { Refusal } from "../src/project/load.js";
import mutator, { spawned } from "../src/project/setup/gcloud.js";
import { flags, setup } from "../src/project/setup/index.js";
import { cliDir } from "./load.js";
import { PARENT, denied, failure } from "./project_check_stand_in.js";
import {
  BILLING,
  BUILD,
  CHOSEN,
  CONDITION,
  LABEL,
  LEAK,
  N,
  OPERATOR,
  P,
  PAIRING,
  PG,
  POLICY,
  POSTGRES,
  R,
  STORES,
  builder,
  databaseExists,
  gcloud,
  instance,
  logged,
  looks,
  made,
  member,
  paired,
  provisioned,
  settled,
  silent,
  whole,
} from "./project_setup_stand_in.js";

// `blossm project setup` for a workspace that keeps its stores in
// PostgreSQL, as `blossm init` writes one and its owner then chooses the
// instance, with gcloud stood in for by a made-up project. No test runs
// gcloud: every one hands setup the stand-in, and while this file runs the
// first `gcloud` on the PATH is one that only writes down that it was
// reached, which the last test holds to never having happened. No instance
// is made, no login is given a password, and nothing is billed.
const bin = path.join(cliDir, "blossm/bin/blossm");
const store = "services/animals/domains/bird/event_store";
const BOTH = ["eventStore", "viewStore"];
const INSTANCE = `sql instances describe ${PG}`;
const ACCEPT = `CREATE ${PG} IN ${P}`;
const QUESTION = `Type exactly “${ACCEPT}” to accept this billed resource: `;
const CONFIRM = { confirm: PG };

const made_ = [];
const temporary = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made_.push(dir);
  return dir;
};
let starter;
// The workspace, with the instance chosen, and then changed as what
// config.yaml says.
const workspace = (change = () => {}) => {
  const dir = temporary("blossm-project-postgres-");
  fs.cpSync(starter, dir, { recursive: true });
  const file = path.join(dir, "config.yaml");
  const config = yaml.parse(fs.readFileSync(file, "utf8"));
  config.vendors.cloud.gcp.projectSetup.development.cloudSql = { ...CHOSEN };
  // Its number is written already: that is the baseline's to do.
  config.vendors.cloud.gcp.computeUrlIds.development = Number(N);
  change(config.vendors, config);
  fs.writeFileSync(file, yaml.stringify(config));
  return dir;
};

// Everything setup said, in any test, to look through for what it must not.
const said = [];
// Every argument any test had it hand gcloud.
const issued = [];
// The bytes a password is made from in every test: what must never be
// seen is what they are written as.
const BYTES = Buffer.from(
  Array.from({ length: 32 }, (unused, at) => (at * 37 + 11) % 256),
);
const SENTINEL = BYTES.toString("hex");

const reading = (line) => / (describe|list|get-iam-policy)( |$)/.test(line);
const ran = async (
  state,
  { cwd = workspace(), stores = BOTH, answer = ACCEPT, tick, ...options } = {},
) => {
  const stand = gcloud(state);
  const logs = [];
  const asks = [];
  const slept = [];
  // Every input a command was handed, as the very bytes.
  const handed = [];
  // The reads made between one change and the next, with every read a look
  // at the project as it then was would make. A read of the instance alone
  // that follows a wait is a poll, and is no part of a look.
  const between = [{ expected: looks(state, stores), made: [] }];
  const polls = [];
  let polling = false;
  const run = async (args, input) => {
    const line = args.join(" ");
    if (input) handed.push(input);
    const poll = polling && line.startsWith(`${INSTANCE} `);
    if (poll) polls.push(line);
    else if (reading(line)) between.at(-1).made.push(line);
    polling = false;
    try {
      return await stand.run(args, input);
    } finally {
      if (poll || !reading(line))
        between.push({ expected: looks(state, stores), made: [], poll });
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
    sleep: async (time) => {
      slept.push(time);
      polling = time == 10_000;
      await tick?.(slept.length, state);
    },
    ask: async (question) => {
      asks.push(question);
      return answer;
    },
    log: (line) => logs.push(line),
    random: (size) => Buffer.from(BYTES.subarray(0, size)),
    ...options,
  }).finally(() => issued.push(...stand.ran.flat()));
  said.push(result.text, JSON.stringify(result.rows), ...logs, ...asks);
  said.push(JSON.stringify(state.inputs));
  return {
    ...result,
    ...stand,
    logs,
    asks,
    slept,
    handed,
    polls,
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
const read = (line) => `${line} --format=json --account=${OPERATOR}`;
// That every look at the project made exactly the reads of one, in their
// order, for what the project then held.
const looked = ({ between }, name) => {
  for (const { expected, made: reads, poll } of between) {
    if (poll && !reads.length) continue;
    assert.deepEqual(reads, expected.map(read), name);
  }
};

// A project that holds everything setup makes before PostgreSQL.
const based = () =>
  settled({
    ...made(),
    apis: [...apis.baseline],
    repositories: { [`${R}/blossm`]: { format: "DOCKER", bindings: [] } },
  });
// One that holds what setup makes for PostgreSQL too, with the logins
// still to make; one whose logins a person has made; and one setup has
// finished with.
const handed = () => provisioned(based());
const confirmed = () => logged(handed());
const finished = () => paired(confirmed());

const E = STORES.eventStore;
const V = STORES.viewStore;
const rowsOf = ({ database, login, secret }) => [
  `database ${database}`,
  `database login ${login}`,
  `password secret ${secret}`,
  `password secret ${secret}, version 1`,
  `build identity grants the password secret ${secret}`,
];
const KEPT = [
  `Cloud SQL instance ${PG}`,
  ...rowsOf(E),
  ...rowsOf(V),
  "build identity grants the Cloud SQL client role",
  "operator reads the database and its secrets",
];
const postgresOf = (statuses) =>
  Object.fromEntries(KEPT.map((what) => [what, statuses[what]]));
const each = (rows, status) =>
  Object.fromEntries(rows.map((what) => [what, status]));
const LOGINS = [`database login ${E.login}`, `database login ${V.login}`];
const VERSIONS = [
  `password secret ${E.secret}, version 1`,
  `password secret ${V.secret}, version 1`,
];
const AUTHORITY = "slice 5 setup authority";

// What each change is said to do, and its command as a plan shows it.
const DOES = [
  `create the Cloud SQL instance ${PG}`,
  `create the database ${E.database}`,
  `create the database ${V.database}`,
  `create the password secret ${E.secret}, empty`,
  `create the password secret ${V.secret}, empty`,
  `give the build identity roles/secretmanager.admin on the password secret ${E.secret}`,
  `give the build identity roles/secretmanager.admin on the password secret ${V.secret}`,
  "give the build identity roles/resourcemanager.projectIamAdmin on the project, only to grant roles/cloudsql.client",
  "give the operator roles/cloudsql.viewer on the project",
  "give the operator roles/secretmanager.viewer on the project",
];
const PAIRS = [E, V].flatMap(({ login, secret }) => [
  `mark ${secret} as being given its password`,
  `store a new password as version 1 of ${secret}, given as the command's input and never shown`,
  `give the login ${login} the same password, as the command's input`,
  `mark ${secret} as paired with its login`,
]);
const WAIT = `wait for ${PG} to be RUNNABLE`;
const WAITS =
  "reads it again every 10 seconds, for 60 minutes at most in one run";
const shown = (line) =>
  `gcloud ${whole(line)
    .replace(/ --format=none$/, " --account=<selected-account> --format=none")
    .replace(CONDITION, `"${CONDITION}"`)
    .replaceAll(builder, "<build-identity>")
    .replaceAll(member, "<selected-account>")}`;
const given = (line) =>
  whole(line).replace(
    / --format=none$/,
    ` --account=${OPERATOR} --format=none`,
  );
// The steps of a plan: each of `lines` as what it does and how, with the
// wait after the instance where it is among them.
const steps = (lines) =>
  lines
    .flatMap((line) => {
      const at = POSTGRES.indexOf(line);
      const does = at == -1 ? PAIRS[PAIRING.indexOf(line)] : DOES[at];
      return [[does, shown(line)], ...(at == 0 ? [[WAIT, WAITS]] : [])];
    })
    .map(([does, how], index) => `  ${index + 1}. ${does}\n     ${how}`)
    .join("\n");
const PANEL = [
  "Cloud SQL begins billing as soon as this instance is created.",
  `Project: ${P}`,
  `Instance: ${PG}`,
  `Region: ${R}`,
  "Database: PostgreSQL 17, Enterprise edition",
  "Machine: 2 CPU, 7680MiB",
  "Availability: zonal (regional creates a standby)",
  "Storage: 20 GB SSD, automatic increase enabled",
  "Backups: daily at 07:30 UTC; point-in-time recovery enabled",
  "Connectivity: public IPv4 through an enforced Cloud SQL connector; encrypted only",
  "Deletion protection: enabled",
  `Apply will require: ${ACCEPT}`,
].join("\n");
// The SQL a person runs for the event store, as the design words it.
const EVENT_SQL = `BEGIN;
DO $blossm$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'blossm_runtime') THEN
    RAISE EXCEPTION 'blossm_runtime already exists; do not replace it';
  END IF;
  EXECUTE 'CREATE ROLE blossm_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL';
END
$blossm$;
REVOKE ALL ON DATABASE blossm FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE blossm TO blossm_runtime;
COMMIT;`;
const VIEW_SQL = `BEGIN;
DO $blossm$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'blossm_views_runtime') THEN
    RAISE EXCEPTION 'blossm_views_runtime already exists; do not replace it';
  END IF;
  EXECUTE 'CREATE ROLE blossm_views_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD NULL';
END
$blossm$;
REVOKE ALL ON DATABASE blossm_views FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE blossm_views TO blossm_views_runtime;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
COMMIT;`;
const AGAIN = `run setup again with: --confirm-sql-roles=${PG}`;

// An answer of the instance's, changed before setup sees it.
const answering = (change) => (state, make, usual) => {
  const found = JSON.parse(usual());
  change(found);
  return JSON.stringify(found);
};
const unchanged = (result, name) =>
  assert.deepEqual(result.changes(), [], name);

describe("blossm project setup, for a store kept in PostgreSQL", () => {
  let reached, path_;
  before(function () {
    this.timeout(20000);
    const guard = temporary("blossm-no-gcloud-");
    reached = path.join(guard, "reached");
    fs.writeFileSync(
      path.join(guard, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${reached}"\nexit 1\n`,
      { mode: 0o755 },
    );
    path_ = process.env.PATH;
    process.env.PATH = `${guard}${path.delimiter}${path_}`;

    const root = temporary("blossm-project-postgres-init-");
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
    this.timeout(60000);
    process.env.PATH = path_;
    for (const dir of made_) fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("what it refuses before it reads", () => {
    const refused = async (change, message, options = {}) => {
      const stand = gcloud(made());
      const never = "sentinel-not-said-back";
      await assert.rejects(
        setup({
          target: store,
          env: "development",
          project: P,
          account: OPERATOR,
          parent: PARENT,
          billingAccount: BILLING,
          cwd: workspace((vendors, config) => change(vendors, config, never)),
          run: stand.run,
          ...options,
        }),
        (error) =>
          error instanceof Refusal &&
          message.test(error.message) &&
          !error.message.includes(never),
        `${message}`,
      );
      assert.deepEqual(stand.ran, []);
    };

    it("is a store's database, login, instance, secret or version that is not the one it makes, said back by none", async () => {
      for (const [kind, { database, login, secret }] of Object.entries(
        STORES,
      )) {
        const at = `config\\.yaml vendors\\.${kind}\\.postgres\\.connections\\.development`;
        const of = (vendors) => vendors[kind].postgres.connections.development;
        await refused(
          (vendors) => (of(vendors).database = "another_database"),
          new RegExp(
            `^${at}\\.database must be ${database}, the database project setup makes\\.$`,
          ),
        );
        await refused(
          (vendors) => (of(vendors).user = "another_login"),
          new RegExp(
            `^${at}\\.user must be ${login}, the login project setup makes\\.$`,
          ),
        );
        for (const elsewhere of [
          `${P}:${R}:another-pg`,
          `${P}:us-west1:${PG}`,
          `another-project:${R}:${PG}`,
        ])
          await refused(
            (vendors) => (of(vendors).cloudSqlInstance = elsewhere),
            new RegExp(
              `^${at}\\.cloudSqlInstance must be ${P}:${R}:${PG}, the instance project setup makes\\.$`,
            ),
          );
        for (const pinned of [
          { name: "another-secret", version: "1" },
          { name: secret, version: "2" },
        ])
          await refused(
            (vendors) => (of(vendors).passwordSecret = pinned),
            new RegExp(
              `^${at}\\.passwordSecret must be the name ${secret} and the version 1, the secret project setup makes\\.$`,
            ),
          );
        // One that is no connection at all is refused as a deployment's is.
        await refused(
          (vendors) => delete vendors[kind].postgres.connections.development,
          /connections\.development/,
        );
        await refused(
          (vendors, config, never) => (of(vendors).database = never),
          /must be/,
        );
      }
    });

    it("is a store kept in something it does not know", async () => {
      await refused(
        (vendors, config) => (config.defaults.viewStore = "sqlite"),
        /defaults\.viewStore/,
      );
    });

    it("is an instance with any one of its five choices not made: it makes none of them", async () => {
      for (const key of Object.keys(CHOSEN))
        await refused(
          (vendors) =>
            (vendors.cloud.gcp.projectSetup.development.cloudSql[key] = null),
          new RegExp(
            `^config\\.yaml vendors\\.cloud\\.gcp\\.projectSetup\\.development\\.cloudSql\\.${key} is not chosen: project setup makes the instance only as config\\.yaml chooses it\\.$`,
          ),
        );
      await refused(
        (vendors) => delete vendors.cloud.gcp.projectSetup,
        /cloudSql\.cpu is not chosen/,
      );
    });

    it("is --confirm-sql-roles given twice, for another instance, or where nothing is kept in PostgreSQL", async () => {
      assert.deepEqual(flags(["--confirm-sql-roles", PG]), { confirm: [PG] });
      assert.deepEqual(flags([`--confirm-sql-roles=${PG}`, "--plan"]), {
        confirm: [PG],
        plan: true,
      });
      assert.throws(() => flags(["--confirm-sql-roles"]), Refusal);
      await refused(() => {}, /^--confirm-sql-roles is given once\.$/, {
        confirm: [PG, PG],
      });
      for (const another of ["another-pg", "", "BLOSSM-PG", `${PG} `, "yes"])
        await refused(
          () => {},
          new RegExp(
            `^--confirm-sql-roles names the instance whose logins are made: ${PG}\\.$`,
          ),
          { confirm: [another] },
        );
      await refused(
        (vendors, config) => {
          config.defaults.eventStore = "mongodb";
          config.defaults.viewStore = "mongodb";
        },
        /^--confirm-sql-roles is given only where config\.yaml keeps a store in PostgreSQL\.$/,
        CONFIRM,
      );
    });
  });

  describe("a plan", () => {
    it("shows what the instance will be billed as and every step, asks nothing and changes nothing", async () => {
      const state = based();
      const result = await ran(state);
      assert.equal(result.code, 1);
      assert.deepEqual(postgresOf(result.statuses), {
        ...each(KEPT, "MISSING"),
        ...each(LOGINS, "EXTERNAL"),
        ...each(VERSIONS, "EXTERNAL"),
      });
      assert.equal(result.statuses[AUTHORITY], "READY");
      assert.deepEqual(result.blocking, []);
      assert(
        result.text.endsWith(
          `\n\n${PANEL}\n\nPlan:\n${steps(POSTGRES)}\n\nNothing was changed. To make these changes: --apply --adopt ${P}`,
        ),
        result.text,
      );
      unchanged(result);
      assert.deepEqual(state, based());
      assert.deepEqual(result.asks, []);
      assert.deepEqual(result.logs, []);
      assert.deepEqual(result.slept, []);
      looked(result);
      // The instance, and then nothing of it while it is still to make:
      // each secret is looked for, and no policy of one that is not there.
      assert.deepEqual(
        result.between[0].made.slice(-3),
        [
          INSTANCE,
          `secrets describe ${E.secret}`,
          `secrets describe ${V.secret}`,
        ].map((line) => read(`${line} --project=${P}`)),
      );
    });

    it("is for the stores config.yaml keeps in PostgreSQL, and for none where it keeps none there", async () => {
      const cwd = workspace(
        (vendors, config) => (config.defaults.viewStore = "mongodb"),
      );
      const result = await ran(based(), { cwd, stores: ["eventStore"] });
      assert.deepEqual(
        result.rows
          .map(({ what }) => what)
          .filter((what) => KEPT.includes(what)),
        [KEPT[0], ...rowsOf(E), ...KEPT.slice(-2)],
      );
      assert(
        result.text.endsWith(
          `Plan:\n${steps(POSTGRES.filter((line) => !line.includes("views")))}\n\nNothing was changed. To make these changes: --apply --adopt ${P}`,
        ),
      );
      looked(result);
      const none = await ran(based(), {
        cwd: workspace((vendors, config) => {
          config.defaults.eventStore = "mongodb";
          config.defaults.viewStore = "mongodb";
        }),
        stores: [],
      });
      assert.equal(none.code, 0);
      assert(
        !none.rows.some(({ what }) => [...KEPT, AUTHORITY].includes(what)),
      );
      looked(none);
    });

    it("does not read what needs an API that is off, and plans it all the same", async () => {
      for (const [name, rows] of [
        ["sqladmin.googleapis.com", [KEPT[0]]],
        [
          "secretmanager.googleapis.com",
          [`password secret ${E.secret}`, `password secret ${V.secret}`],
        ],
      ]) {
        const state = based();
        state.apis = state.apis.filter((api) => api != name);
        const result = await ran(state);
        for (const what of rows)
          assert.deepEqual(
            [result.by[what].status, result.by[what].detail],
            ["MISSING", `not read: ${name} is not enabled`],
          );
        assert.equal(result.statuses.APIs, "MISSING");
        assert.deepEqual(result.blocking, []);
        assert(result.planned.includes("apis"));
        assert(result.planned.includes("sqlInstance"));
        looked(result, name);
        assert(
          !result.ran.some((args) =>
            args
              .join(" ")
              .startsWith(name.startsWith("sql") ? "sql" : "secrets"),
          ),
        );
      }
    });
  });

  describe("accepting the instance", () => {
    it("is asked once, after every read, and anything but the words exactly changes nothing at all", async () => {
      for (const answer of [
        null,
        "",
        "yes",
        ACCEPT.toLowerCase(),
        `${ACCEPT} `,
        ` ${ACCEPT}`,
        ACCEPT.replace(" IN ", "  IN "),
        `${ACCEPT}\n`,
        `CREATE ${PG} IN another-project`,
        PG,
      ]) {
        // With the baseline still to make too: none of that is made either.
        const state = made();
        const result = await applied(state, { answer });
        assert.equal(result.code, 1, `${answer}`);
        unchanged(result, `${answer}`);
        assert.deepEqual(state, made());
        assert.deepEqual(result.asks, [QUESTION]);
        assert.deepEqual(result.logs, [PANEL]);
        assert(
          result.text.endsWith(
            `\n\nNothing was changed: the instance was not accepted. It is accepted at a terminal, by typing exactly: ${ACCEPT}`,
          ),
        );
        assert.equal(result.applied, undefined);
        looked(result);
      }
    });

    it("is not asked where there is no terminal, which accepts nothing", async () => {
      const state = based();
      const result = await applied(state, { ask: undefined });
      assert.equal(process.stdin.isTTY, undefined);
      assert.equal(result.code, 1);
      unchanged(result);
      assert.deepEqual(state, based());
    });

    it("is not asked while anything holds setup back, or once the instance is there or on its way", async () => {
      const held = based();
      held.roles = held.roles.filter((role) => role != "roles/cloudsql.admin");
      const stopped = await applied(held);
      assert.deepEqual(stopped.asks, []);
      unchanged(stopped);
      for (const state of [
        handed(),
        { ...handed(), secrets: {} },
        (() => {
          const pending = based();
          pending.instances[PG] = {
            ...instance(),
            state: "PENDING_CREATE",
            pending: 3,
          };
          return pending;
        })(),
      ]) {
        const result = await applied(state);
        assert.deepEqual(result.asks, []);
        assert.deepEqual(
          result.logs.filter((line) => line.includes("billing")),
          [],
        );
        assert(!result.changes().some((line) => line.includes("instances")));
      }
    });
  });

  describe("applying", () => {
    it("asks for the instance, waits for it, makes each database and each empty secret, gives the roles, and stops at the logins", async () => {
      const state = based();
      const result = await applied(state);
      assert.equal(result.code, 3);
      assert.deepEqual(result.asks, [QUESTION]);
      assert.deepEqual(result.changes(), POSTGRES.map(whole));
      assert.deepEqual(
        result.ran
          .map((args) => args.join(" "))
          .filter((line) => !reading(line)),
        POSTGRES.map(given),
      );
      // Two reads of the instance alone, ten seconds before each.
      assert.deepEqual(result.slept, [10_000, 10_000]);
      assert.deepEqual(result.polls, [
        read(`${INSTANCE} --project=${P}`),
        read(`${INSTANCE} --project=${P}`),
      ]);
      looked(result);
      assert.deepEqual(result.handed, []);
      assert.deepEqual(state, handed());
      assert.deepEqual(postgresOf(result.statuses), {
        ...each(KEPT, "READY"),
        ...each(LOGINS, "EXTERNAL"),
        ...each(VERSIONS, "EXTERNAL"),
      });
      assert.deepEqual(
        result.applied,
        [
          "sqlInstance",
          "sqlInstanceRunning",
          ...Object.keys(postgres.actions).slice(2, 11),
        ].map((id) => ({ id })),
      );
      const done = [DOES[0], WAIT, ...DOES.slice(1)]
        .map((does) => `  done     ${does}`)
        .join("\n");
      assert(result.text.startsWith(`Changed:\n${done}\n\n`), result.text);
      // And says what a person then does, with no password in it.
      assert(
        result.text.endsWith(
          [
            "Every row setup sees to is READY.",
            "",
            `Left to a person: the database logins. Setup makes none and reads none. For each database below, connect to it on ${PG} as an administrator, by a way of your own.`,
            "",
            "-- Connected to blossm, run once:",
            EVENT_SQL,
            "",
            "-- Connected to blossm, this must answer one row with every value true:",
            postgres.handoff("eventStore", {
              stores: { eventStore: { database: "blossm", user: E.login } },
            }).verify,
            "",
            "-- Connected to blossm_views, run once:",
            VIEW_SQL,
            "",
            "-- Connected to blossm_views, this must answer one row with every value true:",
            postgres.handoff("viewStore", {
              stores: {
                viewStore: { database: "blossm_views", user: V.login },
              },
            }).verify,
            "",
            `Only once each block has succeeded and every query answers true throughout, ${AGAIN}`,
          ].join("\n"),
        ),
        result.text,
      );
    });

    it("has nothing to change when run again, asks nothing, and still exits 3 at the logins", async () => {
      for (const options of [{}, { apply: true, adopt: P }]) {
        const state = handed();
        const result = await ran(state, options);
        assert.equal(result.code, 3);
        assert.deepEqual(result.actions, []);
        assert.deepEqual(result.blocking, []);
        unchanged(result);
        assert.deepEqual(result.asks, []);
        assert.deepEqual(state, handed());
        assert(result.text.includes("\n\nNo changes.\n\nLeft to a person"));
        assert(result.text.includes(EVENT_SQL));
        assert(result.text.includes(VIEW_SQL));
        assert(result.text.endsWith(AGAIN));
        looked(result);
      }
    });

    it("says how long it has waited, and nothing else, while the instance is made", async () => {
      const state = based();
      state.creating = 14;
      const result = await applied(state);
      assert.equal(result.code, 3);
      assert.equal(result.slept.length, 14);
      assert.deepEqual(result.logs, [
        PANEL,
        `Waiting for ${PG} to be RUNNABLE: 1 min`,
        `Waiting for ${PG} to be RUNNABLE: 2 min`,
      ]);
      looked(result);
    });

    it("waits an hour at most, says creation is still in progress, and when run again waits on and never asks for the instance twice", async () => {
      const state = based();
      state.creating = 100_000;
      const result = await applied(state);
      assert.equal(result.code, 1);
      assert.equal(result.slept.length, 360);
      assert(result.slept.every((time) => time == 10_000));
      assert.equal(result.polls.length, 360);
      assert.deepEqual(result.changes(), [whole(POSTGRES[0])]);
      assert(
        result.text.includes(
          `\n  failed   ${WAIT}: creation still in progress\n  not run  ${DOES[1]}\n`,
        ),
      );
      assert.deepEqual(
        [result.by[KEPT[0]].status, result.by[KEPT[0]].detail],
        ["MISSING", "not RUNNABLE yet: it is PENDING_CREATE"],
      );
      assert.deepEqual(result.actions.slice(0, 2), [
        "sqlInstanceRunning",
        "eventStoreDatabase",
      ]);
      // Again: it is not accepted again, and not asked for again.
      state.instances[PG].pending = 3;
      const again = await applied(state);
      assert.equal(again.code, 3);
      assert.deepEqual(again.asks, []);
      assert.deepEqual(again.changes(), POSTGRES.slice(1).map(whole));
      assert.deepEqual(again.slept, [10_000, 10_000, 10_000]);
      assert.deepEqual(state, { ...handed(), creating: 100_000 });
      looked(again);
      // And a plan for one that is on its way shows the wait alone first.
      const pending = based();
      pending.instances[PG] = { ...instance(), state: "PENDING_CREATE" };
      pending.instances[PG].pending = 5;
      const plan = await ran(pending);
      assert(
        plan.text.includes(`\n\nPlan:\n  1. ${WAIT}\n     ${WAITS}\n  2. `),
      );
      assert(!plan.text.includes("begins billing"));
    });

    it("stops waiting when it is told to stop, says creation is still in progress, and takes no further step", async () => {
      const state = based();
      state.creating = 100;
      const stopping = new AbortController();
      const result = await applied(state, {
        signal: stopping.signal,
        tick: (count) => count == 3 && stopping.abort(),
      });
      assert.equal(result.code, 1);
      assert.equal(result.slept.length, 3);
      assert.equal(result.polls.length, 2);
      assert.deepEqual(result.changes(), [whole(POSTGRES[0])]);
      assert(
        result.text.includes(
          `  failed   ${WAIT}: creation still in progress\n  not run  `,
        ),
      );
      // Told before it has done anything, it does nothing.
      const before = new AbortController();
      before.abort();
      const none = await applied(handed(), {
        ...CONFIRM,
        signal: before.signal,
      });
      unchanged(none);
    });

    it("proves nothing, and exits 2, when a read of the instance while it waits is refused or unanswered", async () => {
      for (const fault of [denied, silent()]) {
        const state = based();
        state.creating = 100;
        let polled = 0;
        state.faults["sql instances describe"] = (held, make, usual) => {
          // The look before the instance is asked for, the one after, and
          // one poll.
          if (++polled > 3) throw fault;
          return usual();
        };
        const result = await applied(state);
        assert.equal(result.code, 2);
        assert.equal(result.statuses[KEPT[0]], "UNKNOWN");
        assert.deepEqual(result.changes(), [whole(POSTGRES[0])]);
        assert.equal(result.slept.length, 2);
      }
    });

    it("makes each database alone where it alone is missing, and takes one that is there after its making failed as made", async () => {
      for (const { database } of [E, V]) {
        const state = handed();
        delete state.databases[`${PG}/${database}`];
        const line = POSTGRES.find((line) =>
          line.startsWith(`sql databases create ${database} `),
        );
        const plan = await ran(state);
        assert.equal(plan.code, 1);
        assert.deepEqual(postgresOf(plan.statuses), {
          ...each(KEPT, "READY"),
          ...each(LOGINS, "EXTERNAL"),
          ...each(VERSIONS, "EXTERNAL"),
          [`database ${database}`]: "MISSING",
        });
        assert(plan.text.includes(`\n\nPlan:\n${steps([line])}\n\nNothing`));
        const result = await applied(state);
        assert.equal(result.code, 3);
        assert.deepEqual(result.changes(), [whole(line)]);
        assert.deepEqual(state, handed());
      }
      // Made by another first: the command fails, and what is read decides.
      const raced = handed();
      delete raced.databases[`${PG}/blossm`];
      raced.faults["sql databases create blossm"] = (state) => {
        state.databases[`${PG}/blossm`] = {};
        throw databaseExists;
      };
      const taken = await applied(raced);
      assert.equal(taken.code, 3);
      assert(taken.text.includes(`  done     ${DOES[1]}\n`));
      // Failed, and still not there: it stops.
      const failing = handed();
      failing.databases = {};
      failing.faults["sql databases create blossm"] = silent();
      const stopped = await applied(failing);
      assert.equal(stopped.code, 1);
      assert(
        stopped.text.includes(
          `  failed   ${DOES[1]}: gcloud gave no answer in a minute\n  not run  ${DOES[2]}\n`,
        ),
      );
      assert.deepEqual(failing.databases, {});
    });
  });

  describe("what holds it back from changing anything", () => {
    const blocked = async (state, what, status, detail, options) => {
      const before = structuredClone({ ...state, faults: {} });
      for (const how of [ran, applied]) {
        const result = await how(state, options);
        assert.equal(result.code, status == "UNKNOWN" ? 2 : 1, detail);
        assert.deepEqual(
          [result.by[what].status, result.by[what].detail],
          [status, detail],
        );
        assert.deepEqual(result.actions, [], detail);
        unchanged(result, detail);
        assert.deepEqual(result.asks, [], detail);
        assert.deepEqual({ ...state, faults: {} }, before, detail);
      }
    };

    it("an instance that is there and is not as it is to be, for every setting it is held to", async () => {
      for (const [change, detail] of [
        [
          { region: "us-west1" },
          `not the connection config.yaml names, not in ${R}`,
        ],
        [{ version: "POSTGRES_16" }, "not PostgreSQL 17"],
        [{ version: "MYSQL_8_0" }, "not PostgreSQL 17"],
        [{ edition: "ENTERPRISE_PLUS" }, "not the Enterprise edition"],
        [{ tier: "db-custom-4-7680" }, "not the machine config.yaml chooses"],
        [{ tier: "db-custom-2-8192" }, "not the machine config.yaml chooses"],
        [{ tier: "db-f1-micro" }, "not the machine config.yaml chooses"],
        [
          { availability: "REGIONAL" },
          "not the availability config.yaml chooses",
        ],
        [{ diskType: "PD_HDD" }, "not on SSD"],
        [{ diskSize: 19 }, "smaller than the storage config.yaml chooses"],
        [{ autoResize: false }, "its storage does not increase by itself"],
        [{ backup: false }, "backups are off"],
        [
          { backupStartTime: "07:31" },
          "not backed up at the time config.yaml chooses",
        ],
        [{ recovery: false }, "point-in-time recovery is off"],
        [{ protected: false }, "deletion protection is off"],
        [
          { connector: "NOT_REQUIRED" },
          "connections outside a connector are allowed",
        ],
        [
          { sslMode: "ALLOW_UNENCRYPTED_AND_ENCRYPTED" },
          "unencrypted connections are allowed",
        ],
        [{ ipv4: false }, "has no public IPv4 address"],
        [
          { networks: [{ value: "0.0.0.0/0" }] },
          "networks are authorized to reach it",
        ],
        [{ state: "FAILED" }, "it is FAILED"],
        [{ state: "SUSPENDED" }, "it is SUSPENDED"],
        [{ state: "PENDING_DELETE" }, "it is PENDING_DELETE"],
      ]) {
        const state = { ...handed(), secrets: {} };
        Object.assign(state.instances[PG], change);
        await blocked(state, KEPT[0], "DRIFT", detail);
      }
      // One that is wrong and on its way is wrong, and is not waited for.
      const pending = based();
      pending.instances[PG] = {
        ...instance(),
        state: "PENDING_CREATE",
        pending: 9,
        protected: false,
      };
      const result = await applied(pending);
      assert.equal(result.statuses[KEPT[0]], "DRIFT");
      assert.deepEqual(result.slept, []);
      // A disk that has grown is not smaller than was chosen.
      const grown = handed();
      grown.instances[PG].diskSize = 500;
      assert.equal((await ran(grown)).statuses[KEPT[0]], "READY");
    });

    it("an instance whose answer does not say one of them, which proves nothing and is never taken for a conflict", async () => {
      for (const [path_, name] of [
        ["connectionName", "connection"],
        ["region", "region"],
        ["databaseVersion", "version"],
        ["settings.edition", "edition"],
        ["settings.tier", "machine"],
        ["settings.availabilityType", "availability"],
        ["settings.dataDiskType", "disk type"],
        ["settings.dataDiskSizeGb", "disk size"],
        ["settings.storageAutoResize", "automatic storage increase"],
        ["settings.backupConfiguration.enabled", "backups"],
        ["settings.backupConfiguration.startTime", "backup time"],
        [
          "settings.backupConfiguration.pointInTimeRecoveryEnabled",
          "point-in-time recovery",
        ],
        [
          "settings.backupConfiguration",
          "backups, backup time, point-in-time recovery",
        ],
        ["settings.deletionProtectionEnabled", "deletion protection"],
        ["settings.connectorEnforcement", "connector enforcement"],
        ["settings.ipConfiguration.sslMode", "encryption mode"],
        ["settings.ipConfiguration.ipv4Enabled", "public address"],
      ]) {
        const state = handed();
        const keys = path_.split(".");
        state.faults["sql instances describe"] = answering((found) => {
          const within = keys
            .slice(0, -1)
            .reduce((value, key) => value[key], found);
          delete within[keys.at(-1)];
        });
        await blocked(
          state,
          KEPT[0],
          "UNKNOWN",
          `the answer does not say its ${name}`,
        );
      }
      for (const state_ of [undefined, "REPAIRING", "ONLINE_MAINTENANCE"]) {
        const state = handed();
        state.faults["sql instances describe"] = answering((found) =>
          state_ ? (found.state = state_) : delete found.state,
        );
        await blocked(
          state,
          KEPT[0],
          "UNKNOWN",
          "the answer does not say it is RUNNABLE",
        );
      }
      // No list of networks authorizes none, as an empty one does.
      const state = handed();
      state.faults["sql instances describe"] = answering(
        (found) => delete found.settings.ipConfiguration.authorizedNetworks,
      );
      assert.equal((await ran(state)).statuses[KEPT[0]], "READY");
    });

    it("a secret kept elsewhere, and a label or a version that is not one it gives, in every way they can disagree", async () => {
      const container = `password secret ${E.secret}`;
      for (const locations of [["us-west1"], [R, "us-west1"], [], undefined]) {
        const state = handed();
        state.secrets[E.secret].locations = locations;
        await blocked(state, container, "DRIFT", `not kept in ${R} alone`);
      }
      const unsaid = handed();
      unsaid.faults[`secrets describe ${E.secret}`] = answering(
        (found) => delete found.replication,
      );
      await blocked(
        unsaid,
        container,
        "UNKNOWN",
        "the answer does not say where it is kept",
      );
      const one = { number: 1, state: "ENABLED" };
      for (const [label, versions, status, detail] of [
        ["another", [], "DRIFT", `its ${LABEL} label is not one setup gives`],
        [undefined, [], "DRIFT", `its ${LABEL} label is not one setup gives`],
        [
          "paired-v2",
          [one],
          "DRIFT",
          `its ${LABEL} label is not one setup gives`,
        ],
        [
          "empty",
          [one],
          "DRIFT",
          "holds a version it is not marked as holding",
        ],
        ["paired-v1", [], "DRIFT", "marked as paired without version 1"],
        [
          "writing-v1",
          [one],
          "UNKNOWN",
          "a run stopped while it gave the password: nothing shows whether the login has it, and it is not tried again",
        ],
        ...["empty", "writing-v1", "paired-v1"].flatMap((label) =>
          [
            [{ number: 1, state: "DISABLED" }],
            [{ number: 1, state: "DESTROYED" }],
            [{ number: 2, state: "ENABLED" }],
            [one, { number: 2, state: "ENABLED" }],
            [
              { number: 1, state: "DESTROYED" },
              { number: 2, state: "ENABLED" },
            ],
          ].map((versions) => [
            label,
            versions,
            "DRIFT",
            "it does not hold version 1 alone, enabled",
          ]),
        ),
      ]) {
        // Whether or not the logins are said to be made.
        for (const options of [{}, CONFIRM]) {
          const state = confirmed();
          state.secrets[E.secret].labels = label ? { [LABEL]: label } : {};
          state.secrets[E.secret].versions = versions;
          await blocked(state, VERSIONS[0], status, detail, options);
        }
      }
      const unlisted = confirmed();
      unlisted.faults[`secrets versions list ${E.secret}`] = () =>
        JSON.stringify([{ createTime: "some-time" }]);
      await blocked(
        unlisted,
        VERSIONS[0],
        "UNKNOWN",
        "the answer does not say what its versions are",
        CONFIRM,
      );
    });

    it("the build identity's leave to grant held any way but under the one condition, beside the right one too", async () => {
      const role = "roles/resourcemanager.projectIamAdmin";
      const what = "build identity grants the Cloud SQL client role";
      const right = () =>
        handed().bindings.find((binding) => binding.role == role).condition;
      for (const wrong of [
        { role, members: [builder] },
        {
          role,
          members: [builder],
          condition: { ...right(), title: "another-title" },
        },
        {
          role,
          members: [builder],
          condition: { ...right(), expression: "true" },
        },
        {
          role,
          members: [builder],
          condition: { title: right().title },
        },
      ])
        for (const beside of [true, false]) {
          const state = handed();
          if (!beside)
            state.bindings = state.bindings.filter(
              (binding) => binding.role != role,
            );
          state.bindings.push(wrong);
          const result = await applied(state);
          assert.equal(result.code, 1);
          assert.deepEqual(
            [result.by[what].status, result.by[what].detail],
            [
              "DRIFT",
              `holds ${role} without the grant-cloudsql-client-only condition`,
            ],
          );
          unchanged(result);
        }
      // Another member's is nothing to it, and it is given alone where it
      // alone is not held.
      const state = handed();
      state.bindings = state.bindings.filter((binding) => binding.role != role);
      state.bindings.push({ role, members: ["user:another@example.test"] });
      const result = await applied(state);
      assert.equal(result.code, 3);
      assert.deepEqual(result.changes(), [whole(POSTGRES[7])]);
      assert.deepEqual(
        state.bindings.filter(
          (binding) =>
            binding.members.includes(builder) && binding.role == role,
        ),
        [{ role, members: [builder], condition: right() }],
      );
    });

    it("a secret's policy that is open to everyone, or gives the build identity more", async () => {
      const what = `build identity grants the password secret ${V.secret}`;
      const open = handed();
      open.secrets[V.secret].bindings.push({
        role: "roles/secretmanager.secretAccessor",
        members: ["allUsers"],
      });
      await blocked(open, what, "DRIFT", "its policy is open to the public");
      const more = handed();
      more.secrets[V.secret].bindings.push({
        role: "roles/secretmanager.secretAccessor",
        members: [builder],
      });
      await blocked(
        more,
        what,
        "DRIFT",
        "the build identity holds roles/secretmanager.secretAccessor",
      );
      // Held under a condition is not held: it is given outright.
      const conditional = handed();
      conditional.secrets[V.secret].bindings = [
        {
          role: "roles/secretmanager.admin",
          members: [builder],
          condition: { title: "some", expression: "true" },
        },
      ];
      const outright = await applied(conditional);
      assert.equal(outright.code, 3);
      assert.deepEqual(outright.changes(), [whole(POSTGRES[6])]);
      assert.equal(conditional.secrets[V.secret].bindings.length, 2);
    });

    it("any one of the four roles whoever runs it holds on the project, asked for only while something here is to change", async () => {
      assert.deepEqual(postgres.roles, [
        "roles/browser",
        "roles/cloudsql.admin",
        "roles/secretmanager.admin",
        "roles/resourcemanager.projectIamAdmin",
      ]);
      for (const role of postgres.roles.slice(1, 3)) {
        const state = based();
        state.roles = state.roles.filter((held) => held != role);
        await blocked(state, AUTHORITY, "MISSING", `lacks ${role}`);
        // The whole of what is said of it.
        const result = await ran(state);
        assert(
          new RegExp(`\\nMISSING +${AUTHORITY} +lacks ${role}\\n`).test(
            result.text,
          ),
        );
        assert(
          result.text.endsWith(
            `Nothing is changed while these are not READY: ${AUTHORITY}.`,
          ),
        );
        // With nothing here to change, it is not asked for.
        const settledState = finished();
        settledState.roles = settledState.roles.filter((held) => held != role);
        const quiet = await ran(settledState, CONFIRM);
        assert.equal(quiet.code, 0);
        assert.equal(
          quiet.by[AUTHORITY].detail,
          "not needed: there is nothing to change",
        );
      }
      // A policy that cannot be read proves nothing.
      const refusedState = based();
      refusedState.faults[POLICY] = denied;
      const result = await applied(refusedState);
      assert.equal(result.code, 2);
      unchanged(result);
      assert.deepEqual(result.asks, []);
    });

    it("a read of any of it that is refused, unanswered or not whole", async () => {
      for (const words of [
        "sql instances describe",
        "sql databases describe blossm_views",
        `secrets describe ${E.secret}`,
        `secrets versions list ${V.secret}`,
        `secrets get-iam-policy ${E.secret}`,
      ])
        for (const fault of [denied, silent(), () => "{"]) {
          const state = confirmed();
          state.faults[words] = fault;
          const result = await applied(state, CONFIRM);
          assert.equal(result.code, 2, words);
          unchanged(result, words);
          assert.deepEqual(state.inputs, []);
        }
    });
  });

  describe("the logins, which a person makes", () => {
    it("are never READY without --confirm-sql-roles, and READY with it for that run alone", async () => {
      const without = await ran(finished());
      assert.equal(without.code, 3);
      assert.deepEqual(postgresOf(without.statuses), {
        ...each(KEPT, "READY"),
        ...each(LOGINS, "EXTERNAL"),
      });
      assert.equal(
        without.by[LOGINS[0]].detail,
        "made and confirmed in SQL by a person: run the verification query `blossm project setup` prints for blossm, and every value must be true",
      );
      // With every password given, only the queries are shown again.
      assert(without.text.includes("\n\nNo changes.\n\nLeft to a person"));
      assert(!without.text.includes("CREATE ROLE"));
      assert(!without.text.includes("run once"));
      assert(
        without.text.includes(
          "FROM (SELECT 1) AS one LEFT JOIN pg_roles r ON r.rolname = 'blossm_runtime';",
        ),
      );
      assert(
        without.text.endsWith(
          `Only once every query answers true throughout, ${AGAIN}`,
        ),
      );
      const state = finished();
      const result = await ran(state, CONFIRM);
      assert.equal(result.code, 0);
      assert.deepEqual(postgresOf(result.statuses), each(KEPT, "READY"));
      assert.equal(
        result.by[LOGINS[1]].detail,
        "confirmed by whoever runs this, for this run alone",
      );
      assert(result.text.endsWith("\n\nNo changes."));
      unchanged(result);
      assert.deepEqual(state, finished());
      looked(result);
    });

    it("are not taken as made before the instance and each database are READY, and nothing is then changed", async () => {
      const detail =
        "confirmed before the instance and its database were READY: run setup without --confirm-sql-roles first";
      const pending = based();
      pending.instances[PG] = { ...instance(), state: "PENDING_CREATE" };
      pending.instances[PG].pending = 9;
      const one = confirmed();
      delete one.databases[`${PG}/blossm_views`];
      for (const [state, early] of [
        [based(), LOGINS],
        [pending, LOGINS],
        [one, LOGINS.slice(1)],
      ]) {
        const before = structuredClone(state);
        for (const how of [ran, applied]) {
          const result = await how(state, CONFIRM);
          assert.equal(result.code, 1);
          for (const what of LOGINS)
            assert.deepEqual(
              [result.by[what].status, result.by[what].detail],
              early.includes(what)
                ? ["MISSING", detail]
                : [
                    "READY",
                    "confirmed by whoever runs this, for this run alone",
                  ],
            );
          assert.deepEqual(result.actions, []);
          assert(result.planned.length);
          unchanged(result);
          assert.deepEqual(result.asks, []);
          assert.deepEqual(state.inputs, []);
          assert.deepEqual(
            result.text.split("\n").at(-1),
            `Nothing is changed while these are not READY: ${early.join(", ")}.`,
          );
        }
        // But for the reads of an instance on its way, which bring it on.
        if (state != pending) assert.deepEqual(state, before);
      }
    });
  });

  describe("giving each login its password", () => {
    it("plans the four steps for each store, with no password and nothing of one in any of them", async () => {
      const state = confirmed();
      const result = await ran(state, CONFIRM);
      assert.equal(result.code, 1);
      assert.deepEqual(postgresOf(result.statuses), {
        ...each(KEPT, "READY"),
        ...each(VERSIONS, "MISSING"),
      });
      assert.equal(result.by[VERSIONS[0]].detail, "holds no password yet");
      assert(
        result.text.endsWith(
          `\n\nPlan:\n${steps(PAIRING)}\n\nNothing was changed. To make these changes: --apply --adopt ${P}`,
        ),
        result.text,
      );
      unchanged(result);
      assert.deepEqual(state, confirmed());
      assert.deepEqual(result.handed, []);
    });

    it("marks the secret, hands the same 64 characters to the secret and, with one new line, to the login, marks it paired, and keeps none of it", async () => {
      const state = confirmed();
      const result = await applied(state, CONFIRM);
      assert.equal(result.code, 0, result.text);
      assert.deepEqual(result.changes(), PAIRING.map(whole));
      assert.deepEqual(
        result.ran
          .map((args) => args.join(" "))
          .filter((line) => !reading(line)),
        PAIRING.map(given),
      );
      looked(result);
      assert.deepEqual(result.asks, []);
      assert(result.text.endsWith("\n\nEvery row is READY."));
      assert.deepEqual(postgresOf(result.statuses), each(KEPT, "READY"));
      // What each command was handed: 64 lower case hexadecimal characters
      // and no new line for the secret, and the same with one new line,
      // last, for the login.
      assert.deepEqual(
        state.inputs,
        [E, V].flatMap(({ login, secret }) => [
          {
            line: `secrets versions add ${secret} --data-file=- --project=${P}`,
            bytes: 64,
            hexadecimal: true,
            newlines: [],
          },
          {
            line: `sql users set-password ${login} --instance=${PG} --prompt-for-password --project=${P}`,
            bytes: 65,
            hexadecimal: true,
            newlines: [-1],
          },
        ]),
      );
      for (const { login, secret } of [E, V]) {
        const kept = state.secrets[secret];
        assert.deepEqual(kept.labels, { [LABEL]: "paired-v1" });
        assert.deepEqual(
          kept.versions.map(({ number, state }) => [number, state]),
          [[1, "ENABLED"]],
        );
        // The login was given what the secret holds, once.
        assert.equal(state.logins[`${PG}/${login}`].set, 1);
        assert.equal(
          state.logins[`${PG}/${login}`].digest,
          kept.versions[0].digest,
        );
      }
      // Every buffer it held is cleared: the four it handed over.
      assert.deepEqual(
        result.handed.map((bytes) => bytes.length),
        [64, 65, 64, 65],
      );
      for (const bytes of result.handed)
        assert(bytes.every((byte) => byte == 0));

      // Run again, nothing is given again: not a version, and no password.
      const kept = structuredClone(state);
      for (const options of [CONFIRM, { ...CONFIRM, apply: true, adopt: P }]) {
        const again = await ran(state, options);
        assert.equal(again.code, 0);
        assert(again.text.endsWith("\n\nNo changes."));
        unchanged(again);
        assert.deepEqual(again.handed, []);
      }
      assert.deepEqual(state, kept);
    });

    it("makes a password of 32 random bytes each time, as their 64 lower case hexadecimal characters", async () => {
      const asked = [];
      const seen = [];
      let raw;
      const stand = gcloud(confirmed());
      const { apply, forget, flow } = mutator({
        project: P,
        region: R,
        account: OPERATOR,
        choices: CHOSEN,
        run: async (args, input) => {
          if (input) seen.push(Buffer.from(input).toString("latin1"));
          return stand.run(args, input);
        },
        random: (size) => {
          asked.push(size);
          return (raw = Buffer.from(BYTES.subarray(0, size)));
        },
      });
      assert.deepEqual(await apply("eventStorePassword:version"), {});
      // The bytes it was made from are cleared as soon as it is written.
      assert(raw.length == 32 && raw.every((byte) => byte == 0));
      assert.deepEqual(flow(), { eventStore: "version-added" });
      assert.deepEqual(await apply("eventStorePassword:login"), {});
      assert.deepEqual(flow(), { eventStore: "sql-set" });
      assert.deepEqual(asked, [32]);
      assert.deepEqual(seen, [SENTINEL, `${SENTINEL}\n`]);
      assert.match(seen[0], /^[0-9a-f]{64}$/);
      forget();
      // And of real random bytes where none are stood in: never the same.
      const real = [];
      const held = [];
      const one = mutator({
        project: P,
        region: R,
        account: OPERATOR,
        choices: CHOSEN,
        run: async (args, input) => {
          held.push(input);
          real.push(Buffer.from(input).toString("latin1"));
        },
      });
      await one.apply("eventStorePassword:version");
      await one.apply("viewStorePassword:version");
      assert.match(real[0], /^[0-9a-f]{64}$/);
      assert.match(real[1], /^[0-9a-f]{64}$/);
      assert.notEqual(real[0], real[1]);
      // Held for the login until it is told to forget, and then cleared.
      assert(held.every((bytes) => bytes.some((byte) => byte != 0)));
      one.forget();
      assert(held.every((bytes) => bytes.every((byte) => byte == 0)));
    });

    it("keeps no password when it stops between the version and the login", async () => {
      const state = confirmed();
      state.faults[`secrets versions add ${E.secret}`] = (held, make) => {
        make();
        // What is read next proves nothing, so the login is not reached.
        state.faults[`secrets versions list ${E.secret}`] = denied;
      };
      const result = await applied(state, CONFIRM);
      assert.equal(result.code, 2);
      assert.deepEqual(result.changes(), PAIRING.slice(0, 2).map(whole));
      assert.deepEqual(
        result.handed.map((bytes) => bytes.length),
        [64],
      );
      assert(result.handed[0].every((byte) => byte == 0));
    });

    it("starts again from a secret marked as being written that holds no version, and never from one that holds one", async () => {
      const state = confirmed();
      state.secrets[E.secret].labels[LABEL] = "writing-v1";
      const plan = await ran(state);
      assert.equal(plan.code, 3);
      assert.equal(plan.statuses[VERSIONS[0]], "EXTERNAL");
      const result = await applied(state, CONFIRM);
      assert.equal(result.code, 0);
      assert.deepEqual(result.changes(), PAIRING.slice(1).map(whole));
      // One that holds a version may have given it to the login, or not.
      const stopped = confirmed();
      stopped.secrets[V.secret].labels[LABEL] = "writing-v1";
      stopped.secrets[V.secret].versions = [{ number: 1, state: "ENABLED" }];
      const held = await applied(stopped, CONFIRM);
      assert.equal(held.code, 2);
      unchanged(held);
      assert.deepEqual(stopped.inputs, []);
    });

    it("pairs one store alone where the other is paired already", async () => {
      const state = finished();
      state.secrets[V.secret].labels[LABEL] = "empty";
      state.secrets[V.secret].versions = [];
      const untouched = structuredClone(state.secrets[E.secret]);
      const result = await applied(state, CONFIRM);
      assert.equal(result.code, 0);
      assert.deepEqual(result.changes(), PAIRING.slice(4).map(whole));
      assert.deepEqual(state.secrets[E.secret], untouched);
      assert.equal(state.logins[`${PG}/${E.login}`].set, 1);
    });

    it("stops, proving nothing, when either command it hands the password to fails or is not answered, whatever became of it, and never tries again", async () => {
      const unsure =
        "a command that gives the password gave no sure answer: nothing shows whether the login has it, and it is not tried again";
      for (const [words, at] of [
        [`secrets versions add ${E.secret}`, 1],
        [`sql users set-password ${E.login}`, 2],
      ])
        for (const fault of [
          // It did nothing.
          () => {
            throw failure("INTERNAL: something went wrong");
          },
          () => {
            throw silent();
          },
          // It did it, and the answer was lost.
          (state, make) => {
            make();
            throw silent();
          },
          (state, make) => {
            make();
            throw failure("UNAVAILABLE: try again");
          },
        ]) {
          const state = confirmed();
          state.faults[words] = fault;
          const result = await applied(state, CONFIRM);
          assert.equal(result.code, 2, words);
          assert.deepEqual(
            [result.by[VERSIONS[0]].status, result.by[VERSIONS[0]].detail],
            ["UNKNOWN", unsure],
          );
          // Nothing after it is run: no login given a password after a
          // version that failed, no mark of pairing, nothing of the views.
          assert.deepEqual(
            result.changes(),
            PAIRING.slice(0, at + 1).map(whole),
            words,
          );
          assert.equal(state.secrets[E.secret].labels[LABEL], "writing-v1");
          assert.equal(state.secrets[V.secret].labels[LABEL], "empty");
          assert(state.secrets[E.secret].versions.length <= 1);
          for (const bytes of result.handed)
            assert(bytes.every((byte) => byte == 0));
          assert(
            result.text.includes(`  failed   ${PAIRS[at]}: `) &&
              result.text.includes(`\n  not run  ${PAIRS[at + 1]}\n`),
          );
          // Run again, it never gives another password where a version is
          // held: one that holds none is all it starts again from.
          const before = state.secrets[E.secret].versions.length;
          delete state.faults[words];
          const again = await applied(state, CONFIRM);
          if (before) {
            assert.equal(again.code, 2);
            unchanged(again);
            assert.equal(
              again.by[VERSIONS[0]].detail,
              "a run stopped while it gave the password: nothing shows whether the login has it, and it is not tried again",
            );
          } else {
            assert.equal(again.code, 0);
            assert.equal(state.secrets[E.secret].versions.length, 1);
          }
        }
    });

    it("takes a mark as made only when what is read shows it, and never marks a secret paired that this run did not pair", async () => {
      // The first mark fails: nothing was handed anywhere.
      const state = confirmed();
      state.faults[`secrets update ${E.secret}`] = denied;
      const result = await applied(state, CONFIRM);
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), [whole(PAIRING[0])]);
      assert.deepEqual(state.inputs, []);
      // The last mark fails after the login has its password: the run
      // stops, and a later one cannot know the login has it.
      const last = confirmed();
      let marks = 0;
      last.faults[`secrets update ${E.secret}`] = (held, make, usual) => {
        if (++marks == 2) throw denied;
        return usual();
      };
      const stopped = await applied(last, CONFIRM);
      assert.equal(stopped.code, 1);
      assert.deepEqual(stopped.changes(), PAIRING.slice(0, 4).map(whole));
      assert.equal(last.secrets[E.secret].labels[LABEL], "writing-v1");
      assert.equal(
        stopped.by[VERSIONS[0]].detail,
        "being paired with its login",
      );
      delete last.faults[`secrets update ${E.secret}`];
      const later = await applied(last, CONFIRM);
      assert.equal(later.code, 2);
      unchanged(later);
      // It was made, and the answer lost: what is read says so.
      const lost = confirmed();
      marks = 0;
      lost.faults[`secrets update ${E.secret}`] = (held, make) => {
        make();
        if (++marks == 2) throw silent();
        return "";
      };
      assert.equal((await applied(lost, CONFIRM)).code, 0);
    });

    it("gives no password to a login that is not there, and makes none", async () => {
      const state = handed();
      const result = await applied(state, CONFIRM);
      assert.equal(result.code, 2);
      assert.deepEqual(result.changes(), PAIRING.slice(0, 3).map(whole));
      assert.deepEqual(state.logins, {});
      assert(
        !result.ran.some((args) =>
          /users (create|delete)/.test(args.join(" ")),
        ),
      );
    });
  });

  describe("what it runs gcloud with", () => {
    it("can change nothing but what the contract names, each as the contract words it", async () => {
      const state = based();
      const stand = gcloud(state);
      const {
        apply,
        shown: shows,
        forget,
      } = mutator({
        project: P,
        region: R,
        account: OPERATOR,
        choices: CHOSEN,
        run: stand.run,
        random: (size) => Buffer.from(BYTES.subarray(0, size)),
      });
      const fault = /^Error: That is not a change project setup makes\.$/;
      for (const not of [
        "sqlInstanceRunning",
        "postgresAuthority",
        "eventStoreLogin",
        "sql instances patch",
        "sql instances delete",
        "sql users create",
        "sql users delete",
        "sql users list",
        "secrets versions access",
        "secrets versions disable",
        "secrets versions destroy",
        "secrets delete",
        "secrets set-iam-policy",
        "projects set-iam-policy",
        "eventStoreSecretAdmin:roles/owner",
        "operatorDatabaseRoles:roles/cloudsql.admin",
        "buildGrantsSqlClient:roles/resourcemanager.projectIamAdmin",
        "eventStorePassword:access",
        "eventStorePassword",
        ["secrets", "versions", "access", "1", `--secret=${E.secret}`],
      ]) {
        await assert.rejects(async () => apply(not), fault, `${not}`);
        assert.throws(() => shows(not), /not a change project setup makes/);
      }
      // A password's steps only in their order: none marked paired that
      // this run did not pair, no login given one before a secret holds
      // it, and no second password.
      const order =
        /^Error: That change is not made before the ones it follows\.$/;
      await assert.rejects(
        async () => apply("eventStorePassword:paired"),
        order,
      );
      await assert.rejects(
        async () => apply("eventStorePassword:login"),
        order,
      );
      assert.deepEqual(stand.ran, []);
      assert.deepEqual(state, based());

      const ids = Object.keys(postgres.actions).filter(
        (id) => id != "sqlInstanceRunning",
      );
      assert.deepEqual(ids, [
        "sqlInstance",
        "eventStoreDatabase",
        "viewStoreDatabase",
        "eventStoreSecret",
        "viewStoreSecret",
        "eventStoreSecretAdmin:roles/secretmanager.admin",
        "viewStoreSecretAdmin:roles/secretmanager.admin",
        "buildGrantsSqlClient",
        "operatorDatabaseRoles:roles/cloudsql.viewer",
        "operatorDatabaseRoles:roles/secretmanager.viewer",
        "eventStorePassword:writing",
        "eventStorePassword:version",
        "eventStorePassword:login",
        "eventStorePassword:paired",
        "viewStorePassword:writing",
        "viewStorePassword:version",
        "viewStorePassword:login",
        "viewStorePassword:paired",
      ]);
      assert.deepEqual(
        Object.keys(changes).slice(-19),
        Object.keys(postgres.actions),
      );
      assert.deepEqual(ids.map(shows), [...POSTGRES, ...PAIRING].map(shown));
      // Each as it is run, on a project that has its instance and logins.
      state.instances[PG] = instance();
      logged(state);
      for (const id of ids.slice(1)) assert.deepEqual(await apply(id), {}, id);
      assert.deepEqual(
        stand.changes(),
        [...POSTGRES.slice(1), ...PAIRING].map(whole),
      );
      await assert.rejects(
        async () => apply("eventStorePassword:version"),
        order,
      );
      await assert.rejects(
        async () => apply("eventStorePassword:login"),
        order,
      );
      forget();
      // No command is one that makes, changes or removes a login, reads
      // what a secret holds, or changes or removes an instance.
      for (const args of stand.ran)
        assert(
          !/sql users (create|delete)|versions (access|disable|destroy|enable)|instances (patch|delete)|remove-iam|set-iam/.test(
            args.join(" "),
          ),
        );
    });

    it("hands a password to gcloud as its input and nothing else: no argument, no environment and no shell", async () => {
      const calls = [];
      const written = [];
      const exec = (file, args, options, callback) => {
        calls.push({ file, args, options });
        setImmediate(() => callback(null, "", ""));
        return {
          stdin: {
            on: () => {},
            end: (input) => written.push(input),
          },
        };
      };
      const input = Buffer.from(SENTINEL);
      await spawned(["secrets", "versions", "add"], exec, input);
      await spawned(["services", "enable"], exec);
      assert.deepEqual(written, [input, undefined]);
      for (const { file, args, options } of calls) {
        assert.equal(file, "gcloud");
        assert.equal(options.shell, undefined);
        assert(!JSON.stringify([args, options]).includes(SENTINEL));
        assert.equal(options.timeout, 60_000);
      }
    });
  });

  // The command itself, with a `gcloud` of the test's own first on the PATH:
  // the stand-in as a program, which keeps the project in a file and is
  // handed what setup hands gcloud, on a pipe of its own.
  describe("from the command line", () => {
    let dir, kept, asked;
    const program = () => {
      dir = temporary("blossm-stand-in-gcloud-");
      kept = path.join(dir, "project.json");
      asked = path.join(dir, "asked");
      fs.writeFileSync(asked, "");
      fs.writeFileSync(
        path.join(dir, "gcloud"),
        `#!/usr/bin/env node
(async () => {
  const fs = require("node:fs");
  const { gcloud } = await import(${JSON.stringify(
    new URL("./project_setup_stand_in.js", import.meta.url).href,
  )});
  const typed = [];
  for await (const chunk of process.stdin) typed.push(chunk);
  const args = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify({
    args,
    env: Object.entries(process.env).flat().join(" "),
  }) + "\\n");
  const state = JSON.parse(fs.readFileSync(${JSON.stringify(kept)}, "utf8"));
  try {
    process.stdout.write(
      await gcloud(state, { ordered: false }).run(
        args,
        typed.length ? Buffer.concat(typed) : undefined,
      ),
    );
    fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify(state));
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
    const blossm = (cwd, ...args) => {
      const result = spawnSync(
        process.execPath,
        [
          bin,
          "project",
          "setup",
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

    it("accepts no instance where what it reads from is no terminal, changes nothing and exits 1", function () {
      this.timeout(120000);
      program();
      keep(based());
      const cwd = workspace();
      const plan = blossm(cwd, "--plan");
      assert.equal(plan.status, 1, plan.stderr);
      assert(plan.stdout.includes(`\n${PANEL}\n\nPlan:\n`));
      const result = blossm(cwd, "--apply", "--adopt", P);
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.stderr, "");
      assert(result.stdout.startsWith(`${PANEL}\n`));
      assert(
        result.stdout.endsWith(
          `Nothing was changed: the instance was not accepted. It is accepted at a terminal, by typing exactly: ${ACCEPT}\n`,
        ),
      );
      assert.deepEqual(held(), JSON.parse(JSON.stringify(based())));
      // Refused before anything is read.
      fs.writeFileSync(asked, "");
      const twice = blossm(
        cwd,
        ...["--confirm-sql-roles", PG, "--confirm-sql-roles", PG],
      );
      assert.equal(twice.status, 64);
      assert.equal(
        twice.stderr,
        "Refused: --confirm-sql-roles is given once.\n",
      );
      assert.equal(fs.readFileSync(asked, "utf8"), "");
    });

    it("exits 3 at the logins, and then gives each its password over a pipe of gcloud's own and exits 0", function () {
      this.timeout(240000);
      program();
      keep(confirmed());
      const cwd = workspace();
      const waiting = blossm(cwd, "--plan");
      assert.equal(waiting.status, 3, waiting.stderr);
      assert(waiting.stdout.includes(EVENT_SQL));
      const result = blossm(
        cwd,
        ...["--apply", "--adopt", P, "--confirm-sql-roles", PG],
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.equal(result.stderr, "");
      assert(result.stdout.endsWith("\nEvery row is READY.\n"));
      const state = held();
      assert.deepEqual(
        state.inputs.map(({ bytes, hexadecimal, newlines }) => [
          bytes,
          hexadecimal,
          newlines,
        ]),
        [
          [64, true, []],
          [65, true, [-1]],
          [64, true, []],
          [65, true, [-1]],
        ],
      );
      for (const { login, secret } of [E, V]) {
        assert.equal(state.secrets[secret].labels[LABEL], "paired-v1");
        assert.equal(state.secrets[secret].versions.length, 1);
        assert.equal(
          state.logins[`${PG}/${login}`].digest,
          state.secrets[secret].versions[0].digest,
        );
      }
      // Two passwords, and not the same one.
      assert.notEqual(
        state.secrets[E.secret].versions[0].digest,
        state.secrets[V.secret].versions[0].digest,
      );
      // Nothing gcloud was run with, as an argument or in its
      // environment, is 64 hexadecimal characters.
      const all = fs.readFileSync(asked, "utf8");
      assert(all.includes("--data-file=-"));
      assert(!/(^|[^0-9a-f])[0-9a-f]{64}([^0-9a-f]|$)/m.test(all));
      assert(!/[0-9a-f]{64}/.test(result.stdout));
      const again = blossm(cwd, "--plan", "--confirm-sql-roles", PG);
      assert.equal(again.status, 0);
      assert(again.stdout.endsWith("\nNo changes.\n"));
    });
  });

  describe("what it lets out", () => {
    it("is never a password, the operator's address, a member, a policy or what gcloud printed", () => {
      const all = said.join("\n");
      assert(issued.length > 1000);
      for (const never of [
        SENTINEL,
        SENTINEL.slice(0, 16),
        BYTES.toString("base64"),
        OPERATOR,
        "user:",
        "serviceAccount:",
        BUILD,
        "gserviceaccount",
        "@",
        BILLING,
        PARENT,
        PARENT.split("/")[1],
        ...LEAK.split(" "),
        "etag",
        "bindings",
        "digest",
        "ERROR",
        "PERMISSION_DENIED",
        "NOT_FOUND",
        "ALREADY_EXISTS",
        "HTTPError",
        "INTERNAL",
        "UNAVAILABLE",
      ])
        assert(!all.includes(never), never);
      // No argument gcloud was ever handed holds a password, or what the
      // project is under or who pays.
      for (const never of [SENTINEL, SENTINEL.slice(0, 16), BILLING, PARENT])
        assert(!issued.some((arg) => arg.includes(never)), never);
      // Nor does any workspace a test wrote.
      for (const dir of made_.filter((dir) => fs.existsSync(dir)))
        for (const file of fs.readdirSync(dir, { recursive: true })) {
          const at = path.join(dir, `${file}`);
          if (fs.statSync(at).isFile() && fs.statSync(at).size < 1_000_000)
            assert(!fs.readFileSync(at, "latin1").includes(SENTINEL), at);
        }
      // What may be said is said.
      for (const may of [
        P,
        PG,
        `--region=${R}`,
        "--member=<build-identity> ",
        "--member=<selected-account> ",
        "--account=<selected-account>",
        "--data-file=-",
        "--prompt-for-password",
        "roles/cloudsql.viewer",
        `lacks roles/cloudsql.admin`,
      ])
        assert(all.includes(may), may);
      assert(!/--member=(?!<(build-identity|selected-account)> )/.test(all));
      assert(!/--account=(?!<selected-account>)/.test(all));
    });

    it("was all said without gcloud itself being reached", () => {
      assert.equal(fs.existsSync(reached), false);
    });
  });
});
