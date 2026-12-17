import fs from "node:fs";
import readline from "node:readline";
import { setTimeout as later } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import chalk from "chalk";
import yaml from "yaml";
import roboSay, { runner } from "@blossm/robo-say";
import { UnknownFlag } from "@blossm/normalize-cli/unknown_flag.js";

import {
  changesFor,
  dnsAndKeys,
  fixed,
  identities,
  names,
  postgres,
  networkSlice,
  subnetRange,
} from "@blossm/gcp-project-contract";
import {
  eventStoreKind,
  postgresConnection,
  viewStoreKind,
} from "@blossm/merge-cli-template/src/deployment_config.js";

import load, { Refusal, given } from "../load.js";
import reader from "../gcloud.js";
import mutator from "./gcloud.js";
import {
  changed,
  code,
  declined,
  holding,
  instance,
  planned,
  slice,
  stopped,
  unranged,
} from "./plan.js";

// The action that makes the service subnet, which alone takes a range.
const subnet = "network:services-subnet";

// `blossm project setup -e <env> --for <procedure> --project <project-id>
// --account <operator> --parent <parent> --billing-account <id>
// [--plan | --apply --adopt <project-id>] [--confirm-sql-roles <instance>]
// [--core-project <core-project-id> [--adopt-core <core-project-id>]]`:
// brings a project that is already made, under its parent and paid for, to
// hold the baseline APIs and the registry, writes its number to
// config.yaml, makes the two fixed identities, the three buckets and the
// secrets key ring and gives the build identity and the operator the roles
// they hold on each, and then, where config.yaml keeps a store in
// PostgreSQL, makes the Cloud SQL instance, each store's database and its
// empty password secret and gives the roles that go with them.
//
// For a network built around another's core it does one thing more, and
// only when told the core's project with --core-project: it gives the
// build identity leave to read the core's repository, on that repository
// alone. Nothing else of a core is ever changed, and without the flag
// nothing of one is read. It applies that only to a core named three times
// over as well: by config.yaml's core registry, by --core-project and by
// --adopt-core.
//
// It plans unless told to apply, and applies only to a project named three
// times over: by config.yaml, by --project and by --adopt. It makes no
// project and links no billing account, and gives the operator none of the
// roles setup itself is run with: those are its owner's, and it only
// checks them. A role is only ever added to a policy, for the build
// identity or the operator alone: no policy is set whole, nothing is taken
// from one, and nothing that is there and conflicts is changed.
//
// The instance is billed from the moment it is made, so it is made only
// once whoever runs this has typed, at a terminal, that they accept it. A
// database login is made in SQL by a person, with the SQL this prints:
// setup makes none. Told with --confirm-sql-roles that they are made, it
// gives each login a password of its own making and keeps the same in the
// login's secret, once, and shows it to no one. The answer is the rows and
// the exit code:
//
//   0   nothing to change, or everything applied and every row READY
//   1   a flag it does not have, a plan with something to change,
//       something MISSING or in DRIFT, an instance that was not accepted
//       or is still being made
//   2   a read, or what a change left, proved nothing (UNKNOWN)
//   3   only the logins, a person's to make in SQL, are left
//   64  refused, with nothing read
//   70  stopped on a fault of its own, or config.yaml could not be written
const usage = `${runner} project setup -e <env> --for <procedure> --project <project-id> --account <operator> --parent <organizations/<id>|folders/<id>> --billing-account <id> [--plan | --apply --adopt <project-id>] [--confirm-sql-roles <instance>] [--core-project <core-project-id> [--adopt-core <core-project-id>]] [--service-subnet-range <CIDR>]`;
const refuse = (message) => {
  throw new Refusal(message);
};

