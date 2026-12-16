import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
// project's root rather than the folder it is typed in. The commands run
// here are read from the README's own owner excerpts, so the README is what
// this checks.
const cli = fileURLToPath(
  new URL("../../packages/cli/blossm/bin/blossm", import.meta.url),
);
const readme = readFileSync(
  fileURLToPath(new URL("../../README.md", import.meta.url)),
  "utf8",
).split("\n");
const excerpt = (id) => {
  const start = readme.indexOf(`<!-- owner-excerpt:start ${id} -->`);
  const end = readme.indexOf(`<!-- owner-excerpt:end ${id} -->`);
  assert(start >= 0 && end > start, id);
  return readme.slice(start + 2, end - 1);
};
const [initCore] = excerpt("init-core");
const runner = initCore.slice(0, initCore.indexOf(" init "));
const [enter] = excerpt("enter-network");
const network = enter.replace(/^cd /, "");
const commandInit = excerpt("procedure-init").find((line) =>
  line.endsWith(" command init"),
);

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
    const run = (cwd, command) =>
      spawnSync("sh", ["-c", command], {
        cwd,
        input: "",
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: [join(global, "bin"), process.env.PATH].join(delimiter),
          npm_config_prefix: global,
        },
      });

    const missing = run(project, `${runner} init`);
    assert.notEqual(missing.status, 0);
    assert.doesNotMatch(missing.stdout, /global/);
    assert.match(missing.stderr, /Couldn't find a binary named "blossm"/);

    mkdirSync(join(project, "node_modules", ".bin"), { recursive: true });
    symlinkSync(cli, join(project, "node_modules", ".bin", "blossm"));
    const init = run(project, initCore);
    assert.equal(init.status, 0, init.stderr);
    assert(existsSync(join(project, network, "config.yaml")));

    const root = join(project, network);
    const atRoot = run(root, commandInit);
    assert.equal(atRoot.status, 0, atRoot.stderr);
    assert(existsSync(join(root, "command", "blossm.yaml")));

    const folder = join(root, "services", "fish");
    mkdirSync(folder, { recursive: true });
    const nested = run(folder, commandInit);
    assert.equal(nested.status, 0, nested.stderr);
    assert(existsSync(join(folder, "command", "blossm.yaml")));
    assert(!existsSync(join(project, "command")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
