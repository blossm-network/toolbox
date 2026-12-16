import assert from "node:assert/strict";

import { packageManifest } from "../src/package_manifest.js";
import scripts from "../src/package_scripts.js";

describe("A build's package manifest", () => {
  it("puts the procedure's dependencies over the kind's base", () =>
    assert.deepEqual(
      packageManifest({
        baseConfig: {
          dependencies: { "@blossm/command": "*", shared: "1.0.0" },
          devDependencies: { mocha: "*", used: "1.0.0" },
        },
        config: {
          dependencies: { shared: "2.0.0", used: "2.0.0" },
          devDependencies: { chai: "*" },
        },
      }),
      {
        type: "module",
        main: "index.js",
        scripts,
        dependencies: {
          "@blossm/command": "*",
          shared: "2.0.0",
          used: "2.0.0",
        },
        // What the build runs with is not also a development dependency.
        devDependencies: { mocha: "*", chai: "*" },
      },
    ));
});