// The command line as what it says. A flag setup does not have is refused by
// its name, as every command refuses one. A word that is no flag and a flag
// with nothing after it are refused, and not said back: what was typed can
// be an address.
export const flags = (args) => {
  const options = {
    env: { type: "string", short: "e" },
    for: { type: "string", short: "f" },
    project: { type: "string", short: "p" },
    account: { type: "string", short: "a" },
    // Each time it is given, for one given twice to be refused.
    parent: { type: "string", multiple: true },
    "billing-account": { type: "string", multiple: true },
    plan: { type: "boolean" },
    apply: { type: "boolean" },
    adopt: { type: "string" },
    "confirm-sql-roles": { type: "string", multiple: true },
    "core-project": { type: "string", multiple: true },
    "adopt-core": { type: "string", multiple: true },
    "service-subnet-range": { type: "string", multiple: true },
  };
  const unknown = parseArgs({
    args,
    options,
    strict: false,
    tokens: true,
  }).tokens.find(
    ({ kind, name }) => kind == "option" && !Object.hasOwn(options, name),
  );
  if (unknown) throw new UnknownFlag(unknown.rawName);
  try {
    const {
      "billing-account": billingAccount,
      "confirm-sql-roles": confirm,
      "core-project": coreProject,
      "adopt-core": adoptCore,
      "service-subnet-range": serviceSubnetRange,
      ...values
    } = parseArgs({
      args,
      options,
      strict: true,
      allowPositionals: false,
    }).values;
    return {
      ...values,
      ...(billingAccount && { billingAccount }),
      ...(confirm && { confirm }),
      ...(coreProject && { coreProject }),
      ...(adoptCore && { adoptCore }),
      ...(serviceSubnetRange && { serviceSubnetRange }),
    };
  } catch {
    return refuse(`${runner} project setup takes: ${usage}.`);
  }
};

// The project's number, written to config.yaml where it says none: only
// those characters change, so every comment, every other environment and
// the file's mode are as they were. Where the environment has no place
// yet, it is given a line of its own after the last environment that has
// one, and no other line is touched. The whole file is written beside the
// old one and takes its place at once. A number that is already there is
// never written over.
export const writeNumber = ({ file, env, number }) => {
  if (
    !/^[1-9][0-9]*$/.test(`${number}`) ||
    !Number.isSafeInteger(Number(number))
  )
    throw new Error("What was read is not a project number.");
  const text = fs.readFileSync(file, "utf8");
  const document = yaml.parseDocument(text);
  const at = ["vendors", "cloud", "gcp", "computeUrlIds", env];
  const held = document.getIn(at);
  if (held != null) {
    if (`${held}` == `${number}`) return;
    throw new Error("config.yaml holds another number.");
  }
  const unwritable = () =>
    new Error("config.yaml could not be written to as it is laid out.");
  // Where the empty value is, if the environment has a place.
  const [from, to] = document.getIn(at, true)?.range ?? [];
  let next;
  if (from !== undefined)
    next = `${text.slice(0, from)}${from == to ? " " : ""}${number}${text.slice(to)}`;
  else {
    // ponytail: only after an environment written on a line of its own.
    // One written by hand in braces, or none at all, is the owner's to lay
    // out: add the line by hand.
    const map = document.getIn(at.slice(0, -1), true);
    const last = yaml.isMap(map) && !map.flow && map.items.at(-1);
    if (!last || !/^[A-Za-z0-9_-]+$/.test(env)) throw unwritable();
    const start = map.items[0].key.range[0];
    const indent = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
    const end = (last.value ?? last.key).range[1];
    const eol = text.indexOf("\n", end);
    const cut = eol == -1 ? text.length : eol + 1;
    next = `${text.slice(0, cut)}${eol == -1 ? "\n" : ""}${indent}${env}: ${number}\n${text.slice(cut)}`;
  }
  document.setIn(at, Number(number));
  if (!isDeepStrictEqual(yaml.parse(next), document.toJS())) throw unwritable();
  const beside = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(beside, next, { flag: "wx" });
    fs.chmodSync(beside, fs.statSync(file).mode);
    fs.renameSync(beside, file);
  } finally {
    fs.rmSync(beside, { force: true });
  }
};

