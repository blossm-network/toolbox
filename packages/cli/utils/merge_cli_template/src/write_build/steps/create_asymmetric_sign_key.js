import { keyShapes } from "@blossm/gcp-project-contract";

import ensureResource from "./ensure_resource.js";

// The purpose and the algorithm are the project contract's, which
// `blossm project` holds a key of this kind to.
export default ({ name, ring, location, project }) =>
  ensureResource({
    describe: [
      "kms",
      "keys",
      "describe",
      name,
      `--keyring=${ring}`,
      `--location=${location}`,
      `--project=${project}`,
    ],
    create: [
      "kms",
      "keys",
      "create",
      name,
      `--keyring=${ring}`,
      `--location=${location}`,
      `--project=${project}`,
      ...keyShapes.sign.create,
      "--quiet",
    ],
  });
