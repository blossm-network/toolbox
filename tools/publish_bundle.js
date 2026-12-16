// Publishes a release bundle: exactly the archives the version hook packed,
// locked and gated, each uploaded with `npm publish <archive.tgz>` so that
// nothing is packed again.
//
//   node tools/publish_bundle.js [--bundle <dir>] [--registry <url>] [-- <npm publish options>]
//
// Before each upload it proves the archive's own manifest names the
// recorded package and version, its SRI is the recorded one, and every
// entry of the committed release locks for that version has that SRI. A
// version the registry already has is skipped only if the registry's
// integrity is the recorded one; any other is refused. After each upload
// the registry's integrity and a downloaded tarball's SRI must be the
// recorded one. Run it again after an interruption: what is published and
// proven is skipped.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import lockEntries from "../packages/cli/utils/merge_cli_template/src/yarn_lock.js";
import { registry as canonical } from "../packages/cli/utils/merge_cli_template/src/build_release.js";
import { bundleDir, releaseDir } from "./generated_build_release.js";
import { archiveManifest, sri } from "./registry_stand_in.js";
import { fetchFresh, versionDist as lookup } from "./registry.js";
import { npmCli } from "./npm.js";

// Every entry of the committed release locks for a version.
const locked = (name, version, locks = join(releaseDir, "locks")) =>
  readdirSync(locks)
    .flatMap((file) => lockEntries(join(locks, file)))
    .filter((entry) => entry.name == name && entry.version == version);

// Proves an archive is the record, before it is uploaded.
export const proveArchive = (record, file, locks) => {
  const bytes = readFileSync(file);
  const manifest = archiveManifest(bytes);
  assert.deepEqual(
    [manifest.name, manifest.version],
    [record.name, record.version],
    `${file}: its manifest`,
  );
  assert.equal(sri(bytes), record.integrity, `${file}: its integrity`);
  const path = `/${record.name}/-/${record.name.split("/").at(-1)}-${record.version}.tgz`;
  for (const entry of locked(record.name, record.version, locks)) {
    assert.equal(
      entry.integrity,
      record.integrity,
      `${record.name}@${record.version} is locked with ${entry.integrity}`,
    );
    assert(
      entry.resolved.startsWith(`${canonical}${path}`),
      `${record.name}@${record.version} is locked to ${entry.resolved}`,
    );
  }
};

// Proves the registry serves the record, waiting while it processes it.
const provePublished = async (registry, record, tries = 10) => {
  for (let tried = 1; ; tried++) {
    const dist = await lookup(registry, record.name, record.version);
    if (dist) {
      assert.equal(
        dist.integrity,
        record.integrity,
        `${record.name}@${record.version}: the registry's integrity`,
      );
      const response = await fetchFresh(dist.tarball);
      assert(response.ok, `${dist.tarball}: ${response.status}`);
      assert.equal(
        sri(Buffer.from(await response.arrayBuffer())),
        record.integrity,
        `${record.name}@${record.version}: the downloaded archive`,
      );
      return;
    }
    assert(
      tried < tries,
      `${record.name}@${record.version} is not on the registry yet: rerun \`npm_config_scope=@blossm yarn release:publish\`, which uploads nothing twice`,
    );
    await sleep(6000);
  }
};

export const publish = async ({
  dir = bundleDir,
  registry = "https://registry.npmjs.org",
  options = [],
  locks,
  env = process.env,
} = {}) => {
  const { records } = JSON.parse(
    readFileSync(join(dir, "bundle.json"), "utf8"),
  );
  for (const record of records) {
    const file = join(dir, record.file);
    proveArchive(record, file, locks);
    const live = await lookup(registry, record.name, record.version);
    if (live) {
      assert.equal(
        live.integrity,
        record.integrity,
        `${record.name}@${record.version} is published with other bytes`,
      );
      await provePublished(registry, record);
      process.stdout.write(`${record.name}@${record.version} is published\n`);
      continue;
    }
    execFileSync(
      process.execPath,
      [
        npmCli(),
        "publish",
        file,
        "--access",
        "public",
        "--registry",
        registry,
        ...options,
      ],
      { stdio: "inherit", env },
    );
    await provePublished(registry, record);
    process.stdout.write(`${record.name}@${record.version} published\n`);
  }
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) == fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  const end = args.includes("--") ? args.indexOf("--") : args.length;
  const option = (name) => {
    const at = args.slice(0, end).indexOf(`--${name}`);
    return at == -1 ? undefined : args[at + 1];
  };
  await publish({
    dir: option("bundle") ? resolve(option("bundle")) : undefined,
    registry: option("registry"),
    options: args.slice(end + 1),
  });
}