// What config.yaml keeps in PostgreSQL, by kind of store, and what it
// chooses for the instance: or nothing where it keeps no store there. Each
// store's connection is the one setup makes, to the letter, and every
// choice is made: setup makes none for anyone. What config.yaml says
// instead is not said back.
const kinds = { eventStore: eventStoreKind, viewStore: viewStoreKind };
const kept = ({ config, env, setup, project, region }) => {
  const { sql, stores } = fixed({ project, region });
  let active;
  try {
    active = Object.keys(kinds).filter(
      (store) => kinds[store](config) == "postgres",
    );
    for (const store of active) {
      const connection = postgresConnection({ env, config, store });
      const { database, user, secret, version } = stores[store];
      for (const [key, expected, called] of [
        ["database", database, "database"],
        ["user", user, "login"],
        ["cloudSqlInstance", sql.connection, "instance"],
        ["passwordSecret", `${secret}:${version}`],
      ])
        if (connection[key] !== expected)
          throw new Error(
            `config.yaml vendors.${store}.postgres.connections.${env}.${key} must be ${
              called
                ? `${expected}, the ${called}`
                : `the name ${secret} and the version ${version}, the secret`
            } project setup makes.`,
          );
    }
  } catch (error) {
    return refuse(error.message);
  }
  if (!active.length) return {};
  // What config.yaml chooses for the instance, which may be nothing: an
  // instance that is there is taken as it is, and only one that is to be
  // made needs every choice. That is said once the project is read.
  return { stores: active, choices: setup?.cloudSql };
};

// What is typed at the terminal in answer to a question, or nothing where
// there is no terminal or the input ends.
const typed = (question) =>
  !process.stdin.isTTY
    ? null
    : new Promise((resolve) => {
        const terminal = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
        });
        terminal.on("close", () => resolve(null));
        // Stopped at the question, it is not answered.
        terminal.on("SIGINT", () => terminal.close());
        terminal.question(question, (answer) => {
          resolve(answer);
          terminal.close();
        });
      });
// How long is waited between two reads of an instance that is being made,
// and how many times: an hour in all.
const EVERY = 10_000;
const HOUR = 3_600_000;

