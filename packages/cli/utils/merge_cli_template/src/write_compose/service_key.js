import hash from "@blossm/operation-hash";

// The key a dependency that is run as itself has among a local Compose
// file's services. Two with one key are one service: the later replaces the
// earlier. These are also the procedures a build can run beside another.
const keys = {
  "view-store": (dependency) =>
    hash(
      dependency.name,
      ...(dependency.context ? [dependency.context] : []),
      dependency.procedure,
    ),
  "view-composite": (dependency) =>
    hash(dependency.name, dependency.context, dependency.procedure),
  "event-store": (dependency) => `${dependency.domain}-${dependency.service}`,
  command: (dependency) =>
    `${dependency.name}-${dependency.domain}-${dependency.service}`,
  fact: (dependency, config) =>
    `${dependency.name}${dependency.domain ? `-${dependency.domain}` : ""}${
      config.service ? `-${dependency.service}` : ""
    }`,
};

export const procedures = Object.keys(keys);

export default (dependency, config) =>
  keys[dependency.procedure](dependency, config);
