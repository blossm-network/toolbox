import roboSay, { runner } from "@blossm/robo-say";
import normalize from "@blossm/normalize-cli";
import fs from "fs-extra";
import path from "path";
import chalk from "chalk";
import { promisify } from "util";
import yaml from "yaml";

import destination from "./destination.js";
import runtimeIdentity from "./runtime_identity.js";

const { green, red } = chalk;

const access = promisify(fs.access);

// The folder of the config.yaml above a procedure, if there is one.
const workspaceRoot = (dir) => {
  for (let at = dir; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, "config.yaml"))) return at;
    if (at == path.dirname(at)) return undefined;
  }
};

export default ({ domain, dir, customActionSuggestions }) =>
  async (args) => {
    console.log(roboSay(`Initializing your ${domain} codebase...`));

    const folderDomainName = domain.replace("-", "_");

    const input = await normalize({
      entrypointType: "path",
      entrypointDefault: folderDomainName,
      args,
    });

    const targetDirectory = path.resolve(process.cwd(), input.path);
    // A procedure runs as an identity of its own in each of its workspace's
    // projects, so it is made inside a workspace: nothing is written outside one.
    const root = workspaceRoot(path.dirname(targetDirectory));
    const projects =
      root &&
      yaml.parse(fs.readFileSync(path.join(root, "config.yaml"), "utf8"))
        ?.vendors?.cloud?.gcp?.projects;
    if (!projects || !Object.keys(projects).length) {
      console.error(
        roboSay(
          `A ${domain} is made inside a workspace, to run as an identity of its own in the workspace's projects. No config.yaml that names a project is above ${input.path}.`,
          red.bold("error"),
        ),
      );
      process.exit(1);
    }
    destination(targetDirectory, input.path);
    const templateDirectory = path.resolve(dir, "template");

    try {
      await access(templateDirectory, fs.constants.R_OK);
    } catch (err) {
      console.error(
        roboSay(
          `Your ${domain} template is unreachable. Reach out to bugs@blossm.network please, it's in everyone's best interest.`,
          red.bold("internal error"),
        ),
      );
      process.exit(1);
    }

    await fs.copy(templateDirectory, targetDirectory);
    fs.appendFileSync(
      path.join(targetDirectory, "blossm.yaml"),
      runtimeIdentity({ at: path.relative(root, targetDirectory), projects }),
    );

    console.log(roboSay(), green.bold("done"));

    console.log(
      roboSay(
        `What you can do now from your new ${folderDomainName} directory:

       • \`${runner} deploy\`
          Attempt to deploy after running unit and integration tests remotely.

       • \`${runner} deploy --dry-run\` 
          Run unit and integration tests remotely, 
          and print the integration test logs from each server.

       • \`${runner} test\` 
          Run unit tests locally.
       ${customActionSuggestions ? `${customActionSuggestions}` : ""}
       `,
      ),
    );

    return true;
  };