// Setup itself, apart from the command line: `run` stands in for gcloud in
// tests, `sleep` for the minute waited before a read is asked for again
// and for the seconds between two reads of an instance being made, `write`
// for the writing of config.yaml, `ask` for the question put at the
// terminal, `log` for what is said while it works, and `random` for the
// source of a password's bytes. `signal` stops it at the next step it
// would take. Everything that can be refused is, before anything is read.
// `parent` and `billingAccount` are what the project is compared with, and
// both are needed to plan as to apply. They are kept for every later look
// at the project, and are never written anywhere or handed to gcloud.
// `confirm` is the instance whose logins whoever runs this says are made.
// `coreProject` is the project of the core a network is built around, and
// `adoptCore` the same again to apply: neither is read from anywhere else,
// and neither is said back or in anything setup prints.
export const setup = async ({
  target,
  env,
  project,
  account,
  parent,
  billingAccount,
  plan,
  apply,
  adopt,
  confirm,
  coreProject,
  adoptCore,
  serviceSubnetRange,
  cwd,
  run,
  sleep,
  write = writeNumber,
  ask = typed,
  log = () => {},
  random,
  signal,
  clock = () => performance.now(),
  timer = (time, signal) => later(time, undefined, { signal }).catch(() => {}),
}) => {
  if (!env || !target || !project || !account)
    refuse(
      "Name the environment, the procedure, the project and the account: -e <env> --for <procedure> --project <project-id> --account <operator>.",
    );
  const {
    coreProject: core,
    adoptCore: adopted,
    ...expected
  } = given({
    parent,
    billingAccount,
    coreProject,
    adoptCore,
  });
  if (expected.parent == null || expected.billingAccount == null)
    refuse(
      "Name what the project is under and the account that pays for it: --parent <organizations/<id>|folders/<id>> --billing-account <id>.",
    );
  if (plan && apply) refuse("--plan and --apply are not given together.");
  if (!apply && adopt !== undefined)
    refuse("--adopt is given with --apply only.");
  if (apply && adopt !== project)
    refuse(
      "--apply changes a project only when --adopt names it too, exactly as --project does.",
    );
  // A core is another project, and is changed only when it is named again.
  if (core != null && core === project)
    refuse(
      "--core-project is the core's project, which is another than --project.",
    );
  if (adopted != null && !(apply && core != null))
    refuse("--adopt-core is given with --apply and --core-project only.");
  if (apply && core != null && adopted !== core)
    refuse(
      "--apply gives a role in a core's project only when --adopt-core names it too, exactly as --core-project does.",
    );
  // The range of the service subnet, where one is to be made: held to its
  // form here, before anything is read, and never said back.
  let range;
  try {
    range = subnetRange(serviceSubnetRange);
  } catch (error) {
    refuse(error.message);
  }
  // Given once, and for the one instance there is. What was given instead
  // is not said back.
  const confirmations = confirm === undefined ? [] : [confirm].flat();
  if (confirmations.length > 1) refuse("--confirm-sql-roles is given once.");
  if (confirmations.length && confirmations[0] !== names.sqlInstance)
    refuse(
      `--confirm-sql-roles names the instance whose logins are made: ${names.sqlInstance}.`,
    );

  // config.yaml, the procedure and the project as they are now: read again
  // after a change, since the number is config.yaml's.
  let change;
  // Whether this run makes the instance: it is then held to everything
  // config.yaml chooses, where one that was there is adopted as it is.
  let making = false;
  // Whether the rings and keys the procedures ask for have been said.
  let listed = false;
  const inspect = async () => {
    const loaded = load({ target, env, project, cwd });
    const registry = names.registry(loaded.region, loaded.project);
    if (loaded.registry != registry)
      refuse(
        `config.yaml vendors.cloud.gcp.registries.${env} must be ${registry}, the registry project setup makes.`,
      );
    // Nor one that names another build identity or bucket than setup
    // makes. What it does name is not said back.
    const gcp = loaded.config.vendors.cloud.gcp;
    const { build, buckets } = fixed(loaded);
    if (loaded.build != build)
      refuse(
        `config.yaml vendors.cloud.gcp.buildServiceAccounts.${env} must be the address of the service account ${identities.build} in ${loaded.project}, the build identity project setup makes.`,
      );
    for (const [which, key] of [
      ["secrets", "secretsBuckets"],
      ["roles", "rolesBuckets"],
    ])
      if (gcp[key]?.[env] !== buckets[which])
        refuse(
          `config.yaml vendors.cloud.gcp.${key}.${env} must be ${buckets[which]}, the ${which} bucket project setup makes.`,
        );
    const sql = kept(loaded);
    if (confirmations.length && !sql.stores)
      refuse(
        "--confirm-sql-roles is given only where config.yaml keeps a store in PostgreSQL.",
      );
    // What the network leans on in its core, only where the core's project
    // was named, and only where it is the one config.yaml's core registry
    // is in. Neither is said back.
    if (core != null) {
      if (!loaded.satellite)
        refuse(
          "--core-project is for a network built around another's core: config.yaml names no core but its own.",
        );
      if (loaded.satellite.core?.project !== core)
        refuse(
          `--core-project must be the project of config.yaml's core.registries.${env}, which must be <region>-docker.pkg.dev/<project>/${names.repository} in another project than this one.`,
        );
    }
    const satellite = core == null ? undefined : loaded.satellite;
    // A ring and a key are permanent, so every one the procedures ask for
    // is said, there already or not, before anything is asked of the
    // project and so before anything is changed.
    if (!listed) {
      const permanent = dnsAndKeys(loaded.shared).manifest(loaded);
      if (permanent.length) log(permanent.join("\n"));
      listed = true;
    }
    const gcloud = reader({
      // The core's project is read only where it was named.
      projects: [loaded.project],
      satellite,
      account,
      ...(run && { run }),
      ...(sleep && { sleep }),
    });
    return {
      loaded,
      satellite,
      sql,
      ...(await slice({
        ...loaded,
        ...expected,
        account,
        ...sql,
        satellite,
        networking: loaded.setup?.serviceNetworking,
        subnetRange: range,
        making,
        confirmed: !!confirmations.length,
        flow: change?.flow(),
        ...gcloud,
      })),
    };
  };

  const found = await inspect();
  const { loaded, sql, satellite } = found;
  const { stores = [], choices } = sql;
  const here = { project: loaded.project, region: loaded.region };
  making = found.planned.includes("sqlInstance");
  // Everything setup may do to this project, for this workspace.
  const networking = loaded.setup?.serviceNetworking;
  const network = networkSlice(networking);
  const changes = changesFor(loaded.shared, satellite, networking);
  change = mutator({
    ...here,
    account,
    number: found.number,
    choices,
    shared: loaded.shared,
    satellite,
    networking,
    subnetRange: range,
    ...(run && { run }),
    ...(random && { random }),
  });
  const how = {
    ...here,
    stores,
    changes,
    attaching: !!satellite,
    shown: change.shown,
    path: `vendors.cloud.gcp.computeUrlIds.${env}`,
    // Every thing that would be made and is billed from then on, as what
    // whoever runs this is shown of it and what they type to accept it.
    networking,
    ranging: found.planned.includes(subnet),
  };
  const billed = [
    ...(making
      ? [
          {
            panel: postgres.panel({ ...fixed(here), choices }),
            accepting: postgres.acceptance(fixed(here)),
          },
        ]
      : []),
    ...network.billed
      .filter(({ id }) => found.planned.includes(id))
      .map(({ panel, acceptance, thing }) => ({
        panel: panel(here),
        accepting: acceptance(here),
        thing,
      })),
  ];
  how.panel = billed.flatMap(({ panel }, index) => [
    ...(index ? [""] : []),
    ...panel,
  ]);
  // A range is given for a subnet that is to be made, and only then.
  if (range != null && !how.ranging)
    return { ...found, code: 1, text: unranged(found, true) };
  if (!apply || !found.actions.length)
    return { ...found, code: code(found), text: planned(found, how) };
  if (how.ranging && range == null)
    return { ...found, code: 1, text: unranged(found, false) };
  // Told to stop, it takes no step it has not begun, and asks nothing.
  // A command that is running is left to finish: what it did is read.
  const halted = () => signal?.aborted;
  const stop = () => ({ ...found, code: 1, text: stopped(found) });
  if (halted()) return stop();

  // An instance is made only once it is accepted, with what was typed
  // exactly, and without that nothing at all is changed.
  for (const { panel, accepting, thing } of billed) {
    log(panel.join("\n"));
    const answer = await ask(
      `Type exactly “${accepting}” to accept this billed resource: `,
    );
    if (answer !== accepting)
      return {
        ...found,
        code: 1,
        text: declined(found, accepting, thing),
      };
  }

  // An instance is asked for and not waited on, so it is waited for here:
  // its one row read again every ten seconds, until it no longer says it
  // is on its way, for an hour at most by the time that has passed,
  // however long each read takes: the last sleep is cut to what is left
  // of the hour, no read is begun once it is up, and a read that is still
  // unanswered as it ends is given up, its command left to its own end.
  // What an answered read shows is answered as it was read, whatever
  // that is.
  const pause =
    sleep ?? ((time) => later(time, undefined, { signal }).catch(() => {}));
  const waited = async (of, does) => {
    const began = clock();
    const left = () => HOUR - (clock() - began);
    let minutes = 0;
    while (!halted() && left() > 0) {
      await pause(Math.min(EVERY, left()));
      if (halted() || left() <= 0) break;
      const over = new AbortController();
      const ended = timer(left(), over.signal);
      const read = instance({
        row: of,
        ...here,
        number: found.number,
        networking,
        choices,
        making,
        ...reader({
          projects: [loaded.project],
          account,
          ...(run && { run }),
          ...(sleep && { sleep }),
        }),
      });
      const row = await Promise.race([read, ended]);
      over.abort();
      if (!row) {
        read.catch(() => {});
        break;
      }
      if (!(row.status == "MISSING" && row.actions)) return { row };
      const passed = Math.floor((clock() - began) / 60_000);
      if (passed > minutes)
        log(`${does.replace(/^wait/, "Waiting")}: ${(minutes = passed)} min`);
    }
    return { failed: "creation still in progress" };
  };

  // In the contract's order, stopping at the first that fails. Nothing that
  // was done is undone: what is left is planned again by the next run.
  // After each command the whole project is read afresh, and what is then
  // found decides what comes next: a row that is not READY and is not
  // setup's to mend stops it, and an action whose row has become READY is
  // not run. A command is done when its row, read again, no longer asks
  // for it: one that failed is then taken as done all the same, since
  // another may have done it or the answer been lost, and one that
  // succeeded is not while its row still asks. What the read shows is what
  // is so, and a row that can no longer say shows nothing. The two
  // commands a password is handed to are the exception: nothing read can
  // show what one that failed did, so the row then says it proves nothing,
  // and the run stops.
  const applied = [];
  let now = found;
  let unwritten = false;
  try {
    for (const id of found.actions) {
      const { kind, row: mends } = changes[id];
      if (
        signal?.aborted ||
        applied.some(({ failed }) => failed) ||
        now.blocking.length
      )
        applied.push({ id, skipped: true });
      else if (!now.planned.includes(id)) applied.push({ id, already: true });
      else if (kind == "wait") {
        // What the wait ended on decides, and is not read again where it
        // is not the instance ready: an instance a poll showed in DRIFT,
        // or proved nothing of, stays so, and nothing after it is run.
        const { row, failed } = await waited(mends, changes[id].does);
        if (row && ["READY", "EXTERNAL"].includes(row.status)) {
          now = await inspect();
          applied.push({ id });
        } else {
          if (row) now = holding(now, row);
          applied.push({
            id,
            failed:
              failed ??
              (row.status == "UNKNOWN"
                ? "nothing was proved of it"
                : `it is ${row.status == "DRIFT" ? "in DRIFT" : row.status}: ${row.detail}`),
          });
        }
      } else if (kind != "write-number") {
        const { failed } = await change.apply(id);
        now = await inspect();
        const row = now.rows.find((row) => row.id == mends);
        const left = !(
          row?.status == "READY" ||
          // What only a running service shows is not held against a step.
          (row?.status == "EXTERNAL" && now.lenient?.waits?.includes(mends)) ||
          (row?.actions && !row.actions.includes(id))
        );
        applied.push({
          id,
          ...(left && {
            failed: failed ?? "not shown by what was read afterwards",
          }),
        });
      } else {
        try {
          write({ file: loaded.file, env, number: now.number });
          applied.push({ id });
        } catch (error) {
          unwritten = true;
          // Its kind and no more: a fault's own words can carry a path.
          applied.push({
            id,
            failed: `config.yaml could not be written${typeof error?.code == "string" ? ` (${error.code})` : ""}`,
          });
        }
        // config.yaml is read again once it has been written to.
        now = await inspect();
      }
    }
  } finally {
    change.forget();
  }
  return {
    ...now,
    applied,
    code: unwritten ? 70 : code(now),
    text: changed(
      applied,
      now,
      how,
      halted() && applied.some(({ skipped }) => skipped),
    ),
  };
};

