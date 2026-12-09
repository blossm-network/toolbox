import fs from "fs";
import path from "path";
import yaml from "yaml";

// What `blossm project` works from: the procedure named, the config.yaml of
// the workspace it is in, and the one project that config.yaml names for the
// environment. Nothing is read from anywhere else, and a project that
// config.yaml does not name is refused.
export class Refusal extends Error {}
const refuse = (message) => {
  throw new Refusal(message);
};

const procedureFile = (target) => {
  if (fs.existsSync(target) && fs.statSync(target).isFile()) return target;
  return ["blossm.yaml", "blossm.yml"]
    .map((name) => path.join(target, name))
    .find((file) => fs.existsSync(file));
};

const workspaceConfig = (dir) => {
  for (let at = dir; ; at = path.dirname(at)) {
    const file = path.join(at, "config.yaml");
    if (fs.existsSync(file)) return file;
    if (at == path.dirname(at)) return undefined;
  }
};

export default ({ target, env, project: stated, cwd = process.cwd() }) => {
  if (!target) refuse("Name the procedure to check for with --for <path>.");
  const file = procedureFile(path.resolve(cwd, target));
  if (!file) refuse(`There is no blossm.yaml at ${target}.`);
  const procedure = yaml.parse(fs.readFileSync(file, "utf8"));
  if (!procedure?.procedure)
    refuse(`${target} does not say what kind of procedure it is.`);

  const configFile = workspaceConfig(path.dirname(file));
  if (!configFile) refuse(`No config.yaml is above ${target}.`);
  const config = yaml.parse(fs.readFileSync(configFile, "utf8"));

  const project = config?.vendors?.cloud?.gcp?.projects?.[env];
  if (typeof project != "string" || !project)
    refuse(`config.yaml names no project for ${env}.`);
  if (stated && stated != project)
    refuse(`config.yaml's ${env} project is not ${stated}.`);
  const region = config.vendors.cloud.gcp.defaults?.region;
  if (typeof region != "string" || !region)
    refuse("config.yaml names no region.");

  return { config, procedure, project, region, env };
};
