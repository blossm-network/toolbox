import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import realOverStandIn from "../src/real_over_stand_in.js";
import standIn from "../src/stand_in.js";
import { eventStores } from "../src/event_rules.js";

// The merger's own `writeConfig`, with the default dependencies it adds,
// cut from its source: the module itself reads a workspace when loaded.
// Nothing here looks other procedures up.
const source = readFileSync(new URL("../index.js", import.meta.url), "utf8");

export default new Function(
  "standIn",
  "path",
  "fs",
  "resolveTransientInfo",
  "realOverStandIn",
  "eventStores",
  "examplePayloads",
  source.slice(
    source.indexOf("const topicsForDependencies ="),
    source.indexOf("const writePackage ="),
  ) + "; return writeConfig;",
)(
  standIn,
  path,
  { writeFileSync },
  (dependencies) => ({ dependencies, events: [] }),
  realOverStandIn,
  eventStores,
  () => ({}),
);
