import queueSettings from "./queue_settings.js";

export default ({
  name,
  project,
  region,
  maxDispatchPerSecond,
  maxConcurrentDispatches,
}) => ({
  name: "gcr.io/cloud-builders/gcloud",
  entrypoint: "gcloud",
  args: [
    "tasks",
    "queues",
    "update",
    name,
    `--location=${region}`,
    ...queueSettings({ maxDispatchPerSecond, maxConcurrentDispatches }),
    `--project=${project}`,
    "--quiet",
  ],
});
