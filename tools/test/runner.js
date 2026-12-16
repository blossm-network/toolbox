import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

// The README types the CLI as "$(yarn --silent bin blossm)": the path of the
// project's own bin, run in the folder it is typed in. With none installed
// it fails, even where a global `blossm` is on PATH and in npm's global
// prefix and the project has a script named `blossm`. `npx --no-install`
// would run the global one, and `yarn blossm` runs the CLI from the
// project's root rather than the folder it is typed in.
const cli = fileURLToPath(
  new URL("../../packages/cli/blossm/bin/blossm", import.meta.url),
);
const runner = '"$(yarn --silent bin blossm)"';

test("the README's runner uses the project's own CLI in the folder it is typed in", () => {
  const dir = mkdtempSync(join(tmpdir(), "blossm-runner-"));
  try {
    const global = join(dir, "global");
    mkdirSync(join(global, "bin"), { recursive: true });
    writeFileSync(join(global, "bin", "blossm"), "#!/bin/sh\necho global\n");
    chmodSync(join(global, "bin", "blossm"), 0o755);
    const project = join(dir, "project");
    mkdirSync(project);
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({
        name: "runner-check",
        private: true,
        scripts: { blossm: "blossm" },
      }),
    );
    const run = (cwd, args) =>
      spawnSync("sh", ["-c", `${runner} ${args}`], {
        cwd,
        input: "",
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: [join(global, "bin"), process.env.PATH].join(delimiter),
          npm_config_prefix: global,
        },
      });

    const missing = run(project, "init");
    assert.notEqual(missing.status, 0);
    assert.doesNotMatch(missing.stdout, /global/);
    assert.match(missing.stderr, /Couldn't find a binary named "blossm"/);

    mkdirSync(join(project, "node_modules", ".bin"), { recursive: true });
    symlinkSync(cli, join(project, "node_modules", ".bin", "blossm"));
    const init = run(
      project,
      "init my-network --network example.test --kind core --project example-network-development --region us-east1 --environment-prefix development.",
    );
    assert.equal(init.status, 0, init.stderr);
    assert(existsSync(join(project, "my-network", "config.yaml")));

    const folder = join(project, "my-network", "services", "fish");
    mkdirSync(folder, { recursive: true });
    const nested = run(folder, "command init");
    assert.equal(nested.status, 0, nested.stderr);
    assert(existsSync(join(folder, "command", "blossm.yaml")));
    assert(!existsSync(join(project, "command")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
