// Lets one member read the objects of one bucket. Additive, so a redeploy
// repeats it without effect. A bucket's access is one document that every
// grant rewrites, so builds running side by side can collide: tried again a
// few times, a moment apart. Values stay argv data, never shell source, and
// double dollars survive Cloud Build substitution before Bash receives them.
export default ({ bucket, member, project }) => ({
  name: "gcr.io/cloud-builders/gcloud",
  entrypoint: "bash",
  args: [
    "-c",
    `for attempt in 1 2 3 4 5; do
      gcloud "$$@" && exit 0
      sleep $$((RANDOM % 5 + 1))
    done
    exit 1`,
    "--",
    "storage",
    "buckets",
    "add-iam-policy-binding",
    `gs://${bucket}`,
    `--member=serviceAccount:${member}`,
    "--role=roles/storage.objectViewer",
    `--project=${project}`,
    "--quiet",
  ],
});
