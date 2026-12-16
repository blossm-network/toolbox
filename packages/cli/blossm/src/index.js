import normalize from "@blossm/normalize-cli";
import roboSay from "@blossm/robo-say";
import fs from "fs";
import yaml from "yaml";
import path from "path";
import chalk from "chalk";
import deployFlags from "@blossm/deploy-cli-template/flags.js";

import init from "./init/index.js";
import secret from "./secret/index.js";
import project from "./project/index.js";
import queue from "./queue/index.js";
import command from "./command/index.js";
import projection from "./projection/index.js";
import eventStore from "./event_store/index.js";
import viewStore from "./view_store/index.js";
import commandGateway from "./command_gateway/index.js";
import viewGateway from "./view_gateway/index.js";
import factGateway from "./fact_gateway/index.js";
import roles from "./roles/index.js";
import job from "./job/index.js";
import fact from "./fact/index.js";
import viewComposite from "./view_composite/index.js";

const { red } = chalk;

const domains = [
  "init",
  "secret",
  "project",
  "queue",
  "command",
  "roles",
  "projection",
  "view-store",
  "event-store",
  "command-gateway",
  "view-gateway",
  "fact-gateway",
  "job",
  "fact",
  "view-composite",
];

// `blossm deploy` and `blossm test` run the deploy of the procedure at the
// path they are given. Their flags are the deploy's own, read strictly
// before any path is: a flag they do not have is refused by its name, and
// what was typed after it is never read as a path. What to run is returned,
// to be run once the shortcut is known.
const tryShortcuts = async (input) => {
  const args = [
    ...(input.domain == "test" ? ["deploy", "--unit-test"] : [input.domain]),
    ...input.args,
  ];
  const { path: inputPath } = await normalize({
    entrypointType: "path",
    entrypointDefault: ".",
    args: args.slice(1),
    flags: deployFlags(),
  });
  const configPath = path.resolve(process.cwd(), inputPath, "blossm.yaml");
  const config = yaml.parse(fs.readFileSync(configPath, "utf8"));

  if (!config.procedure) throw "Procedure not set.";

  switch (config.procedure) {
    case "command":
      return () => command(args);
    case "projection":
      return () => projection(args);
    case "event-store":
      return () => eventStore(args);
    case "view-store":
      return () => viewStore(args);
    case "command-gateway":
      return () => commandGateway(args);
    case "view-gateway":
      return () => viewGateway(args);
    case "fact-gateway":
      return () => factGateway(args);
    case "roles":
      return () => roles(args);
    case "job":
      return () => job(args);
    case "fact":
      return () => fact(args);
    case "view-composite":
      return () => viewComposite(args);
  }
};

const forward = async (input) => {
  switch (input.domain) {
    case "init":
      return init(input.args);
    case "secret":
      return secret(input.args);
    case "project":
      return project(input.args);
    case "queue":
      return queue(input.args);
    case "command":
      return command(input.args);
    case "projection":
      return projection(input.args);
    case "event-store":
      return eventStore(input.args);
    case "view-store":
      return viewStore(input.args);
    case "command-gateway":
      return commandGateway(input.args);
    case "roles":
      return roles(input.args);
    case "view-gateway":
      return viewGateway(input.args);
    case "fact-gateway":
      return factGateway(input.args);
    case "job":
      return job(input.args);
    case "fact":
      return fact(input.args);
    case "view-composite":
      return viewComposite(input.args);
    default: {
      let run;
      try {
        run = await tryShortcuts(input);
      } catch (e) {
        console.error(
          roboSay(
            `This domain isn't recognized. Choose from one of these [${domains.join(
              ", ",
            )}], or from one of these shortcuts [deploy, test]`,
          ),
          red.bold("error"),
        );
        throw e;
      }
      return run?.();
    }
  }
};

export const cli = async (rawArgs) => {
  const input = await normalize({
    entrypointType: "domain",
    permissive: true,
    args: rawArgs.slice(2),
  });

  return forward(input);
};
