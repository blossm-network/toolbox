import ensureResource from "./ensure_resource.js";

// An event store's topic for one action, or a topic with a name of its own.
export default ({
  action,
  domain,
  service,
  name = `${action}.${domain}.${service}`,
  project,
}) =>
  ensureResource({
    describe: ["pubsub", "topics", "describe", name, `--project=${project}`],
    create: [
      "pubsub",
      "topics",
      "create",
      name,
      `--project=${project}`,
      "--quiet",
    ],
  });
