import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const npmModule = new URL("../npm.js", import.meta.url).href;

test("npm is found on PATH, not beside the Node that runs it", () => {
  // A Node whose installation holds no npm: a copy of this one alone.
  const top = mkdtempSync(join(tmpdir(), "npm-"));
  try {
    const node = join(top, "bin", "node");
    execFileSync("mkdir", [dirname(node)]);
    copyFileSync(process.execPath, node, constants.COPYFILE_FICLONE);
    const run = (script) =>
      execFileSync(node, ["--input-type=module", "-e", script], {
        encoding: "utf8",
      }).trim();
    const cli = run(
      `import { npmCli } from ${JSON.stringify(npmModule)}; console.log(npmCli());`,
    );
    assert(!cli.startsWith(top), cli);
    assert.match(
      execFileSync(node, [cli, "--version"], { encoding: "utf8" }),
      /^\d+\.\d+\.\d+/,
    );
    assert.throws(() =>
      execFileSync(node, [join(top, "lib/node_modules/npm/bin/npm-cli.js")], {
        stdio: "ignore",
      }),
    );
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("no npm on PATH is refused", async () => {
  const { npmCli } = await import(npmModule);
  assert.throws(() => npmCli(tmpdir()), /npm is not on PATH/);
});
