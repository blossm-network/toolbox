import fs from "fs-extra";
import path from "path";
import inquirer from "inquirer";
import normalize from "@blossm/normalize-cli";
import roboSay from "@blossm/robo-say";
import { serviceAccount } from "@blossm/gcp-project-contract";
import { fileURLToPath } from "url";
import { dirname } from "path";

import config from "./config.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const { prompt } = inquirer;

// The starter's procedures, and the name of the identity each alone runs
// as. No procedure shares one, and config.yaml names no default for them.
const procedures = {
  "services/animals/domains/bird/event_store": "blossm-bird",
  "services/animals/domains/bird/commands/chirp": "blossm-bird-chirp",
  "services/animals/domains/bird/command_gateway": "blossm-bird-gateway",
  "views/stores/dashboard/view_store": "blossm-dashboard",
  "views/stores/dashboard/projection": "blossm-dashboard-projection",
  "views/view_gateway": "blossm-view-gateway",
};
// What only a network built around another's core gets: the gateways that
// send its sessions and challenge answers on to that core.
const forwarding = {
  "services/base/domains/session/command_gateway": "blossm-session-gateway",
  "services/base/domains/challenge/command_gateway": "blossm-challenge-gateway",
};

const create = async (input) => {
  const satellite = input.kind == "satellite";
  if (satellite && !(input.coreNetwork && input.coreRegistry))
    throw new Error(
      "A satellite names its core: add --core-network, and --core-registry with the core's Artifact Registry path for this environment.",
    );

  const blossmDir = path.resolve(process.cwd(), input.dir || "");

  //If there's already a directory in the intended location, ask if it should be overwritten.
  if (fs.existsSync(blossmDir) && input.dir) {
    const { flag } = await prompt({
      type: "Boolean",
      name: "flag",
      default: true,
      message: roboSay(
        "There's already a directory here. Do you really want to overwrite it?",
      ),
    });

    if (!flag) {
      console.log(roboSay("Got it. I left everything untouched."));
      process.exit(1);
    }
  }

  if (input.dir) {
    fs.removeSync(blossmDir);
    fs.mkdirSync(blossmDir);
  }

  fs.writeFileSync(path.resolve(blossmDir, "config.yaml"), config(input));
  await fs.copy(
    path.resolve(__dirname, "template_services"),
    path.resolve(blossmDir, "services"),
    { filter: (from) => satellite || path.basename(from) != "base" },
  );
  await fs.copy(
    path.resolve(__dirname, "template_views"),
    path.resolve(blossmDir, "views"),
  );
  for (const [at, name] of Object.entries({
    ...procedures,
    ...(satellite && forwarding),
  }))
    fs.appendFileSync(
      path.resolve(blossmDir, at, "blossm.yaml"),
      `
# The identity this procedure alone runs as. Its first deployment makes it.
runtimeServiceAccounts:
  ${input.env}: ${serviceAccount(name, input.project)}
`,
    );
};

export default async (args) => {
  const input = await normalize({
    entrypointType: "dir",
    entrypointDefault: "blossm",
    args,
    flags: [
      { name: "network", short: "n", type: String, required: true },
      // Asked for when not given: a network is its own core, or is built
      // around another's.
      {
        name: "kind",
        short: "k",
        type: String,
        choices: ["core", "satellite"],
      },
      { name: "project", short: "p", type: String, required: true },
      { name: "region", short: "r", type: String, required: true },
      {
        name: "env",
        short: "e",
        type: String,
        choices: ["production", "sandbox", "staging", "development"],
        default: "development",
      },
      { name: "core-network", short: "c", type: String },
      { name: "core-registry", short: "g", type: String },
    ],
  });

  return create(input);
};
