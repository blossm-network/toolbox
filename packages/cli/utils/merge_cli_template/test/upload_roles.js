import assert from "node:assert/strict";
import { rolesUpload } from "../src/write_build/steps/upload_roles.js";

const gateway = {
  procedure: "command-gateway",
  strict: true,
  hasFile: true,
  bucket: "some-roles-bucket",
  service: "core",
  domain: "group",
  project: "blossm-dev",
};

describe("Role file upload", () => {
  it("puts a gateway's domain role file where the lookup reads it", () => {
    for (const procedure of ["command-gateway", "fact-gateway"])
      assert.deepEqual(rolesUpload({ ...gateway, procedure }), [
        {
          name: "gcr.io/cloud-builders/gcloud",
          args: [
            "storage",
            "cp",
            "roles.yaml",
            "gs://some-roles-bucket/core/domains/group/roles.yaml",
            "--project=blossm-dev",
            "--quiet",
          ],
        },
      ]);
  });
  it("does nothing in a dry run, without a file or a bucket, or for anything but a domain's gateway", () => {
    for (const change of [
      { strict: false },
      { hasFile: false },
      { bucket: undefined },
      { domain: undefined },
      { service: undefined },
      { procedure: "command" },
      { procedure: "view-gateway" },
    ])
      assert.deepEqual(rolesUpload({ ...gateway, ...change }), []);
  });
});
