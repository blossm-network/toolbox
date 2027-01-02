import path from "node:path";
import { fileURLToPath } from "node:url";
import normalize from "@blossm/normalize-cli";
import rootDir from "@blossm/cli-root-dir";
import { verifyWorkspace } from "@blossm/merge-cli-template/src/verify/index.js";

// `blossm verify`: holds every procedure of the workspace to what this CLI
// would build and deploy, without building anything. Every finding is
// given, with the file it is in. The exit code is 1 when any is an error.
export default async (args) => {
  const {
    env,
    only = [],
    ignore = [],
    json,
  } = await normalize({
    entrypointType: "workspace",
    entrypointDefault: ".",
    args,
    flags: [
      { name: "env", type: String, short: "e" },
      { name: "only", type: [String] },
      { name: "ignore", type: [String] },
      { name: "json", type: Boolean },
    ],
  });

  const root = rootDir.path();
  if (!root) throw new Error("There is no config.yaml here or above.");
  const result = await verifyWorkspace({
    root,
    env,
    only,
    ignore,
    cliSrc: path.dirname(path.dirname(fileURLToPath(import.meta.url))),
  });

  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    for (const { file, key, message, severity } of result.diagnostics)
      process.stdout.write(
        `${severity} ${file}${key ? ` ${key}` : ""}\n  ${message}\n`,
      );
    process.stdout.write(
      `${result.procedures} procedures verified for ${result.env} in ${result.ms}ms: ${result.errors} errors, ${result.warnings} warnings.\n`,
    );
  }
  if (result.errors) process.exitCode = 1;
  return result;
};