export default async (args) => {
  // Asked to stop, it takes no further step, and says what it did.
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  process.once("SIGINT", stop);
  try {
    const input = flags(args);
    const { code, text } = await setup({
      target: input.for,
      env: input.env,
      project: input.project,
      account: input.account,
      parent: input.parent,
      billingAccount: input.billingAccount,
      plan: input.plan,
      apply: input.apply,
      adopt: input.adopt,
      confirm: input.confirm,
      coreProject: input.coreProject,
      adoptCore: input.adoptCore,
      serviceSubnetRange: input.serviceSubnetRange,
      log: console.log,
      signal: stopping.signal,
    });
    console.log(text);
    process.exitCode = code;
  } catch (error) {
    if (error instanceof Refusal) {
      console.error(`Refused: ${error.message}`);
      process.exitCode = 64;
      return;
    }
    if (error instanceof UnknownFlag) {
      console.error(roboSay(error.message), chalk.red.bold("error"));
      process.exitCode = 1;
      return;
    }
    // Reads, and changes, may have been made by now. Only the kind of fault
    // is said: nothing read, and nothing a fault's own words might carry.
    console.error(
      `Failed: project setup stopped on a fault of its own (${error?.name ?? "Error"}). Plan again to see what the project holds.`,
    );
    process.exitCode = 70;
  } finally {
    process.removeListener("SIGINT", stop);
  }
};
