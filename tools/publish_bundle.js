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
// integrity is the recorded one; any other is refused. After the uploads
// it waits until an install finds each version, and the integrity it
// finds and a downloaded tarball's SRI must be the recorded one. Run it
// again after an interruption: nothing is uploaded twice.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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

const npmRegistry = "https://registry.npmjs.org";

// The record's archive as an install finds it at `origin`: listed in the
// packument npm and Yarn resolve versions from, with its `dist` and its
// downloaded bytes, or null while either is missing.
const installable = async (origin, { name, version }) => {
  const response = await fetchFresh(`${origin}/${name.replace("/", "%2f")}`, {
    headers: {
      accept:
        "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*",
    },
  });
  if (response.status == 404) return null;
  assert.equal(response.status, 200, `${origin}: the packument of ${name}`);
  const dist = (await response.json()).versions?.[version]?.dist;
  if (!dist) return null;
  const archive = await fetchFresh(dist.tarball);
  if (archive.status == 404) return null;
  assert(archive.ok, `${dist.tarball}: ${archive.status}`);
  return { dist, bytes: Buffer.from(await archive.arrayBuffer()) };
};

// Proves each origin serves the record to an install, waiting while the
// registry processes it: npm has taken minutes to show a version (about
// fifteen on 2026-12-07), so it reads every `every` ms for up to `total`.
const provePublished = async (origins, record, { every, total }) => {
  const until = Date.now() + total;
  for (const origin of origins) {
    let found;
    while (!(found = await installable(origin, record))) {
      assert(
        Date.now() < until,
        `${record.name}@${record.version} is not on the registry yet: rerun \`npm_config_scope=@blossm yarn release:publish\`, which uploads nothing twice`,
      );
      await sleep(every);
    }
    assert.equal(
      found.dist.integrity,
      record.integrity,
      `${record.name}@${record.version}: the integrity at ${origin}`,
    );
    assert.equal(
      sri(found.bytes),
      record.integrity,
      `${record.name}@${record.version}: the archive downloaded from ${origin}`,
    );
  }
};

// Where a release published to `registry` is proven: there, and for npm's
// own registry however it is spelled, at the canonical one too, which the
// release locks and Yarn read. `registry` has no trailing slash.
export const proofOrigins = (registry) =>
  new URL(registry).origin == new URL(npmRegistry).origin
    ? [npmRegistry, canonical]
    : [registry];

// Runs `npm publish`, with npm keeping the terminal: its web 2FA needs
// stdin and stdout to be one. What it says on stderr is shown and kept.
const npmPublish = (args, env) =>
  new Promise((done, fail) => {
    const child = spawn(process.execPath, [npmCli(), "publish", ...args], {
      stdio: ["inherit", "inherit", "pipe"],
      env,
    });
    let said = "";
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
      said += chunk;
    });
    child.once("error", fail);
    child.once("close", (code, signal) => done({ code, signal, said }));
  });

// Uploads every record the registry does not have yet, then proves each.
export const publish = async ({
  dir = bundleDir,
  registry = npmRegistry,
  options = [],
  locks,
  env = process.env,
  wait = { every: 10000, total: 20 * 60000 },
} = {}) => {
  // One spelling for every URL built from it.
  registry = registry.replace(/\/+$/, "");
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
      continue;
    }
    const { code, signal, said } = await npmPublish(
      [file, "--access", "public", "--registry", registry, ...options],
      env,
    );
    // npm answers 409 while it still processes an earlier upload of the
    // version ("Cannot publish over previously staged version"); the
    // proof below waits for that upload and checks its bytes.
    if (code !== 0 && !/\bE409\b/.test(said))
      throw new Error(`npm publish ${record.file} failed (${code ?? signal})`);
  }
  const origins = proofOrigins(registry);
  for (const record of records) {
    await provePublished(origins, record, wait);
    process.stdout.write(`${record.name}@${record.version} is published\n`);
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
