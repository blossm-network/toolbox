import normalize from "@blossm/normalize-cli";

import check from "./check/index.js";

export default async (args) => {
  const input = await normalize({
    entrypointType: "action",
    choices: ["check"],
    args,
  });

  switch (input.action) {
    case "check":
      return check(input.args);
  }
};
