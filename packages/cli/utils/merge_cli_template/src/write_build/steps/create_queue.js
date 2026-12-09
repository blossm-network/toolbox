import ensureResource from "./ensure_resource.js";
import queueSettings from "./queue_settings.js";

export default ({
  name,
  project,
  region,
  maxDispatchPerSecond,
  maxConcurrentDispatches,
}) =>
  ensureResource({
    describe: [
      "tasks",
      "queues",
      "describe",
      name,
      `--location=${region}`,
      `--project=${project}`,
    ],
    create: [
      "tasks",
      "queues",
      "create",
      name,
      `--location=${region}`,
      `--project=${project}`,
      ...queueSettings({ maxDispatchPerSecond, maxConcurrentDispatches }),
      "--quiet",
    ],
  });
