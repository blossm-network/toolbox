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
import { blockingOf } from "../src/project/setup/plan.js";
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
  etag,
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
// A run of lower case hexadecimal as long as a password, or as a good part
// of one: nothing setup says has one.
const HEXADECIMAL = /[0-9a-f]{24,}/;

const reading = (line) => / (describe|list|get-iam-policy)( |$)/.test(line);
const ran = async (
  state,
  {
    cwd = workspace(),
    stores = BOTH,
    answer = ACCEPT,
    tick,
    pollTakes = 0,
    ...options
  } = {},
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
  // The reads setup's own changes make first: a secret, read as it is
  // before it is marked. They are told from a look's by how they end.
  const claims = [];
  // Whether every buffer handed over was cleared by the time a secret
  // was marked as paired.
  const cleared = [];
  // The time setup goes by, which only waiting and reading move on.
  let time = 0;
  let polling = false;
  // What a read of the instance is bounded by: the time it was given,
  // from when it was given it. A read that would take longer is never
  // answered, and the bound is.
  let bound;
  const run = async (args, input) => {
    const line = args.join(" ");
    if (input) handed.push(input);
    const poll = polling && line.startsWith(`${INSTANCE} `);
    const claim = reading(line) && line.endsWith(" --format=json");
    if (poll) {
      polls.push(line);
      if (bound && time + pollTakes > bound.at) {
        time = bound.at;
        polling = false;
        bound.pass();
        return new Promise(() => {});
      }
      time += pollTakes;
    } else if (claim) claims.push(line);
    else if (reading(line)) between.at(-1).made.push(line);
    if (line.includes(`${LABEL}=paired-v1`))
      cleared.push(handed.every((bytes) => bytes.every((byte) => byte == 0)));
    polling = false;
    try {
      return await stand.run(args, input);
    } finally {
      if (poll || (!reading(line) && !claim))
        between.push({ expected: looks(state, stores), made: [], poll });
      else if (claim) between.at(-1).expected = looks(state, stores);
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
    sleep: async (waited) => {
      slept.push(waited);
      time += waited;
      polling = waited == 10_000;
      await tick?.(slept.length, state);
    },
    clock: () => time,
    timer: (given) =>
      new Promise((pass) => (bound = { at: time + given, pass })),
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
    elapsed: time,
    handed,
    polls,
    claims,
    cleared,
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
  `mark ${secret} as being given its password, if it is still as it was read`,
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
    .replace(/--etag="e[0-9]+"/, "--etag=<etag-as-read>")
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
            "What this SQL does, and all it does: it makes each login with no password and none of a superuser's attributes, takes PUBLIC's privileges from that login's own database, and gives the login CONNECT and CREATE there. It does not close any other database on the instance to the login: PostgreSQL lets every login connect to, and make temporary tables in, each database PUBLIC still holds those on, `postgres` among them. Take those from PUBLIC yourself if the instance is to keep them apart.",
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
      // The hour is up as the last ten seconds end: it is not read then.
      assert.equal(result.slept.length, 360);
      assert(result.slept.every((time) => time == 10_000));
      assert.equal(result.polls.length, 359);
      assert.equal(result.elapsed, 3_600_000);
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

    it("an instance that is there and is not safe, for everything any instance is held to", async () => {
      for (const [change, detail] of [
        [
          { region: "us-west1" },
          `not the connection config.yaml names, not in ${R}`,
        ],
        [{ version: "POSTGRES_16" }, "not PostgreSQL 17"],
        [{ version: "MYSQL_8_0" }, "not PostgreSQL 17"],
        [
          { activation: "NEVER" },
          "it is stopped: its activation policy is not ALWAYS",
        ],
        [{ autoResize: false }, "its storage does not increase by itself"],
        [{ backup: false }, "backups are off"],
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
        ["settings.activationPolicy", "activation policy"],
        ["settings.storageAutoResize", "automatic storage increase"],
        ["settings.backupConfiguration.enabled", "backups"],
        [
          "settings.backupConfiguration.pointInTimeRecoveryEnabled",
          "point-in-time recovery",
        ],
        ["settings.backupConfiguration", "backups, point-in-time recovery"],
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
          condition: { ...right(), expression: "true" },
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
      // Held under the same condition by another name, it is held: what a
      // condition is called enforces nothing.
      const renamed = handed();
      renamed.bindings.find((binding) => binding.role == role).condition.title =
        "made-by-hand";
      const same = await applied(renamed);
      assert.equal(same.statuses[what], "READY");
      unchanged(same);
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
        assert.equal(state.logins[`${PG}/${login}`].same, true);
      }
      // Each secret was read once more, as it was, before it was marked.
      assert.deepEqual(
        result.claims,
        [E, V].map(
          ({ secret }) =>
            `secrets describe ${secret} --project=${P} --account=${OPERATOR} --format=json`,
        ),
      );
      // Every buffer it held is cleared: the four it handed over, and
      // each before its secret was marked as paired.
      assert.deepEqual(result.cleared, [true, true]);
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
      // What is seen of each input is whether it is as it is to be, and
      // never the input: nothing here keeps a password or makes anything
      // from one.
      const digit = (byte) => (byte >= 97 ? byte - 87 : byte - 48);
      const written = (bytes) =>
        bytes.length >= 64 &&
        BYTES.every(
          (byte, at) =>
            ((digit(bytes[at * 2]) << 4) | digit(bytes[at * 2 + 1])) == byte,
        );
      const lower = (bytes) =>
        bytes.every(
          (byte) => (byte >= 48 && byte <= 57) || (byte >= 97 && byte <= 102),
        );
      const asked = [];
      const seen = [];
      let raw, first;
      const stand = gcloud(confirmed(), { ordered: false });
      const { apply, forget, flow } = mutator({
        project: P,
        region: R,
        account: OPERATOR,
        number: N,
        choices: CHOSEN,
        run: async (args, input) => {
          if (input) {
            seen.push({
              bytes: input.length,
              lower: lower(input.subarray(0, 64)),
              written: written(input),
              // What the login is handed is what the secret was, and then
              // one new line.
              same: first ? first.equals(input.subarray(0, 64)) : undefined,
              ends: input[64],
            });
            first ??= input;
          }
          return stand.run(args, input);
        },
        random: (size) => {
          asked.push(size);
          return (raw = Buffer.from(BYTES.subarray(0, size)));
        },
      });
      assert.deepEqual(await apply("eventStorePassword:writing"), {});
      assert.deepEqual(await apply("eventStorePassword:version"), {});
      // The bytes it was made from are cleared as soon as it is written.
      assert(raw.length == 32 && raw.every((byte) => byte == 0));
      assert.deepEqual(flow(), { eventStore: "version-added" });
      assert.deepEqual(await apply("eventStorePassword:login"), {});
      assert.deepEqual(flow(), { eventStore: "sql-set" });
      assert.deepEqual(asked, [32]);
      assert.deepEqual(seen, [
        {
          bytes: 64,
          lower: true,
          written: true,
          same: undefined,
          ends: undefined,
        },
        { bytes: 65, lower: true, written: true, same: true, ends: 10 },
      ]);
      forget();
      // And of real random bytes where none are stood in: never the same.
      const held = [];
      const other = gcloud(confirmed(), { ordered: false });
      const one = mutator({
        project: P,
        region: R,
        account: OPERATOR,
        number: N,
        choices: CHOSEN,
        run: async (args, input) => {
          if (input) held.push(input);
          return other.run(args, input);
        },
      });
      for (const store of ["eventStore", "viewStore"]) {
        await one.apply(`${store}Password:writing`);
        await one.apply(`${store}Password:version`);
      }
      assert.deepEqual(
        held.map((bytes) => [bytes.length, lower(bytes)]),
        [
          [64, true],
          [64, true],
        ],
      );
      assert(!held[0].equals(held[1]));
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

    it("never gives a password to a secret found marked as being written that holds a version", async () => {
      // It may have given it to the login, or not.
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
      assert.deepEqual(
        result.changes(),
        PAIRING.slice(4).map((line) => whole(line).replace('"e1"', '"e3"')),
      );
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
            // One that holds none is not taken up again either: nothing
            // shows that the run that marked it has stopped.
            assert.equal(again.code, 1);
            unchanged(again);
            assert.equal(state.secrets[E.secret].versions.length, 0);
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
        number: N,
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
      // Nor a version in a secret this run has not itself marked.
      await assert.rejects(
        async () => apply("eventStorePassword:version"),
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
            on: (event, listener) => event == "finish" && listener(),
            end: (input) => written.push(input),
          },
        };
      };
      // Not a password: the digits in their order, four times.
      const typed = "0123456789abcdef".repeat(4);
      const input = Buffer.from(typed);
      await spawned(["secrets", "versions", "add"], exec, input);
      await spawned(["services", "enable"], exec);
      assert.deepEqual(written, [input, undefined]);
      for (const { file, args, options } of calls) {
        assert.equal(file, "gcloud");
        assert.equal(options.shell, undefined);
        assert(!JSON.stringify([args, options]).includes(typed));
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
        // Each command here is a program of its own, which keeps nothing
        // of what it was handed: that the login was handed what the
        // secret was is held to where one stand-in sees both.
        assert.equal(state.logins[`${PG}/${login}`].set, 1);
      }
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

  describe("an instance that is already there", () => {
    // One made by hand, safe, and not as config.yaml would have it made.
    const byHand = () => {
      const state = based();
      state.instances[PG] = {
        ...instance(),
        edition: "ENTERPRISE_PLUS",
        tier: "db-perf-optimized-N-2",
        availability: "REGIONAL",
        diskType: "HYPERDISK_BALANCED",
        diskSize: 10,
        backupStartTime: "01:00",
      };
      return state;
    };
    const profileless = () =>
      workspace((vendors) => delete vendors.cloud.gcp.projectSetup);

    it("is adopted as it is, with or without a profile in config.yaml, and how it was made is left to a person", async () => {
      for (const [cwd, detail] of [
        [
          undefined,
          "not as project setup would make it: not the Enterprise edition, not the machine config.yaml chooses, not the availability config.yaml chooses, not on SSD, smaller than the storage config.yaml chooses, not backed up at the time config.yaml chooses. Setup leaves it as it is: confirm it is as intended",
        ],
        [
          profileless(),
          "not as project setup would make it: not the Enterprise edition, not on SSD. Setup leaves it as it is: confirm it is as intended",
        ],
      ]) {
        const state = byHand();
        const plan = await ran(state, { ...(cwd && { cwd }) });
        assert.equal(plan.code, 1);
        assert.deepEqual(
          [plan.by[KEPT[0]].status, plan.by[KEPT[0]].detail],
          ["EXTERNAL", detail],
        );
        // It holds nothing back, is never asked for or waited on, and is
        // not billed anew: no question is put.
        assert.deepEqual(
          plan.actions,
          Object.keys(postgres.actions).slice(2, 11),
        );
        assert(!plan.text.includes("begins billing"));
        const result = await applied(state, { ...(cwd && { cwd }) });
        assert.equal(result.code, 3, result.text);
        assert.deepEqual(result.asks, []);
        assert.deepEqual(result.changes(), POSTGRES.slice(1).map(whole));
        assert.equal(result.statuses[KEPT[0]], "EXTERNAL");
        assert.deepEqual(result.slept, []);
        // And to the end: its logins made, their passwords given, it is
        // still a person's to confirm and nothing of setup's is left.
        const done = await applied(logged(state), {
          ...CONFIRM,
          ...(cwd && { cwd }),
        });
        assert.equal(done.code, 3);
        assert.deepEqual(done.changes(), PAIRING.map(whole));
        assert.deepEqual(
          Object.entries(done.statuses).filter(
            ([, status]) => status != "READY",
          ),
          [[KEPT[0], "EXTERNAL"]],
        );
        assert(done.text.endsWith("\n\nEvery row setup sees to is READY."));
        assert(!done.text.includes("Left to a person"));
      }
      // One that is as config.yaml chooses, or that config.yaml chooses
      // nothing for, is READY.
      const asMade = await ran(handed(), { cwd: profileless() });
      assert.equal(asMade.statuses[KEPT[0]], "READY");
    });

    it("adopts the development project's instance, as its owner read it on 2026-12-14", async () => {
      // A shared-core tier, a disk of 10 GB, backups at 06:00, no list of
      // authorized networks at all, and secrets that carry no label.
      const real = (labelled) => {
        const state = finished();
        Object.assign(state.instances[PG], {
          tier: "db-f1-micro",
          diskSize: 10,
          backupStartTime: "06:00",
          networks: undefined,
        });
        if (!labelled)
          for (const { secret } of [E, V]) state.secrets[secret].labels = {};
        return state;
      };
      const profile =
        "not as project setup would make it: not the machine config.yaml chooses, smaller than the storage config.yaml chooses, not backed up at the time config.yaml chooses. Setup leaves it as it is: confirm it is as intended";
      for (const [cwd, row] of [
        // Its config.yaml has no projectSetup: nothing of its profile is
        // compared, and nothing is refused.
        [profileless(), ["READY", undefined]],
        [undefined, ["EXTERNAL", profile]],
      ]) {
        // Unlabelled, each secret is in DRIFT and setup touches nothing.
        const bare = real(false);
        const before = structuredClone(bare);
        const held = await applied(bare, { ...CONFIRM, ...(cwd && { cwd }) });
        assert.deepEqual(
          [held.by[KEPT[0]].status, held.by[KEPT[0]].detail || undefined],
          row,
        );
        for (const version of VERSIONS)
          assert.deepEqual(
            [held.by[version].status, held.by[version].detail],
            ["DRIFT", `its ${LABEL} label is not one setup gives`],
          );
        assert.equal(held.code, 1);
        unchanged(held);
        assert.deepEqual(held.asks, []);
        assert.deepEqual({ ...bare, faults: {} }, { ...before, faults: {} });
        // Labelled paired-v1 by its owner, it is all there: only the
        // logins, and how the instance was made, wait on a person.
        const whole_ = await applied(real(true), { ...(cwd && { cwd }) });
        assert.equal(whole_.code, 3, whole_.text);
        unchanged(whole_);
        assert.deepEqual(
          Object.entries(postgresOf(whole_.statuses)).filter(
            ([, status]) => status != "READY",
          ),
          [
            ...(row[0] == "EXTERNAL" ? [[KEPT[0], "EXTERNAL"]] : []),
            ...LOGINS.map((login) => [login, "EXTERNAL"]),
          ],
        );
        const confirmed_ = await applied(real(true), {
          ...CONFIRM,
          ...(cwd && { cwd }),
        });
        assert.equal(confirmed_.code, row[0] == "EXTERNAL" ? 3 : 0);
        unchanged(confirmed_);
      }
    });

    it("is never adopted where it is not safe, however it was made: that holds everything back", async () => {
      for (const [change, detail] of [
        [
          (made) => (made.activation = "NEVER"),
          "it is stopped: its activation policy is not ALWAYS",
        ],
        [(made) => (made.protected = false), "deletion protection is off"],
        [(made) => (made.recovery = false), "point-in-time recovery is off"],
        [
          (made) => (made.networks = [{ value: "0.0.0.0/0" }]),
          "networks are authorized to reach it",
        ],
        [(made) => (made.state = "FAILED"), "it is FAILED"],
        [(made) => (made.version = "POSTGRES_16"), "not PostgreSQL 17"],
      ])
        for (const cwd of [undefined, profileless()]) {
          const state = byHand();
          change(state.instances[PG]);
          for (const how of [ran, applied]) {
            const result = await how(state, { ...(cwd && { cwd }) });
            assert.equal(result.code, 1, detail);
            assert.deepEqual(
              [result.by[KEPT[0]].status, result.by[KEPT[0]].detail],
              ["DRIFT", detail],
            );
            unchanged(result, detail);
            assert.deepEqual(result.actions, []);
            assert(
              result.text.includes(
                `Nothing is changed while these are not READY: ${KEPT[0]}`,
              ),
            );
          }
        }
      // Nor where what keeps it safe is not said.
      const unsaid = byHand();
      unsaid.faults[INSTANCE] = answering(
        (found) => delete found.settings.deletionProtectionEnabled,
      );
      const result = await applied(unsaid);
      assert.equal(result.code, 2);
      assert.deepEqual(
        [result.by[KEPT[0]].status, result.by[KEPT[0]].detail],
        ["UNKNOWN", "the answer does not say its deletion protection"],
      );
      unchanged(result);
    });

    it("is not made where config.yaml does not choose all of it, and that is said only once the project has been read", async () => {
      for (const [change, names] of [
        [
          (vendors) => delete vendors.cloud.gcp.projectSetup,
          "cpu, memory, availability, storageSize, backupStartTime",
        ],
        [
          (vendors) =>
            (vendors.cloud.gcp.projectSetup.development.cloudSql.memory = null),
          "memory",
        ],
      ])
        for (const how of [ran, applied]) {
          const state = based();
          const result = await how(state, { cwd: workspace(change) });
          assert.equal(result.code, 1);
          assert.deepEqual(
            [result.by[KEPT[0]].status, result.by[KEPT[0]].detail],
            [
              "MISSING",
              `not there, and config.yaml chooses no ${names} for it: project setup makes an instance only as config.yaml chooses it`,
            ],
          );
          assert.deepEqual(result.actions, []);
          assert.deepEqual(result.asks, []);
          unchanged(result);
          assert(result.ran.length > 4);
        }
    });

    it("holds one this run makes to everything config.yaml chooses", async () => {
      // What comes up is not what was asked for.
      const state = based();
      state.creating = 1;
      state.faults[INSTANCE] = answering(
        (found) => (found.settings.tier = "db-custom-1-3840"),
      );
      const result = await applied(state);
      assert.equal(result.code, 1);
      assert.deepEqual(
        [result.by[KEPT[0]].status, result.by[KEPT[0]].detail],
        ["DRIFT", "not the machine config.yaml chooses"],
      );
      assert.deepEqual(result.changes(), [whole(POSTGRES[0])]);
      // Run again, it is one that is there.
      const again = await ran(state);
      assert.equal(again.statuses[KEPT[0]], "EXTERNAL");
    });

    it("lets only what a person does for a store's PostgreSQL wait without holding setup back", () => {
      const row = (id, status, actions) => ({
        id,
        status,
        ...(actions && { actions }),
      });
      const blocks = (rows) => blockingOf(rows).map(({ id }) => id);
      assert.deepEqual(
        blocks([
          row("project", "READY"),
          row("sqlInstance", "EXTERNAL"),
          row("eventStoreLogin", "EXTERNAL"),
          row("eventStorePassword", "EXTERNAL"),
          row("eventStoreDatabase", "MISSING", ["eventStoreDatabase"]),
        ]),
        [],
      );
      // What is not READY and not setup's to mend holds it back: a row of
      // any other part that waits on a person, and any row of this part
      // that conflicts, is missing or proves nothing.
      assert.deepEqual(
        blocks([
          row("parent", "EXTERNAL"),
          row(undefined, "EXTERNAL"),
          row("sqlInstance", "DRIFT"),
          row("eventStoreLogin", "MISSING"),
          row("eventStorePassword", "UNKNOWN"),
          row("eventStoreSecret", "EXTERNAL", ["eventStoreSecret"]),
        ]),
        [
          "parent",
          undefined,
          "sqlInstance",
          "eventStoreLogin",
          "eventStorePassword",
        ],
      );
    });
  });

  describe("waiting, and being told to stop", () => {
    // The instance read so many times before the poll that is answered
    // another way, once: the look that finds none, the look after it is
    // asked for, and then the polls.
    const once = (at, answer) => {
      let reads = 0;
      const fault = (state, make, usual) =>
        ++reads == at ? answer(usual) : usual();
      fault.reads = () => reads;
      return fault;
    };

    it("stops at an instance a poll shows has failed or proves nothing of, whatever a later read would say", async () => {
      for (const [answer, code, status, detail, failed] of [
        [
          (usual) =>
            JSON.stringify({ ...JSON.parse(usual()), state: "FAILED" }),
          1,
          "DRIFT",
          "it is FAILED",
          "it is in DRIFT: it is FAILED",
        ],
        [
          () => {
            throw denied;
          },
          2,
          "UNKNOWN",
          "permission denied, or the API is not enabled: roles/cloudsql.viewer would let it be read",
          "nothing was proved of it",
        ],
        [
          () => {
            throw silent();
          },
          2,
          "UNKNOWN",
          undefined,
          "nothing was proved of it",
        ],
      ]) {
        const state = based();
        state.creating = 2;
        const fault = (state.faults[INSTANCE] = once(3, answer));
        const result = await applied(state);
        assert.equal(result.code, code);
        assert.equal(result.statuses[KEPT[0]], status);
        if (detail) assert.equal(result.by[KEPT[0]].detail, detail);
        assert.deepEqual(result.changes(), [whole(POSTGRES[0])]);
        assert.deepEqual(result.slept, [10_000]);
        assert.deepEqual(result.actions, []);
        // Nothing is read after it that could say otherwise.
        assert.equal(fault.reads(), 3);
        assert(
          result.text.includes(
            `\n  failed   ${WAIT}: ${failed}\n  not run  ${DOES[1]}\n`,
          ),
          result.text,
        );
        assert(
          result.text.endsWith(
            "Not every row is READY: plan again to see what is left.",
          ),
        );
      }
    });

    it("waits by the time that has passed, not by how often it has read", async () => {
      // Each read of the instance takes a minute: an hour is 52 of them,
      // ten seconds apart, and the last is given the 20 seconds that are
      // left and no more.
      const state = based();
      state.creating = 100_000;
      const result = await applied(state, { pollTakes: 60_000 });
      assert.equal(result.code, 1);
      assert.equal(result.slept.length, 52);
      assert.equal(result.polls.length, 52);
      assert.equal(result.elapsed, 3_600_000);
      assert.equal(
        result.by[KEPT[0]].detail,
        "not RUNNABLE yet: it is PENDING_CREATE",
      );
      assert(
        result.text.includes(
          `\n  failed   ${WAIT}: creation still in progress\n`,
        ),
      );
      assert.deepEqual(result.logs.slice(1, 4), [
        `Waiting for ${PG} to be RUNNABLE: 1 min`,
        `Waiting for ${PG} to be RUNNABLE: 2 min`,
        `Waiting for ${PG} to be RUNNABLE: 3 min`,
      ]);
      assert.equal(
        result.logs.at(-1),
        `Waiting for ${PG} to be RUNNABLE: 59 min`,
      );
    });

    it("is never at it for more than the hour, wherever in a sleep or a read the hour ends", async () => {
      for (const [pollTakes, polls, last] of [
        // 14 seconds a round: the 258th sleep is cut to the 2 left.
        [4_000, 257, 2_000],
        // The hour ends in a read: 2 seconds in, of the 9.5 it would take.
        [9_500, 185, 10_000],
        // And as a read ends: the next sleep is not begun.
        [50_000, 60, 10_000],
      ]) {
        const state = based();
        state.creating = 100_000;
        const result = await applied(state, { pollTakes });
        assert.equal(result.elapsed, 3_600_000, `${pollTakes}`);
        assert.equal(result.polls.length, polls, `${pollTakes}`);
        assert.equal(result.slept.at(-1), last);
        assert(result.slept.every((time) => time <= 10_000));
        assert.equal(result.code, 1);
        assert(
          result.text.includes(
            `\n  failed   ${WAIT}: creation still in progress\n`,
          ),
        );
      }
      // What a read in its last moments shows is answered as it was read.
      const state = based();
      state.creating = 100_000;
      const failed = await applied(state, {
        pollTakes: 9_500,
        tick: (sleeps, held) =>
          sleeps == 184 && (held.instances[PG].state = "FAILED"),
      });
      assert.equal(failed.elapsed, 3_588_000);
      assert.equal(failed.polls.length, 184);
      assert.deepEqual(
        [failed.by[KEPT[0]].status, failed.by[KEPT[0]].detail],
        ["DRIFT", "it is FAILED"],
      );
      assert(
        failed.text.includes(
          `\n  failed   ${WAIT}: it is in DRIFT: it is FAILED\n`,
        ),
      );
    });

    it("takes no step and asks nothing once it is told to stop, whenever that is", async () => {
      const stopped =
        "\n\nStopped: it was told to stop, and did nothing further.";
      // While it first reads the project: nothing is asked, nothing made.
      for (const [state, options] of [
        [based(), {}],
        [confirmed(), CONFIRM],
      ]) {
        const stopping = new AbortController();
        state.faults[INSTANCE] = (held, make, usual) => {
          stopping.abort();
          return usual();
        };
        const result = await applied(state, {
          ...options,
          signal: stopping.signal,
        });
        assert.equal(result.code, 1);
        assert.deepEqual(result.asks, []);
        unchanged(result);
        assert(result.text.endsWith(stopped), result.text);
      }
      // While it is asked whether the instance is accepted: accepted or
      // not, it is not made.
      const asking = new AbortController();
      const asked = await applied(based(), {
        signal: asking.signal,
        ask: async () => {
          asking.abort();
          return ACCEPT;
        },
      });
      assert.equal(asked.code, 1);
      unchanged(asked);
      assert(asked.text.endsWith(stopped));
      // While a command runs: it is left to finish, read, and the next is
      // not run.
      const during = handed();
      delete during.databases[`${PG}/${E.database}`];
      delete during.databases[`${PG}/${V.database}`];
      const running = new AbortController();
      during.faults[`sql databases create ${E.database}`] = (held, make) => {
        running.abort();
        make();
      };
      const result = await applied(during, { signal: running.signal });
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), [whole(POSTGRES[1])]);
      assert(
        result.text.includes(`  done     ${DOES[1]}\n  not run  ${DOES[2]}\n`),
      );
      assert(result.text.endsWith(stopped));
      // Told as the last step ends, with nothing left: it is done.
      const last = handed();
      delete last.databases[`${PG}/${V.database}`];
      const ending = new AbortController();
      last.faults[`sql databases create ${V.database}`] = (held, make) => {
        ending.abort();
        make();
      };
      const done = await applied(last, { signal: ending.signal });
      assert.equal(done.code, 3);
      assert(!done.text.includes("Stopped"));
    });
  });

  describe("a password, between two runs and at a pipe", () => {
    const of = (run, random) =>
      mutator({
        project: P,
        region: R,
        account: OPERATOR,
        number: N,
        choices: CHOSEN,
        run,
        ...(random && { random }),
      });

    it("is stored by one of two runs at most, however they fall together", async () => {
      // Two programs, one project: each reads the secret as empty, and
      // each then marks it. One mark is refused.
      for (const store of ["eventStore", "viewStore"]) {
        const state = confirmed();
        const [first, second] = [0, 1].map(() =>
          of(gcloud(state, { ordered: false }).run),
        );
        const marks = await Promise.all(
          [first, second].map(({ apply }) => apply(`${store}Password:writing`)),
        );
        assert.deepEqual(
          marks.map(({ failed }) => failed).sort(),
          [undefined, "gcloud did not do it"].sort(),
        );
        const { secret } = STORES[store];
        assert.equal(state.secrets[secret].labels[LABEL], "writing-v1");
        // Only the one whose mark was made goes on to store a version.
        const order =
          /^Error: That change is not made before the ones it follows\.$/;
        const stores = await Promise.allSettled(
          [first, second].map(({ apply }) => apply(`${store}Password:version`)),
        );
        assert.deepEqual(stores.map(({ status }) => status).sort(), [
          "fulfilled",
          "rejected",
        ]);
        assert.match(`${stores.find(({ reason }) => reason).reason}`, order);
        assert.equal(state.secrets[secret].versions.length, 1);
        assert.deepEqual(
          [first.flow()[store], second.flow()[store]].sort(),
          ["version-added", undefined].sort(),
        );
        first.forget();
        second.forget();
      }
      // One after the other is the same: the second finds it marked.
      const state = confirmed();
      const [first, second] = [0, 1].map(() =>
        of(gcloud(state, { ordered: false }).run),
      );
      assert.deepEqual(await first.apply("eventStorePassword:writing"), {});
      assert.deepEqual(await second.apply("eventStorePassword:writing"), {
        failed: "it is not as empty as it was read",
      });
      assert.equal(state.secrets[E.secret].etag, 2);
    });

    it("marks a secret only as it has itself just read it: empty, and under the etag that read gave", async () => {
      const state = confirmed();
      const stand = gcloud(state, { ordered: false });
      const { apply, shown, flow } = of(stand.run);
      assert.equal(
        shown("eventStorePassword:writing"),
        `gcloud secrets update ${E.secret} --update-labels=${LABEL}=writing-v1 --etag=<etag-as-read> --project=${P} --account=<selected-account> --format=none`,
      );
      assert.deepEqual(await apply("eventStorePassword:writing"), {});
      assert.deepEqual(flow(), { eventStore: "claimed" });
      assert.deepEqual(
        stand.ran.map((args) => args.join(" ")),
        [
          `secrets describe ${E.secret} --project=${P} --account=${OPERATOR} --format=json`,
          `secrets update ${E.secret} --update-labels=${LABEL}=writing-v1 --etag="e1" --project=${P} --account=${OPERATOR} --format=none`,
        ],
      );
      // Not twice by one run.
      await assert.rejects(
        async () => apply("eventStorePassword:writing"),
        /not made before/,
      );
      // Not one that is not empty, is another's, or whose etag is not
      // said or is not one: it is read, and nothing is asked of it.
      for (const [change, failed] of [
        [
          (found) => (found.labels[LABEL] = "writing-v1"),
          "it is not as empty as it was read",
        ],
        [
          (found) => (found.labels[LABEL] = "paired-v1"),
          "it is not as empty as it was read",
        ],
        [(found) => delete found.labels, "it is not as empty as it was read"],
        [
          (found) => (found.name = found.name.replace(V.secret, E.secret)),
          "it is not as empty as it was read",
        ],
        [(found) => delete found.etag, "it is not as empty as it was read"],
        [(found) => (found.etag = 7), "it is not as empty as it was read"],
        [
          (found) => (found.etag = '"e1" --update-labels=x=y'),
          "it is not as empty as it was read",
        ],
        [(found) => (found.etag = ""), "it is not as empty as it was read"],
      ]) {
        const other = confirmed();
        other.faults[`secrets describe ${V.secret}`] = answering(change);
        const one = gcloud(other, { ordered: false });
        const fresh = of(one.run);
        assert.deepEqual(await fresh.apply("viewStorePassword:writing"), {
          failed,
        });
        assert.equal(one.ran.length, 1);
        assert.deepEqual(fresh.flow(), {});
        await assert.rejects(
          async () => fresh.apply("viewStorePassword:version"),
          /not made before/,
        );
      }
      // A read that is refused, or is no answer, marks nothing either.
      for (const fault of [denied, silent(), () => "not json"]) {
        const other = confirmed();
        other.faults[`secrets describe ${V.secret}`] = fault;
        const one = gcloud(other, { ordered: false });
        const result = await of(one.run).apply("viewStorePassword:writing");
        assert.equal(typeof result.failed, "string");
        assert.equal(one.ran.length, 1);
      }
    });

    it("stops where another run marked the secret first, or has marked it and stored nothing, and stores no version", async () => {
      // Changed between this run's read and its mark.
      const raced = confirmed();
      raced.faults[`secrets update ${E.secret}`] = (state, make) => {
        state.secrets[E.secret].etag++;
        make();
      };
      const lost = await applied(raced, CONFIRM);
      assert.equal(lost.code, 1);
      assert.deepEqual(lost.changes(), [whole(PAIRING[0])]);
      assert.deepEqual(lost.handed, []);
      assert(
        lost.text.includes(
          `  failed   ${PAIRS[0]}: gcloud did not do it\n  not run  ${PAIRS[1]}\n`,
        ),
      );
      assert.deepEqual(raced.secrets[E.secret].versions, []);
      // Found marked, with nothing in it: not taken over by any run.
      const marked = confirmed();
      marked.secrets[E.secret].labels[LABEL] = "writing-v1";
      marked.secrets[E.secret].etag++;
      for (const how of [ran, applied]) {
        const result = await how(marked, CONFIRM);
        assert.equal(result.code, 1);
        assert.deepEqual(
          [result.by[VERSIONS[0]].status, result.by[VERSIONS[0]].detail],
          [
            "MISSING",
            `marked as being given a password, and holds none: another run may be at work. If none is, label it ${LABEL}=empty and run setup again`,
          ],
        );
        unchanged(result);
        assert.deepEqual(result.actions, []);
      }
      // Labelled empty again by a person, it is given its password.
      marked.secrets[E.secret].labels[LABEL] = "empty";
      marked.secrets[E.secret].etag++;
      const again = await applied(marked, CONFIRM);
      assert.equal(again.code, 0);
      assert.equal(
        again.changes()[0],
        whole(PAIRING[0]).replace('"e1"', etag({ etag: 3 })),
      );
    });

    it("takes a pipe that broke, or was not written to the end, for a command that failed, whatever the command then says", async () => {
      const stand = (how) => (file, args, options, callback) => {
        const listeners = {};
        const stdin = {
          on: (event, listener) => ((listeners[event] = listener), stdin),
          end: () => how(listeners, () => callback(null, "done", "")),
        };
        return { stdin };
      };
      const input = () => Buffer.from("0123456789abcdef");
      const broken = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
      // Written whole: done.
      assert.equal(
        await spawned(
          ["secrets", "versions", "add"],
          stand((listeners, exit) => {
            listeners.finish();
            exit();
          }),
          input(),
        ),
        "done",
      );
      for (const [name, how] of [
        [
          "broken, then exit zero",
          (listeners, exit) => {
            listeners.error(broken);
            exit();
          },
        ],
        [
          "exit zero, then broken",
          (listeners, exit) => {
            exit();
            listeners.error(broken);
          },
        ],
        // Never written to the end, and never said to have failed.
        ["not finished", (listeners, exit) => exit()],
        [
          "finished, and then broken",
          (listeners, exit) => {
            listeners.finish();
            listeners.error(broken);
            exit();
          },
        ],
      ]) {
        const failed = await spawned(
          ["sql", "users", "set-password"],
          stand(how),
          input(),
        ).then(
          () => undefined,
          (error) => error,
        );
        assert(failed instanceof Error, name);
        // Its kind and no more.
        assert.equal(
          failed.message,
          "The command's input was not written whole.",
        );
        assert.equal(failed.stderr, undefined);
      }
      // A command handed nothing is as it ever was.
      assert.equal(
        await spawned(
          ["services", "enable"],
          stand((listeners, exit) => exit()),
        ),
        "done",
      );
      // And setup, handed such a failure, never marks the secret paired.
      for (const words of [
        `secrets versions add ${E.secret}`,
        `sql users set-password ${E.login}`,
      ]) {
        const state = confirmed();
        state.faults[words] = (held, make) => {
          make();
          throw new Error("The command's input was not written whole.");
        };
        const result = await applied(state, CONFIRM);
        assert.equal(result.code, 2);
        assert.equal(result.statuses[VERSIONS[0]], "UNKNOWN");
        assert.equal(state.secrets[E.secret].labels[LABEL], "writing-v1");
        assert(!result.changes().some((line) => line.includes("paired-v1")));
      }
    });

    it("clears what it holds as soon as a command it was handed to fails, and before a secret is marked paired", async () => {
      // On failure, at once: nothing here tells it to forget.
      for (const [id, before] of [
        ["eventStorePassword:version", ["eventStorePassword:writing"]],
        [
          "eventStorePassword:login",
          ["eventStorePassword:writing", "eventStorePassword:version"],
        ],
      ]) {
        const state = confirmed();
        const stand = gcloud(state, { ordered: false });
        const held = [];
        let failing = false;
        const { apply, flow } = of(async (args, input) => {
          if (input) held.push(input);
          if (failing) throw failure("INTERNAL: something went wrong");
          return stand.run(args, input);
        });
        for (const step of before) assert.deepEqual(await apply(step), {});
        failing = true;
        assert.deepEqual(await apply(id), { failed: "gcloud did not do it" });
        assert.equal(held.length, before.length);
        assert(
          held.every((bytes) => bytes.every((byte) => byte == 0)),
          id,
        );
        assert.deepEqual(flow(), { eventStore: "unsure" });
      }
      // And through setup: cleared by the time each secret is marked.
      const result = await applied(confirmed(), CONFIRM);
      assert.equal(result.code, 0);
      assert.deepEqual(result.cleared, [true, true]);
      assert.equal(result.handed.length, 4);
    });
  });

  describe("an answer that is not what was asked for", () => {
    it("proves nothing: a database, a secret or a version that is another's, and a policy that is no policy", async () => {
      for (const [words, change, what, detail] of [
        [
          `sql databases describe ${E.database}`,
          (found) => (found.name = V.database),
          KEPT[1],
          "the answer is not this database's",
        ],
        [
          `sql databases describe ${E.database}`,
          (found) => (found.instance = "another"),
          KEPT[1],
          "the answer is not this database's",
        ],
        [
          `secrets describe ${E.secret}`,
          (found) => (found.name = found.name.replace(E.secret, V.secret)),
          KEPT[3],
          "the answer is not this secret's",
        ],
        [
          `secrets versions list ${E.secret}`,
          (found) =>
            (found[0].name = found[0].name.replace(E.secret, V.secret)),
          VERSIONS[0],
          "the answer does not say what its versions are",
        ],
        [
          `secrets versions list ${E.secret}`,
          (found) => (found[0].name = found[0].name.replace(N, "another")),
          VERSIONS[0],
          "the answer does not say what its versions are",
        ],
        [
          `secrets get-iam-policy ${E.secret}`,
          (found) => (found.bindings = [null]),
          KEPT[5],
          "the answer is not in the form expected",
        ],
        // Members said as text, in which the member is found all the same.
        [
          `secrets get-iam-policy ${E.secret}`,
          (found) => (found.bindings[0].members = builder),
          KEPT[5],
          "the answer is not in the form expected",
        ],
        [
          INSTANCE,
          (found) => (found.settings.backupConfiguration = null),
          KEPT[0],
          "the answer does not say its backups, point-in-time recovery",
        ],
      ]) {
        const state = finished();
        state.faults[words] = answering(change);
        for (const how of [ran, applied]) {
          const result = await how(state, CONFIRM);
          assert.equal(result.code, 2, detail);
          assert.deepEqual(
            [result.by[what].status, result.by[what].detail],
            ["UNKNOWN", detail],
          );
          unchanged(result);
        }
      }
    });
  });

  describe("what it lets out", () => {
    it("is never a password, the operator's address, a member, a policy or what gcloud printed", () => {
      const all = said.join("\n");
      assert(issued.length > 1000);
      for (const never of [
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
        '"etag"',
        "etag:",
        '"e1"',
        "bindings",
        "ERROR",
        "PERMISSION_DENIED",
        "NOT_FOUND",
        "ALREADY_EXISTS",
        "HTTPError",
        "INTERNAL",
        "UNAVAILABLE",
      ])
        assert(!all.includes(never), never);
      // Nor a run of hexadecimal as long as a good part of a password.
      assert(!HEXADECIMAL.test(all));
      // No argument gcloud was ever handed holds one, or what the project
      // is under or who pays.
      assert(!issued.some((arg) => HEXADECIMAL.test(arg)));
      for (const never of [BILLING, PARENT])
        assert(!issued.some((arg) => arg.includes(never)), never);
      // Nor does any workspace a test wrote.
      for (const dir of made_.filter((dir) => fs.existsSync(dir)))
        for (const file of fs.readdirSync(dir, { recursive: true })) {
          const at = path.join(dir, `${file}`);
          if (fs.statSync(at).isFile() && fs.statSync(at).size < 1_000_000)
            assert(!/[0-9a-f]{64}/.test(fs.readFileSync(at, "latin1")), at);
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
