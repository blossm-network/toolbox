import yaml from "yaml";
import path from "path";
import fs from "fs-extra";

// Every blossm.yaml of the workspace at `dir`. Never follows symlinks or
// installed and generated trees, and leaves a directory with its own
// config.yaml alone: that is another workspace.
export const procedureFiles = (dir, files = [], root = dir) => {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  if (
    dir !== root &&
    entries.some(
      (entry) =>
        entry.name === "config.yaml" &&
        (entry.isFile() || entry.isSymbolicLink()),
    )
  )
    return files;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const filePath = path.join(dir, entry.name);
    if (entry.isFile() && ["blossm.yaml", "blossm.yml"].includes(entry.name))
      files.push(filePath);
    else if (
      entry.isDirectory() &&
      !["node_modules", ".git", ".blossm", ".nx"].includes(entry.name)
    )
      procedureFiles(filePath, files, root);
  }
  return files;
};

// Every procedure configuration of that workspace, with its file.
export default (dir) =>
  procedureFiles(dir).flatMap((file) => {
    let config;
    try {
      config = yaml.parse(fs.readFileSync(file, "utf8"));
    } catch (cause) {
      throw new Error(`Invalid procedure configuration: ${file}`, { cause });
    }
    return config?.procedure ? [{ config, file }] : [];
  });
