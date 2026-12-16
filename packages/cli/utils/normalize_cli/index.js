import roboSay from "@blossm/robo-say";
import arg from "arg";
import inquirer from "inquirer";
import chalk from "chalk";

import { UnknownFlag } from "./unknown_flag.js";

const { red } = chalk;

const { prompt } = inquirer;

const camelCased = (str) =>
  str.replace(/-([a-z])/g, function (g) {
    return g[1].toUpperCase();
  });

const flagValue = async (flag, args) => {
  const value = args[`--${flag.name}`] ?? flag.default;
  if (value != null) {
    if (flag.choices && !flag.choices.includes(value)) {
      throw new Error(
        `${flag.name} must be one of [${flag.choices.join(", ")}].`,
      );
    }
    return value;
  }

  if (flag.choices) {
    const { flagValue } = await prompt({
      type: "select",
      name: "flagValue",
      message: roboSay(
        `Which of these ${flag.name}'s do you wanna use by default?`,
      ),
      choices: flag.choices,
    });

    return flagValue;
  }

  if (flag.required) {
    console.error(
      roboSay(
        `You didn't give me a ${flag.name} flag. Add it then give it another go.`,
      ),
      red.bold("error"),
    );
    process.exit(1);
  }
};

const parseArgs = async (
  rawArgs,
  { permissive = false, flags = [], entrypointDefault } = {},
) => {
  const flagArgs = flags.reduce((map, flag) => {
    return {
      ...map,
      [`--${flag.name}`]: flag.type,
      [`-${flag.short}`]: `--${flag.name}`,
    };
  }, {});

  try {
    const args = arg(
      {
        "--skip-prompts": Boolean,
        "-s": "--skip-prompts",
        ...flagArgs,
      },
      {
        argv: rawArgs,
        permissive,
      },
    );

    // A router passes the flags it does not know on, but a word that starts
    // with a dash is never what it chooses: it is refused by its name.
    if (args._[0]?.[0] == "-") throw new UnknownFlag(args._[0].split("=")[0]);

    for (const flag of flags) flag.value = await flagValue(flag, args);

    const formattedFlags = flags.reduce((map, flag) => {
      return {
        ...map,
        [camelCased(flag.name)]: flag.value,
      };
    }, {});

    return {
      ...formattedFlags,
      entrypoint: args._[0] || entrypointDefault,
      args: args._.slice(1),
      positionalArgs: args._.slice(1).filter((arg) => arg[0] != "-"),
    };
  } catch (e) {
    console.error(
      roboSay(
        e?.message ||
          `I couldn't read the command. Flags should be set like \`--flag=flagValue\`, \`--flag flagValue\`, or \`-f flagValue\``,
      ),
      red.bold("error"),
    );
    process.exit(1);
  }
};

const validate = async ({ entrypointType, choices, options }) => {
  if (!options.entrypoint) {
    if (options.skipPrompts || !choices) {
      console.error(
        roboSay(
          `You didn't tell me the ${entrypointType} you want. Add it then give it another go.`,
        ),
        red.bold("error"),
      );
      process.exit(1);
    } else {
      const answers = await prompt({
        type: "select",
        name: "entrypoint",
        message: roboSay(
          `Which of these ${entrypointType}'s do you wanna run?`,
        ),
        choices,
      });

      options.entrypoint = answers.entrypoint;
    }
  } else if (choices && !choices.includes(options.entrypoint)) {
    console.error(
      roboSay(
        `This ${entrypointType} isn't recognized. Choose from one of these [${choices.join(
          ", ",
        )}]`,
      ),
      red.bold("error"),
    );
    process.exit(1);
  }

  return options;
};

const format = (options, { entrypointType } = {}) => {
  options[entrypointType] = options.entrypoint;
  delete options.entrypoint;
  return options;
};

// A flag the command does not have is refused, by its name alone: what was
// typed after it can be an address. A router passes the words after its
// entrypoint on to the command it chooses, so it is `permissive`: a flag it
// does not know is that command's to refuse.
export default async ({
  entrypointType,
  entrypointDefault,
  choices,
  args,
  flags,
  permissive,
}) => {
  const options = await validate({
    entrypointType,
    choices,
    options: await parseArgs(args, { flags, entrypointDefault, permissive }),
  });
  return format(options, { entrypointType });
};
