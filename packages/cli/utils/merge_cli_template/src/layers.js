import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const template = fileURLToPath(new URL("../template", import.meta.url));

// The directories a build is assembled from, in copy order, each copied over
// the ones before it: the shared template, the procedure's default
// entrypoint, the selected store's replacements for parts of it, then the
// procedure's own source. A selected store's files live beside the default at
// `<procedure>/<store>/deploy/src`. The store is asked for only once the
// first two are copied.
export default function* ({ scriptDir, store, source }) {
  yield ["template", template];
  yield ["script", path.resolve(scriptDir, "src")];
  const kind = store();
  const overlay = kind && path.resolve(scriptDir, "..", kind, "deploy/src");
  if (overlay && fs.existsSync(overlay)) yield ["overlay", overlay];
  yield ["source", source];
}
