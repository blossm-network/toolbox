import path from "node:path";
import { fileURLToPath } from "node:url";
import rootDir from "@blossm/cli-root-dir";
import { orderProcedures } from "@blossm/merge-cli-template/src/deploy_order.js";
import { verifyWorkspace } from "@blossm/merge-cli-template/src/verify/index.js";
import normalize from "@blossm/normalize-cli";

import load, { Refusal } from "./load.js";
import { checkLoaded, commands, exitCode, report } from "./check/index.js";
import resources from "./check/resources.js";

// Apart from `./preflight.js`, which every procedure's deploy reads the
// network with: this reads the procedures, and they import that.
// `blossm deploy --preflight [-e <env>] [--all | --only <procedure>... |
// <path>] [--ignore <folder>...] [--emit-commands] [--account <operator>]`:
// says what deploying would need, and deploys nothing. The procedures are
// the one at the path, those named with `--only`, or with `--all` every one
// of the workspace but those under an `--ignore`. What they call and is not
// among them is to be deployed already.
//
// First, with nothing asked of Google Cloud: the workspace is verified as
// `blossm verify` does it, the procedures are put in the order they deploy
// in, and what their deployments rely on in the project is listed. With
// `--emit-commands` the read that shows each is printed for a person to
// run, and that is all.
//
// Then, only where `--account` names who to read as and `--emit-commands`
// is not given: the project is read as `blossm project check` reads it, and
// the answer is its table and its exit code. Nothing is changed and no
// build is submitted.
//
// The answer is the lines to print and the exit code: 1 where the
// workspace does not verify, 64 where it is refused. `run` stands in for
// gcloud in tests.
export const deployPreflight = async ({
  path: target,
  all,
  only = [],
  ignore = [],
  env,
  account,
  emitCommands,
  cwd,
  run,
  sleep,
}) => {
  const lines = [];
  let loaded, order;
  try {
    // A path is a procedure to deploy and no other, as `--only` is.
    loaded = load({
      all,
      only: [...only, ...(target ? [target] : [])],
      ignore,
      env,
      cwd,
    });
    const deployed = loaded.procedures.filter(({ upstream }) => !upstream);
    const verified = await verifyWorkspace({
      root: loaded.root,
      env,
      only: all ? [] : deployed.map(({ at }) => at),
      ignore,
      cliSrc: path.dirname(path.dirname(fileURLToPath(import.meta.url))),
    });
    for (const { file, key, message, severity } of verified.diagnostics)
      lines.push(`${severity} ${file}${key ? ` ${key}` : ""}`, `  ${message}`);
    lines.push(
      `${verified.procedures} procedures verified for ${env}: ${verified.errors} errors, ${verified.warnings} warnings.`,
    );
    if (verified.errors)
      return { lines: [...lines, "", "NOT VERIFIED"], code: 1, issued: [] };
    try {
      order = orderProcedures(
        deployed.map(({ at, procedure }) => ({ dir: at, config: procedure })),
        { coreIsOwn: !loaded.satellite },
      );
    } catch (error) {
      throw new Refusal(error.message);
    }
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return {
      lines: [...lines, `Refused: ${error.message}`],
      code: 64,
      issued: [],
    };
  }
  const upstream = loaded.procedures.filter(({ upstream }) => upstream);
  const needed = resources(loaded);
  const kinds = Math.max(...needed.map(({ kind }) => kind.length));
  lines.push(
    "",
    `Deploy order, of ${order.length}:`,
    ...order.map(
      ({ dir, config }, index) =>
        `  ${`${index + 1}`.padStart(`${order.length}`.length)}  ${config.procedure.padEnd(15)}  ${dir}`,
    ),
    ...(upstream.length
      ? [
          "",
          "Called, and to be deployed already:",
          ...upstream.map(({ at }) => `  ${at}`),
        ]
      : []),
    "",
    `Relied on in ${loaded.project}:`,
    ...needed.map(({ kind, what }) => `  ${kind.padEnd(kinds)}  ${what}`),
    "",
  );
  const found = { order, upstream, resources: needed, issued: [] };
  if (emitCommands)
    return {
      ...found,
      lines: [
        ...lines,
        "The read that shows each, to run as the operator:",
        ...commands(loaded, account),
      ],
      code: 0,
    };
  if (typeof account != "string" || !account)
    return {
      ...found,
      lines: [
        ...lines,
        `Nothing was read of ${loaded.project}. Give --account <operator> to have it read, or --emit-commands for the reads to run yourself.`,
      ],
      code: 0,
    };
  const read = await checkLoaded(loaded, { account, run, sleep });
  return {
    ...found,
    ...read,
    lines: [...lines, report(read.rows, read)],
    code: exitCode(read.rows),
  };
};

export default async (args) => {
  const input = await normalize({
    entrypointType: "path",
    entrypointDefault: ".",
    args,
    flags: [
      { name: "preflight", type: Boolean },
      {
        name: "env",
        short: "e",
        type: String,
        choices: ["production", "sandbox", "staging", "development"],
        default: rootDir.config()?.defaultEnv || "development",
      },
      { name: "all", type: Boolean },
      { name: "only", type: [String] },
      { name: "ignore", type: [String] },
      { name: "emit-commands", type: Boolean },
      { name: "account", short: "a", type: String },
    ],
  });
  try {
    const { lines, code } = await deployPreflight({
      ...input,
      // The procedure here only where no other is named.
      path:
        input.path == "." && (input.all || input.only?.length)
          ? undefined
          : input.path,
    });
    console.log(lines.join("\n"));
    process.exitCode = code;
  } catch (error) {
    // As `blossm project check` says it: only the kind of fault.
    console.error(
      `Failed: the preflight stopped on a fault of its own (${error?.name ?? "Error"}), and proved nothing.`,
    );
    process.exitCode = 70;
  }
};
