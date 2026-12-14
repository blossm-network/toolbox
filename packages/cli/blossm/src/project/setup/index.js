import fs from "node:fs";
import { isDeepStrictEqual, parseArgs } from "node:util";
import yaml from "yaml";

import {
  changes,
  fixed,
  identities,
  names,
} from "@blossm/gcp-project-contract";

import load, { Refusal, given } from "../load.js";
import reader from "../gcloud.js";
import mutator from "./gcloud.js";
import { changed, code, planned, slice } from "./plan.js";

// `blossm project setup -e <env> --for <procedure> --project <project-id>
// --account <operator> --parent <parent> --billing-account <id>
// [--plan | --apply --adopt <project-id>]`: brings a
// project that is already made, under its parent and paid for, to hold the
// baseline APIs and the registry, writes its number to config.yaml, and
// then makes the two fixed identities, the three buckets and the secrets
// key ring and gives the build identity and the operator the roles they
// hold on each.
//
// It plans unless told to apply, and applies only to a project named three
// times over: by config.yaml, by --project and by --adopt. It makes no
// project and links no billing account, and gives the operator none of the
// roles setup itself is run with: those are its owner's, and it only
// checks them. A role is only ever added to a policy, for the build
// identity or the operator alone: no policy is set whole, nothing is taken
// from one, and nothing that is there and conflicts is changed. The answer
// is the rows and the exit code:
//
//   0   nothing to change, or everything applied and every row READY
//   1   a plan with something to change, or something MISSING or in DRIFT
//   2   a read, or what a change left, proved nothing (UNKNOWN)
//   64  refused, with nothing read
//   70  stopped on a fault of its own, or config.yaml could not be written
const usage =
  "blossm project setup -e <env> --for <procedure> --project <project-id> --account <operator> --parent <organizations/<id>|folders/<id>> --billing-account <id> [--plan | --apply --adopt <project-id>]";
const refuse = (message) => {
  throw new Refusal(message);
};

// The command line as what it says. A flag setup does not have, a word that
// is no flag and a flag with nothing after it are refused, and not said
// back: what was typed can be an address.
export const flags = (args) => {
  try {
    const { "billing-account": billingAccount, ...values } = parseArgs({
      args,
      options: {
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
      },
      strict: true,
      allowPositionals: false,
    }).values;
    return { ...values, ...(billingAccount && { billingAccount }) };
  } catch {
    return refuse(`blossm project setup takes: ${usage}.`);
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

// Setup itself, apart from the command line: `run` stands in for gcloud in
// tests, `sleep` for the minute waited before a read is asked for again,
// and `write` for the writing of config.yaml. Everything that can be
// refused is, before anything is read. `parent` and `billingAccount` are
// what the project is compared with, and both are needed to plan as to
// apply. They are kept for every later look at the project, and are never
// written anywhere or handed to gcloud.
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
  cwd,
  run,
  sleep,
  write = writeNumber,
}) => {
  if (!env || !target || !project || !account)
    refuse(
      "Name the environment, the procedure, the project and the account: -e <env> --for <procedure> --project <project-id> --account <operator>.",
    );
  const expected = given({ parent, billingAccount });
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

  // config.yaml, the procedure and the project as they are now: read again
  // after a change, since the number is config.yaml's.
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
    const gcloud = reader({
      projects: [loaded.project],
      account,
      ...(run && { run }),
      ...(sleep && { sleep }),
    });
    return {
      loaded,
      ...(await slice({ ...loaded, ...expected, account, ...gcloud })),
    };
  };

  const found = await inspect();
  const { loaded } = found;
  const change = mutator({
    project: loaded.project,
    region: loaded.region,
    account,
    ...(run && { run }),
  });
  if (!apply || !found.actions.length)
    return {
      ...found,
      code: code(found),
      text: planned(found, {
        shown: change.shown,
        project: loaded.project,
        path: `vendors.cloud.gcp.computeUrlIds.${env}`,
      }),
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
  // is so, and a row that can no longer say shows nothing.
  const applied = [];
  let now = found;
  let unwritten = false;
  for (const id of found.actions) {
    if (applied.some(({ failed }) => failed) || now.blocking.length)
      applied.push({ id, skipped: true });
    else if (!now.planned.includes(id)) applied.push({ id, already: true });
    else if (changes[id].kind == "gcloud") {
      const { failed } = await change.apply(id);
      now = await inspect();
      const row = now.rows.find((row) => row.id == changes[id].row);
      const left = !(
        row?.status == "READY" ||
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
  return {
    ...now,
    applied,
    code: unwritten ? 70 : code(now),
    text: changed(applied, now),
  };
};

export default async (args) => {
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
    });
    console.log(text);
    process.exitCode = code;
  } catch (error) {
    if (error instanceof Refusal) {
      console.error(`Refused: ${error.message}`);
      process.exitCode = 64;
      return;
    }
    // Reads, and changes, may have been made by now. Only the kind of fault
    // is said: nothing read, and nothing a fault's own words might carry.
    console.error(
      `Failed: project setup stopped on a fault of its own (${error?.name ?? "Error"}). Plan again to see what the project holds.`,
    );
    process.exitCode = 70;
  }
};
