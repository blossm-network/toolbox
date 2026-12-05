// Puts a domain's role file in the roles bucket, at the path the gateways'
// permission lookup reads and `blossm roles upload` writes. It runs as the
// build's identity, so no person needs access to the bucket, and a domain's
// roles ship with the gateway whose routes rely on them.
//
// A gateway's deployment uploads the role file found beside its folder.
export const rolesUpload = ({
  procedure,
  strict,
  hasFile,
  bucket,
  service,
  domain,
  project,
}) =>
  strict &&
  hasFile &&
  bucket &&
  service &&
  domain &&
  ["command-gateway", "fact-gateway"].includes(procedure)
    ? [
        {
          name: "gcr.io/cloud-builders/gcloud",
          args: [
            "storage",
            "cp",
            "roles.yaml",
            `gs://${bucket}/${service}/domains/${domain}/roles.yaml`,
            `--project=${project}`,
            "--quiet",
          ],
        },
      ]
    : [];
