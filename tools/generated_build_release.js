// The CLI's generated-build release: every kind and store's base manifest
// with exact versions, its @blossm packages at their workspace versions; the
// npm lock a build of each starts from; the HTTP stand-in's lock; and
// release.json naming them. Without arguments it checks the committed release
// offline. With --write it synchronizes the base manifests, resolves every
// lock against the registry with npm and writes them. With --release, run
// by the root `version` script once Lerna has written a release's versions,
// it first packs every package Lerna versioned into the release bundle,
// then resolves the locks through the bundle, as the registry will serve it
// once published.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import layers from "../packages/cli/utils/merge_cli_template/src/layers.js";
import {
  exactVersion,
  packageManifest,
} from "../packages/cli/utils/merge_cli_template/src/package_manifest.js";
import {
  backends,
  storeKey,
} from "../packages/cli/utils/merge_cli_template/src/deployment_config.js";
import lockEntries from "../packages/cli/utils/merge_cli_template/src/package_lock.js";
import { archiveManifest, sri, start } from "./registry_stand_in.js";
import { versionDist } from "./registry.js";
import { npmCli } from "./npm.js";
import {
  registry,
  resolveLock,
  unlocked,
} from "../packages/cli/utils/merge_cli_template/src/build_release.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = join(root, "packages/cli/blossm");
const src = join(cli, "src");
export const releaseDir = join(src, "build_release");
const httpManifest = join(
  root,
  "packages/cli/utils/merge_cli_template/template/http_dependency/package.json",
);
const packageManager = "npm@11.21.3";
// Where a release's archives are kept from `version` until they are
// published: never committed.
export const bundleDir = join(root, ".release-bundle");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (file, value) =>
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const sorted = (object = {}) =>
  Object.fromEntries(
    Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)),
  );

// Each workspace package's version, by name.
const workspace = () =>
  new Map(
    execFileSync("git", ["-C", root, "ls-files", "-z", "packages"], {
      encoding: "utf8",
    })
      .split("\0")
      .filter((file) => file.endsWith("/package.json"))
      .map((file) => readJson(join(root, file)))
      .map(({ name, version }) => [name, version]),
  );

// Every kind and store a build is generated for, with the base manifest its
// layers end on and where its lock is kept.
export const variants = () =>
  readdirSync(src)
    .filter((dir) => existsSync(join(src, dir, "deploy/src/base_config.json")))
    .sort()
    .flatMap((dir) => {
      const kind = dir.replaceAll("_", "-");
      return (storeKey(kind) ? backends : [undefined]).map((store) => ({
        kind,
        store,
        baseConfig: [
          ...layers({
            scriptDir: join(src, dir, "deploy"),
            store: () => store,
          }),
        ]
          .filter(([layer]) => layer != "source")
          .map(([, layerDir]) => join(layerDir, "base_config.json"))
          .filter((file) => existsSync(file))
          .at(-1),
        lock: `locks/${kind}${store ? `.${store}` : ""}.package-lock.json`,
      }));
    });

const release = (version) => {
  const locks = {};
  for (const { kind, store, lock } of variants())
    if (store) locks[kind] = { ...locks[kind], [store]: lock };
    else locks[kind] = lock;
  return {
    schema: 1,
    cliVersion: version,
    packageManager,
    locks,
    httpDependency: { lockfile: "locks/http-dependency.package-lock.json" },
  };
};

// What a lock must hold: an exact registry entry for every direct
// dependency, nothing from elsewhere, and each @blossm package at the
// version of its workspace source.
const lockFindings = (label, lockfile, manifest, versions) => {
  const found = [];
  for (const selector of unlocked(manifest, lockfile))
    found.push(`${label}: no entry for ${selector}`);
  for (const { name, version, resolved, integrity, raw } of lockEntries(
    lockfile,
  )) {
    if (raw?.extraneous)
      found.push(`${label}: ${name}@${version} is extraneous`);
    if (!resolved?.startsWith(`${registry}/`))
      found.push(`${label}: ${name}@${version} resolved from ${resolved}`);
    if (!integrity) found.push(`${label}: ${name}@${version} has no integrity`);
    if (name.startsWith("@blossm/") && versions.get(name) != version)
      found.push(
        `${label}: ${name}@${version} is not the workspace's ${versions.get(name)}`,
      );
  }
  return found;
};

const directFindings = (label, manifest, versions) =>
  ["dependencies", "devDependencies"].flatMap((section) =>
    Object.entries(manifest[section] ?? {}).flatMap(([name, version]) =>
      !exactVersion(version)
        ? [`${label}: ${section}.${name} ${version} is not exact`]
        : name.startsWith("@blossm/") && versions.get(name) != version
          ? [
              `${label}: ${section}.${name} ${version} is not the workspace's ${versions.get(name)}`,
            ]
          : [],
    ),
  );

