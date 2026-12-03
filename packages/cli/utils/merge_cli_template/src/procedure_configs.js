import yaml from "yaml";
import path from "path";
import fs from "fs-extra";

// Every procedure configuration of the workspace at `dir`, with its file.
// Never follows symlinks or installed and generated trees, and leaves a
// directory with its own config.yaml alone: that is another workspace.
const procedureConfigs = (dir, configs = [], root = dir) => {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  if (
    dir !== root &&
    entries.some(
      (entry) =>
        entry.name === "config.yaml" &&
        (entry.isFile() || entry.isSymbolicLink()),
    )
  )
    return configs;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const filePath = path.join(dir, entry.name);
    if (entry.isFile() && ["blossm.yaml", "blossm.yml"].includes(entry.name)) {
      let config;
      try {
        config = yaml.parse(fs.readFileSync(filePath, "utf8"));
      } catch (cause) {
        throw new Error(`Invalid procedure configuration: ${filePath}`, {
          cause,
        });
      }
      if (config?.procedure) configs.push({ config, file: filePath });
    } else if (
      entry.isDirectory() &&
      !["node_modules", ".git", ".blossm", ".nx"].includes(entry.name)
    ) {
      procedureConfigs(filePath, configs, root);
    }
  }
  return configs;
};

export default procedureConfigs;
