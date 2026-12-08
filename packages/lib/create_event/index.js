import { createHash } from "node:crypto";

import deps from "./deps.js";

export default ({
  root,
  payload,
  version = 0,
  action,
  domain,
  service,
  network,
  context,
  groupsAdded,
  groupsRemoved,
  idempotency,
  path,
} = {}) => ({
  headers: {
    root: root || deps.uuid(),
    topic: `${action}.${domain}.${service}`,
    // A hash, so that what a caller sent as its idempotency value can't be
    // read back from a stored event. The same inputs give the same header.
    idempotency: createHash("sha256")
      .update(
        `${idempotency || deps.uuid()}-${
          root ? `${root}-` : ""
        }${action}-${domain}-${service}${
          path
            ? `-${(path || []).reduce((result, p) => result + p.hash, "")}`
            : ""
        }${deps.cononicalString(payload)}`,
      )
      .digest("hex"),
    created: deps.dateString(),
    action,
    domain,
    service,
    network,
    version,
  },
  ...(context && { context }),
  ...(groupsAdded && { groupsAdded }),
  ...(groupsRemoved && { groupsRemoved }),
  payload,
});
