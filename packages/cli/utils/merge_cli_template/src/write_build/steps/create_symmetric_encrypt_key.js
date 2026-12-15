import { keyShapes } from "@blossm/gcp-project-contract";

import ensureResource from "./ensure_resource.js";

// The purpose is the project contract's, which `blossm project` holds a
// key of this kind to.
export default ({ name, ring, project, next, rotation }) =>
  ensureResource({
    describe: [
      "kms",
      "keys",
      "describe",
      name,
      `--keyring=${ring}`,
      "--location=global",
      `--project=${project}`,
    ],
    create: [
      "kms",
      "keys",
      "create",
      name,
      `--keyring=${ring}`,
      "--location=global",
      `--project=${project}`,
      ...keyShapes.encrypt.create,
      `--rotation-period=${rotation}`,
      `--next-rotation-time=${next}`,
      "--quiet",
    ],
  });
