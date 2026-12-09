import { pushIdentity } from "@blossm/gcp-project-contract";

export default ({ region, serviceName, project }) => {
  return {
    name: "gcr.io/cloud-builders/gcloud",
    args: [
      "beta",
      "run",
      "services",
      "add-iam-policy-binding",
      `${serviceName}`,
      `--member=serviceAccount:${pushIdentity(project)}`,
      "--platform=managed",
      "--role=roles/run.invoker",
      `--project=${project}`,
      `--region=${region}`,
    ],
  };
};
