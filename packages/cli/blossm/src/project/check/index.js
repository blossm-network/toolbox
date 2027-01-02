import { RETAINED, retained } from "@blossm/gcp-project-contract";
import normalize from "@blossm/normalize-cli";

import load, { Refusal, given } from "../load.js";
import reader from "../gcloud.js";
import rows from "./rows.js";
import resources from "./resources.js";

// `blossm project check -e <env> --for <procedure> [--parent <parent>]
// [--billing-account <id>]`: says whether the project config.yaml names is
// ready for that procedure's first deployment, and that of every procedure
// it calls. `--only <procedure>`, as often as there are procedures, is of
// those alone, with what they call to be there already, and `--all` of
// every procedure of the workspace but those under an `--ignore <folder>`.
// It only reads, and with `--emit-commands` not even that: the reads of
// what the procedures rely on are printed for a person to run. The answer
// is the table and the exit code:
//
//   0   every row is READY, or is what the deployment itself makes
//   1   something is MISSING or in DRIFT
//   2   nothing is, but a read proved nothing (UNKNOWN)
//   3   only a person's part is left (EXTERNAL)
//   64  the check was refused, and nothing was read
//   70  the check stopped on a fault of its own, and proved nothing
export const exitCode = (found) => {
  const has = (...statuses) =>
    found.some(({ status }) => statuses.includes(status));
  if (has("MISSING", "DRIFT")) return 1;
  if (has("UNKNOWN")) return 2;
  if (has("EXTERNAL")) return 3;
  return 0;
};

const verdict = (found, satellite) => {
  const code = exitCode(found);
  if (code == 1) return "NOT READY";
  if (code == 2) return "NOT PROVEN";
  // A local deployment never exercises the core, so a network that leans
  // on one is never called attached here.
  const ready =
    code == 3 ? "PROJECT READY; EXTERNAL CONFIRMATIONS REMAIN" : "READY";
  if (!satellite) return ready;
  return `${code == 3 ? ready : "PROJECT READY"}, CORE ATTACHMENT UNPROVEN`;
};

// The rows as lines, one each, in columns.
export const lines = (found) => {
  const width = (key) => Math.max(...found.map((row) => row[key].length));
  const [status, what] = [width("status"), width("what")];
  return found.map((row) =>
    `${row.status.padEnd(status)}  ${row.what.padEnd(what)}  ${row.detail}`.trimEnd(),
  );
};

export const report = (found, { satellite, networking } = {}) => {
  const needed = [...new Set(found.flatMap(({ roles }) => roles ?? []))];
  return [
    ...lines(found),
    "",
    verdict(found, satellite),
    // What a switch that is off has left, which a person removes.
    ...(retained(found, networking) ? [RETAINED] : []),
    ...(needed.length
      ? [`To read what was refused: ${needed.join(", ")}`]
      : []),
  ].join("\n");
};

// The check itself, apart from the command line: `run` stands in for
// gcloud in tests. Everything that can be refused is, by `given` and by
// `load`, before there is anything to read with. `parent` and
// `billingAccount` are what the project is compared with, each only if it
// was given: neither is read from anywhere else, written, or handed to
// gcloud.
export const check = async ({
  target,
  all,
  only,
  ignore,
  env,
  project,
  cwd,
  ...reading
}) => {
  // Refused first, as it was before there was anything else to refuse.
  given({ parent: reading.parent, billingAccount: reading.billingAccount });
  return checkLoaded(
    load({ target, all, only, ignore, env, project, cwd }),
    reading,
  );
};

// The same, of what `load` has already worked out.
export const checkLoaded = async (
  loaded,
  { account, parent, billingAccount, run, sleep } = {},
) => {
  const expected = given({ parent, billingAccount });
  // A network that is not the core: what it leans on there.
  const { satellite } = loaded;
  const gcloud = reader({
    // The one other project a read may be of is the core's, and only of
    // its repository.
    projects: [loaded.project],
    satellite,
    account,
    ...(run && { run }),
    ...(sleep && { sleep }),
  });
  const found = await rows({ ...loaded, ...expected, account, ...gcloud });
  return {
    rows: found,
    satellite: !!satellite,
    networking: loaded.setup?.serviceNetworking,
    issued: gcloud.issued,
  };
};

// The reads of what the procedures loaded rely on, each as a line for a
// person to run, as `account` where one is named. Nothing is run here: the
// reader that words them is given a gcloud that refuses.
const word = (arg) =>
  /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`;
export const commands = (loaded, account) => {
  const { exact } = reader({
    projects: [loaded.project],
    satellite: loaded.satellite,
    account,
    run: () => Promise.reject(new Error("Nothing is run here.")),
  });
  return resources(loaded).map(
    ({ read }) => `gcloud ${exact(read).map(word).join(" ")}`,
  );
};

export default async (args) => {
  const input = await normalize({
    entrypointType: "path",
    entrypointDefault: ".",
    args,
    flags: [
      {
        name: "env",
        short: "e",
        type: String,
        choices: ["production", "sandbox", "staging", "development"],
        required: true,
      },
      { name: "for", short: "f", type: String },
      { name: "all", type: Boolean },
      { name: "only", type: [String] },
      { name: "ignore", type: [String] },
      { name: "emit-commands", type: Boolean },
      { name: "project", short: "p", type: String },
      { name: "account", short: "a", type: String },
      // Each time it is given, for one given twice to be refused.
      { name: "parent", type: [String] },
      { name: "billing-account", type: [String] },
    ],
  });
  try {
    const asked = {
      target: input.for,
      all: input.all,
      only: input.only,
      ignore: input.ignore,
      env: input.env,
      project: input.project,
    };
    if (input.emitCommands) {
      console.log(commands(load(asked), input.account).join("\n"));
      return;
    }
    const {
      rows: found,
      satellite,
      networking,
    } = await check({
      ...asked,
      account: input.account,
      parent: input.parent,
      billingAccount: input.billingAccount,
    });
    console.log(report(found, { satellite, networking }));
    process.exitCode = exitCode(found);
  } catch (error) {
    if (error instanceof Refusal) {
      console.error(`Refused: ${error.message}`);
      process.exitCode = 64;
      return;
    }
    // Reads may have been made by now. Only the kind of fault is said:
    // nothing read, and nothing a fault's own words might carry.
    console.error(
      `Failed: the check stopped on a fault of its own (${error?.name ?? "Error"}), and proved nothing.`,
    );
    process.exitCode = 70;
  }
};
