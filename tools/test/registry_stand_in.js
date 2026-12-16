import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveManifest, sri, start } from "../registry_stand_in.js";
import { npmCli } from "../npm.js";

// A package packed at `version`, as its archive's path.
const pack = (top, version) => {
  const dir = join(top, `pkg-${version}`);
  mkdirSync(dir);
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@blossm/stand-in-test", version }),
  );
  writeFileSync(join(dir, "index.js"), "export default 1;\n");
  const [packed] = JSON.parse(
    execFileSync(
      process.execPath,
      [npmCli(), "pack", dir, "--json", "--pack-destination", top],
      { encoding: "utf8" },
    ),
  );
  return join(top, packed.filename);
};

test("serves a bundle's archives by their bytes, and publishes each version once", async () => {
  const top = mkdtempSync(join(tmpdir(), "stand-in-"));
  const registry = await start({
    records: [{ file: pack(top, "1.0.0") }],
    upstream: null,
  });
  try {
    const bundled = readFileSync(join(top, "blossm-stand-in-test-1.0.0.tgz"));
    assert.equal(archiveManifest(bundled).version, "1.0.0");
    const entry = await (
      await fetch(`${registry.url}/@blossm/stand-in-test/1.0.0`)
    ).json();
    assert.equal(entry.dist.integrity, sri(bundled));
    const served = Buffer.from(
      await (await fetch(entry.dist.tarball)).arrayBuffer(),
    );
    assert(served.equals(bundled));
    const missing = await fetch(`${registry.url}/@blossm/stand-in-test/2.0.0`);
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /version not found/);

    // npm publish <archive.tgz>, as a release uploads.
    const userconfig = join(top, ".npmrc");
    writeFileSync(
      userconfig,
      `//${new URL(registry.url).host}/:_authToken=stand-in\n`,
    );
    const publish = (file) =>
      execFileSync(
        process.execPath,
        [
          npmCli(),
          "publish",
          file,
          "--access",
          "public",
          "--registry",
          registry.url,
        ],
        {
          stdio: "pipe",
          env: { ...process.env, npm_config_userconfig: userconfig },
        },
      );
    const second = pack(top, "2.0.0");
    publish(second);
    const published = await (
      await fetch(`${registry.url}/@blossm/stand-in-test/2.0.0`)
    ).json();
    assert.equal(published.dist.integrity, sri(readFileSync(second)));
    assert.throws(() => publish(second));
    const whole = await (
      await fetch(`${registry.url}/@blossm%2fstand-in-test`)
    ).json();
    assert.deepEqual(Object.keys(whole.versions).sort(), ["1.0.0", "2.0.0"]);
  } finally {
    await registry.close();
    rmSync(top, { recursive: true, force: true });
  }
});
