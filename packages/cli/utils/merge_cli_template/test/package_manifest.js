import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import writePackage, { packageManifest } from "../src/package_manifest.js";
import scripts from "../src/package_scripts.js";

const release = {
  schema: 1,
  cliVersion: "0.0.9",
  packageManager: "yarn@1.22.22",
};
const baseConfig = {
  dependencies: { "@blossm/command": "0.0.2", "@blossm/errors": "0.0.1" },
  devDependencies: { mocha: "11.8.0", "@blossm/errors": "0.0.1" },
};

describe("A build's package manifest", () => {
  it("adds the procedure's own exact dependencies to the kind's base, sorted", () => {
    const manifest = packageManifest({
      baseConfig,
      config: {
        dependencies: { zod: "3.0.0", ajv: "8.0.0" },
        devDependencies: { nock: "14.0.0", ajv: "8.0.0" },
      },
      release,
    });
    assert.deepEqual(manifest, {
      private: true,
      type: "module",
      main: "index.js",
      packageManager: "yarn@1.22.22",
      blossm: { generator: "@blossm/cli", version: "0.0.9", lockSchema: 1 },
      scripts,
      dependencies: {
        "@blossm/command": "0.0.2",
        "@blossm/errors": "0.0.1",
        ajv: "8.0.0",
        zod: "3.0.0",
      },
      // What the build runs with is not also a development dependency.
      devDependencies: { mocha: "11.8.0", nock: "14.0.0" },
    });
    assert.deepEqual(Object.keys(manifest.dependencies), [
      "@blossm/command",
      "@blossm/errors",
      "ajv",
      "zod",
    ]);
  });

  for (const spec of [
    "*",
    "^1.0.0",
    "~1.0.0",
    "1.x",
    "latest",
    ">=1.0.0",
    "file:../x",
    "git+https://example.test/x.git",
    "npm:other@1.0.0",
  ])
    it(`refuses ${spec} for a dependency of the procedure's own`, () =>
      assert.throws(
        () =>
          packageManifest({
            baseConfig,
            config: { devDependencies: { extra: spec } },
            release,
          }),
        {
          message: `blossm.yaml devDependencies.extra is ${spec}, not an exact version such as 1.2.3.`,
        },
      ));

  it("refuses a version of a package the generator already names", () =>
    assert.throws(
      () =>
        packageManifest({
          baseConfig,
          config: { dependencies: { mocha: "11.8.0" } },
          release,
        }),
      {
        message:
          "blossm.yaml dependencies.mocha is a package the CLI release already names; leave it out.",
      },
    ));

  it("writes two-space JSON ending in a newline", () => {
    const dir = mkdtempSync(join(tmpdir(), "blossm-manifest-"));
    try {
      writePackage({ config: {}, baseConfig, release, workingDir: dir });
      const text = readFileSync(join(dir, "package.json"), "utf8");
      assert.equal(
        text,
        `${JSON.stringify(packageManifest({ config: {}, baseConfig, release }), null, 2)}\n`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
