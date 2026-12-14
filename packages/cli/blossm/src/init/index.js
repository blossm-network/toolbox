import fs from "fs-extra";
import path from "path";
import inquirer from "inquirer";
import normalize from "@blossm/normalize-cli";
import roboSay from "@blossm/robo-say";
import runtimeIdentity from "@blossm/init-cli-template/runtime_identity.js";
import { fileURLToPath } from "url";
import { dirname } from "path";

import config from "./config.js";
import validate from "./input.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const { prompt } = inquirer;

// The starter's procedures. A core's own services are not in the starter,
// so it holds no projection: a core's projection pushes each update through
// them, and could not be deployed from here. A network built around
// another's core reaches them through that core's gateways, and gets the
// projection and the two gateways that send sessions and challenge answers
// on to the core.
const procedures = [
  "services/animals/domains/bird/event_store",
  "services/animals/domains/bird/commands/chirp",
  "services/animals/domains/bird/command_gateway",
  "views/stores/dashboard/view_store",
  "views/view_gateway",
];
// The folders only a satellite gets, and the procedures in them.
const satelliteOnly = ["views/stores/dashboard/projection", "services/base"];
const forwarding = [
  "views/stores/dashboard/projection",
  "services/base/domains/session/command_gateway",
  "services/base/domains/challenge/command_gateway",
];

const create = async (input) => {
  const satellite = input.kind == "satellite";
  const written = [...procedures, ...(satellite ? forwarding : [])];
  // Before the target is looked at, let alone replaced.
  validate(input, written);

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
  for (const part of ["services", "views"])
    await fs.copy(
      path.resolve(__dirname, `template_${part}`),
      path.resolve(blossmDir, part),
      {
        filter: (from) =>
          satellite ||
          !satelliteOnly.some(
            (folder) =>
              from ==
              path.resolve(
                __dirname,
                folder.replace(/^(services|views)/, "template_$1"),
              ),
          ),
      },
    );
  for (const at of written)
    fs.appendFileSync(
      path.resolve(blossmDir, at, "blossm.yaml"),
      runtimeIdentity({ at, projects: { [input.env]: input.project } }),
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
      // What comes before the network in this environment's hostnames, as
      // "development." or "" for none. Never guessed: it is in every address
      // the network is reached at.
      {
        name: "environment-prefix",
        short: "x",
        type: String,
        required: true,
      },
      { name: "core-network", short: "c", type: String },
      { name: "core-registry", short: "g", type: String },
    ],
  });

  return create(input);
};