// Everything wrong with the committed release, read without the network.
export const check = () => {
  const versions = workspace();
  const expected = release(readJson(join(cli, "package.json")).version);
  const found = [];
  const file = join(releaseDir, "release.json");
  if (!existsSync(file)) return ["build_release/release.json is missing"];
  if (JSON.stringify(readJson(file)) != JSON.stringify(expected))
    found.push("build_release/release.json is not the release the CLI makes");
  for (const variant of variants()) {
    const label = `${variant.kind}${variant.store ? ` on ${variant.store}` : ""}`;
    const baseConfig = readJson(variant.baseConfig);
    const direct = directFindings(label, baseConfig, versions);
    found.push(...direct);
    const lockfile = join(releaseDir, variant.lock);
    if (!existsSync(lockfile))
      found.push(`${label}: ${variant.lock} is missing`);
    else if (!direct.length)
      found.push(
        ...lockFindings(
          label,
          lockfile,
          packageManifest({ config: {}, baseConfig, release: expected }),
          versions,
        ),
      );
  }
  const http = readJson(httpManifest);
  found.push(...directFindings("http stand-in", http, versions));
  const httpLock = join(releaseDir, expected.httpDependency.lockfile);
  if (!existsSync(httpLock))
    found.push(`http stand-in: ${expected.httpDependency.lockfile} is missing`);
  else found.push(...lockFindings("http stand-in", httpLock, http, versions));
  return [...new Set(found)];
};

