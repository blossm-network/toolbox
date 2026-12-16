import writeConfig from "../src/write_config.js";

// The merger's own `writeConfig`, in a workspace of no other procedures: the
// directory it writes into, which holds none.
export default (options) =>
  writeConfig({ workspace: options.workingDir, ...options });
