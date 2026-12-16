import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

// The README runs the CLI as `yarn blossm`, because Yarn Classic runs only
// the project's own bin: with none installed it fails, even where a global
// `blossm` is on PATH and in npm's global prefix. `npx --no-install` would
// run the global one instead.
const script = (file, says) => {
  writeFileSync(file, `#!/bin/sh\necho ${says}\n`);
  chmodSync(file, 0o755);
};

test("yarn blossm runs only the project's own install", () => {
  const dir = mkdtempSync(join(tmpdir(), "blossm-runner-"));
  try {
    const global = join(dir, "global");
    mkdirSync(join(global, "bin"), { recursive: true });
    script(join(global, "bin", "blossm"), "global");
    const project = join(dir, "project");
    mkdirSync(join(project, "my-network"), { recursive: true });
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ name: "runner-check", private: true }),
    );
    const run = () =>
      spawnSync("yarn", ["--silent", "blossm"], {
        cwd: join(project, "my-network"),
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: [join(global, "bin"), process.env.PATH].join(delimiter),
          npm_config_prefix: global,
          YARN_IGNORE_PATH: "1",
        },
      });

    const missing = run();
    assert.notEqual(missing.status, 0);
    assert.doesNotMatch(missing.stdout, /global/);
    assert.match(missing.stdout + missing.stderr, /Command "blossm" not found/);

    mkdirSync(join(project, "node_modules", ".bin"), { recursive: true });
    script(join(project, "node_modules", ".bin", "blossm"), "local");
    const installed = run();
    assert.equal(installed.status, 0, installed.stderr);
    assert.equal(installed.stdout.trim(), "local");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
