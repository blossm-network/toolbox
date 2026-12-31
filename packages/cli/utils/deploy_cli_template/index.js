import normalize from "@blossm/normalize-cli";
import roboSay, { runner } from "@blossm/robo-say";
import mergeCliTemplate, { lock } from "@blossm/merge-cli-template";
import testCliTemplate from "@blossm/test-cli-template";
import fs from "fs-extra";
import deps from "./deps.js";
import ensureRuntimeIdentity from "./ensure_runtime_identity.js";
import flags from "./flags.js";
import rootDir from "@blossm/cli-root-dir";
import path from "path";
import chalk from "chalk";
import os from "os";

const { green, red } = chalk;

const envProject = ({ env, config }) => {
  switch (env) {
    case "production":
      return config.vendors.cloud.gcp.projects.production;
    case "sandbox":
      return config.vendors.cloud.gcp.projects.sandbox;
    case "staging":
      return config.vendors.cloud.gcp.projects.staging;
    case "development":
      return config.vendors.cloud.gcp.projects.development;
    default:
      return "";
  }
};

// `preflight` reads what the project must already hold, and throws before
// anything there is changed: the runtime identity, or a build submitted. A
// dry run submits a build too, and is read for the same.
// `account` is who all of it is done as, where `--account` names one: what
// is read, the runtime identity and the build submitted alike, so that one
// deployment never reads as one account and changes as another. Only with
// none named is each left to whichever account gcloud is set to, and a
// preflight that reads refuses that.
const build = async ({ workingDir, env, preflight, account }) => {
  const blossmConfig = rootDir.config();
  const project = envProject({ config: blossmConfig, env });
  // Every gcloud run here goes through this.
  const execFileSync = account
    ? (command, args, options) =>
        deps.execFileSync(command, [...args, `--account=${account}`], options)
    : deps.execFileSync;

  await preflight?.({ config: blossmConfig, env, account });

  const created = ensureRuntimeIdentity({ workingDir, project, execFileSync });
  if (created) console.log(roboSay(`Created the runtime identity ${created}.`));

  execFileSync(
    "gcloud",
    [
      "beta",
      "builds",
      "submit",
      ".",
      "--config=build.yaml",
      `--project=${project}`,
    ],
    {
      stdio: [process.stdin, process.stdout, process.stderr],
      cwd: workingDir,
    },
  );
};

export default ({ domain, dir, preflight }) =>
  async (args, configFn) => {
    const blossmConfig = rootDir.config();
    const input = await normalize({
      entrypointType: "path",
      entrypointDefault: ".",
      args,
      flags: flags(blossmConfig),
    });

    if (input.check && !input.lock)
      throw new Error(`--check goes with lock: ${runner} lock --check.`);
    if (input.lock) {
      const workingDir = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-"));
      try {
        const locked = await lock({
          scriptDir: dir,
          workingDir,
          path: input.path,
          check: input.check,
        });
        console.log(
          roboSay(
            {
              written:
                "Wrote package-lock.json. Commit it: the procedure's builds install from it.",
              current: "package-lock.json is up to date.",
              release:
                "This procedure's packages resolve to the CLI release's lock unchanged, so its builds install from that lock and it needs no package-lock.json.",
            }[locked],
          ),
        );
      } finally {
        fs.removeSync(workingDir);
      }
      return;
    }

    await Promise.all(
      (input.env == "all"
        ? ["development", "staging", "sandbox", "production"]
        : [input.env]
      ).map(async (e) => {
        const workingDir = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-"));

        console.log(
          roboSay(
            `Deploying ${e} by assembling template into ${workingDir}...`,
          ),
        );

        try {
          // Assembly failures also remove the working directory.
          await mergeCliTemplate({
            scriptDir: dir,
            workingDir,
            env: e,
            path: input.path,
            dry: input.dryRun,
            configFn,
          });

          if (input.unitTest) {
            console.log(roboSay("Running your tests..."));
            await testCliTemplate({ workingDir });
            fs.removeSync(workingDir);

            console.log(roboSay(), green.bold("done"));
          } else {
            console.log(
              roboSay(
                `Deploying your ${domain
                  .split("-")
                  .join(
                    " ",
                  )}... It might take 5 minutes or so, maybe 4 on a good day.`,
              ),
            );

            await build({
              workingDir,
              env: e,
              preflight,
              account: input.account,
            });
            fs.removeSync(workingDir);

            console.log(roboSay(), green.bold("done"));
          }
        } catch (e) {
          fs.removeSync(workingDir);

          console.log(roboSay("Something went wrong"), red.bold("error"));
          throw e;
        }
      }),
    );
  };
