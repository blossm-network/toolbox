import commandProcedure from "@blossm/command";
import main from "./main.js";
import validate from "./validate.js";
import fill from "./fill.js";
import normalize from "./normalize.js";
import functions from "./functions.js";
import config from "./config.json" with { type: "json" };

export default commandProcedure({
  mainFn: main,
  ...(config.contexts && { contexts: config.contexts }),
  ...(config.root && { requiresRoot: config.root }),
  ...(config.streaming && { streaming: config.streaming }),
  ...(validate && { validateFn: validate }),
  ...(normalize && { normalizeFn: normalize }),
  ...(fill && { fillFn: fill }),
  // The events this command runs on, as the build read them from `events`.
  ...(config.rules && { rules: config.rules }),
  ...(config.testing?.store === false && { store: false }),
  ...functions,
});
