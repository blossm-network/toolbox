import normalize from "@blossm/normalize-cli";

import check from "./check/index.js";
import setup from "./setup/index.js";

export default async (args) => {
  const input = await normalize({
    entrypointType: "action",
    permissive: true,
    choices: ["check", "setup"],
    args,
  });

  switch (input.action) {
    case "check":
      return check(input.args);
    case "setup":
      return setup(input.args);
  }
};
