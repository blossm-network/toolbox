import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import lockEntries, {
  packageNameFromPath,
  readLock,
} from "../src/package_lock.js";

describe("npm lockfile entries", () => {
  it("reads each package entry, resolving relative file archives", () => {
    const dir = mkdtempSync(join(tmpdir(), "blossm-package-lock-"));
    try {
      const lockfile = join(dir, "package-lock.json");
      writeFileSync(
        lockfile,
        JSON.stringify({
          name: "app",
          lockfileVersion: 3,
          requires: true,
          packages: {
            "": { name: "app", dependencies: { "@blossm/command": "0.0.2" } },
            "node_modules/@blossm/command": {
              version: "0.0.2",
              resolved: "file:archives/command-0.0.2.tgz#abc",
              integrity: "sha512-command",
              dependencies: { "@blossm/rpc": "*", moment: "^2.31.0" },
              optionalDependencies: { fsevents: "~2.3.2" },
            },
            "node_modules/a/node_modules/acorn": {
              version: "8.15.0",
              resolved: "https://registry.npmjs.org/acorn/-/acorn-8.15.0.tgz",
              dev: true,
            },
          },
        }),
      );
      const entries = lockEntries(lockfile);
      assert.equal(entries.length, 2);
      assert.deepEqual(
        entries.map(({ raw: _, ...rest }) => rest),
        [
          {
            path: "node_modules/@blossm/command",
            name: "@blossm/command",
            version: "0.0.2",
            resolved: `file:${join(dir, "archives/command-0.0.2.tgz")}#abc`,
            integrity: "sha512-command",
            dev: false,
            optional: false,
            devOptional: false,
            peer: false,
            inBundle: false,
            link: false,
            dependencies: { "@blossm/rpc": "*", moment: "^2.31.0" },
            optionalDependencies: { fsevents: "~2.3.2" },
          },
          {
            path: "node_modules/a/node_modules/acorn",
            name: "acorn",
            version: "8.15.0",
            resolved: "https://registry.npmjs.org/acorn/-/acorn-8.15.0.tgz",
            integrity: null,
            dev: true,
            optional: false,
            devOptional: false,
            peer: false,
            inBundle: false,
            link: false,
            dependencies: {},
            optionalDependencies: {},
          },
        ],
      );
      assert.equal(packageNameFromPath("node_modules/@blossm/a"), "@blossm/a");
      assert.equal(
        packageNameFromPath("node_modules/x/node_modules/@s/y"),
        "@s/y",
      );
      assert.equal(readLock(lockfile).lockfileVersion, 3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const [what, contents, pattern] of [
    ["invalid JSON", "{not-json", /not valid JSON/],
    [
      "lockfileVersion 2",
      JSON.stringify({ lockfileVersion: 2, packages: {} }),
      /not an npm lockfileVersion 3 file/,
    ],
    [
      "missing packages",
      JSON.stringify({ lockfileVersion: 3 }),
      /not an npm lockfileVersion 3 file/,
    ],
    [
      "invalid package entry",
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "node_modules/a": "bad" },
      }),
      /invalid package entry at node_modules\/a/,
    ],
  ])
    it(`refuses ${what}`, () => {
      const dir = mkdtempSync(join(tmpdir(), "blossm-package-lock-"));
      try {
        const lockfile = join(dir, "package-lock.json");
        writeFileSync(lockfile, contents);
        assert.throws(() => lockEntries(lockfile), pattern);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
});