// Resolves a manifest's lock from nothing through the registry `from`, in
// a directory of its own so no workspace is read, as the lock the
// canonical registry will serve.
const lockOf = (manifest, from, cache) => {
  const tmp = mkdtempSync(join(tmpdir(), "blossm-release-lock-"));
  const dir = join(tmp, "app");
  mkdirSync(dir);
  try {
    writeJson(join(dir, "package.json"), manifest);
    resolveLock({ dir, packageManager, cache, from });
    return readFileSync(join(dir, "package-lock.json"), "utf8").replaceAll(
      `${from}/`,
      `${registry}/`,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};

// The integrity the npm registry publishes for a version, or null where it
// answers it has none. Any other answer throws.
const published = async (name, version) =>
  (await versionDist("https://registry.npmjs.org", name, version))?.integrity ??
  null;

// The release plan: every published-to package whose version differs from
// the last commit's, which is what `lerna version` has just written, none
// of them on the registry yet.
export const plan = async () => {
  const found = [];
  for (const file of execFileSync(
    "git",
    ["-C", root, "ls-files", "-z", "packages"],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter((file) => file.endsWith("/package.json"))) {
    const manifest = readJson(join(root, file));
    if (manifest.private) continue;
    let before;
    try {
      before = JSON.parse(
        execFileSync("git", ["-C", root, "show", `HEAD:${file}`], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }),
      ).version;
    } catch {
      before = null;
    }
    if (before == manifest.version) continue;
    const live = await published(manifest.name, manifest.version);
    assert.equal(
      live,
      null,
      `${manifest.name}@${manifest.version} is already published`,
    );
    found.push({ name: manifest.name, dir: join(root, dirname(file)) });
  }
  return found;
};

// Packs the plan into the release bundle with npm: each archive's bytes,
// as published, and bundle.json recording its name, version and integrity.
// A bundle already there is kept only if it is the same archives.
// Packs `packages` into `into`, each archive proven to be its package and
// version and packed without gitHead. Says each one's record.
const packInto = (packages, into) =>
  packages.length
    ? JSON.parse(
        execFileSync(
          process.execPath,
          [
            npmCli(),
            "pack",
            ...packages.map(({ dir }) => dir),
            "--json",
            "--pack-destination",
            into,
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
        ),
      ).map(({ name, version, filename }) => {
        const bytes = readFileSync(join(into, filename));
        const manifest = archiveManifest(bytes);
        assert.deepEqual([manifest.name, manifest.version], [name, version]);
        assert(!("gitHead" in manifest), `${name}: packed with gitHead`);
        return { name, version, file: filename, integrity: sri(bytes) };
      })
    : [];

// Keeps the archives packed into `from` as the bundle in `dir`, or proves
// the bundle already there holds exactly them.
const keep = (records, from, dir = bundleDir) => {
  const file = join(dir, "bundle.json");
  if (existsSync(file)) {
    assert.deepEqual(
      readJson(file).records,
      records,
      `${relative(root, dir)} holds another release's archives; remove it only if that release is abandoned`,
    );
    return records;
  }
  mkdirSync(dir, { recursive: true });
  for (const { file: name } of records)
    copyFileSync(join(from, name), join(dir, name));
  writeJson(file, { records });
  return records;
};

export const pack = (packages, dir = bundleDir) => {
  const packed = mkdtempSync(join(tmpdir(), "blossm-release-bundle-"));
  try {
    return keep(packInto(packages, packed), packed, dir);
  } finally {
    rmSync(packed, { recursive: true, force: true });
  }
};

// Packs the release and writes its locks through it. A package that holds
// what `write` writes, as the CLI holds the locks, is packed once they are
// written; the locks never name it. Says the files written.
const packRelease = async (packages) => {
  const written = writes().map((file) => realpathSync(file));
  const holds = ({ dir }) =>
    written.some((file) => file.startsWith(`${realpathSync(dir)}/`));
  const packed = mkdtempSync(join(tmpdir(), "blossm-release-bundle-"));
  try {
    const first = packInto(
      packages.filter((p) => !holds(p)),
      packed,
    );
    await write(
      first.map((record) => ({ ...record, file: join(packed, record.file) })),
    );
    keep([...first, ...packInto(packages.filter(holds), packed)], packed);
    return written;
  } finally {
    rmSync(packed, { recursive: true, force: true });
  }
};

// Every lock of the release, by file, resolved through `from`.
const locks = (expected, from) => {
  const cache = mkdtempSync(join(tmpdir(), "blossm-release-cache-"));
  try {
    return Object.fromEntries([
      ...variants().map(({ baseConfig, lock }) => [
        lock,
        lockOf(
          packageManifest({
            config: {},
            baseConfig: readJson(baseConfig),
            release: expected,
          }),
          from,
          cache,
        ),
      ]),
      [
        expected.httpDependency.lockfile,
        lockOf(readJson(httpManifest), from, cache),
      ],
    ]);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
};

// What `write` writes: the base manifests and the release directory.
const writes = () => [
  ...new Set(variants().map(({ baseConfig }) => baseConfig)),
  releaseDir,
];

// Synchronizes the base manifests, then resolves every lock twice, each
// time from nothing, and writes them only if both are the same. With
// archives' records, each `file` a path, those archives are resolved as
// the registry will serve them once published. Says what it wrote.
export const write = async (records) => {
  // Before anything is written.
  assert.equal(
    execFileSync("npm", ["--version"], { encoding: "utf8" }).trim(),
    packageManager.split("@")[1],
    "The release is resolved with the npm builds use.",
  );
  const versions = workspace();
  const expected = release(readJson(join(cli, "package.json")).version);
  // Each base manifest names its @blossm packages at the workspace's
  // versions; a third party is chosen by hand and only checked.
  for (const file of new Set(variants().map(({ baseConfig }) => baseConfig))) {
    const baseConfig = readJson(file);
    for (const section of ["dependencies", "devDependencies"])
      for (const name in baseConfig[section])
        if (name.startsWith("@blossm/")) {
          assert(
            versions.has(name),
            `${file}: ${name} has no workspace source`,
          );
          baseConfig[section][name] = versions.get(name);
        }
    writeJson(file, {
      dependencies: sorted(baseConfig.dependencies),
      devDependencies: sorted(baseConfig.devDependencies),
    });
  }
  const stand = records
    ? await start({
        records,
      })
    : null;
  let resolved;
  try {
    const [first, second] = [0, 1].map(() =>
      locks(expected, stand?.url ?? registry),
    );
    assert.deepEqual(second, first, "Two resolutions of the release differ.");
    resolved = first;
  } finally {
    await stand?.close();
  }
  mkdirSync(join(releaseDir, "locks"), { recursive: true });
  for (const [lock, text] of Object.entries(resolved))
    writeFileSync(join(releaseDir, lock), text);
  writeJson(join(releaseDir, "release.json"), expected);
  return writes();
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) == fileURLToPath(import.meta.url)
) {
  if (process.argv.includes("--release")) {
    // What it wrote goes into the version commit.
    execFileSync("git", [
      "-C",
      root,
      "add",
      ...(await packRelease(await plan())),
    ]);
  } else if (process.argv.includes("--write")) await write();
  const found = check();
  if (found.length) {
    process.stderr.write(
      `The generated-build release is not current:\n${found.join("\n")}\nRun node tools/generated_build_release.js --write.\n`,
    );
    process.exitCode = 1;
  }
}
