// The CLI's generated-build release: every kind and store's base manifest
// with exact versions, its @blossm packages at their workspace versions; the
// Yarn lock a build of each starts from; the HTTP stand-in's lock; and
// release.json naming them. Without arguments it checks the committed release
// offline. With --write it synchronizes the base manifests, resolves every
// lock against the registry with Yarn and writes them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
import lockEntries from "../packages/cli/utils/merge_cli_template/src/yarn_lock.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = join(root, "packages/cli/blossm");
const src = join(cli, "src");
export const releaseDir = join(src, "build_release");
const httpManifest = join(
  root,
  "packages/cli/utils/merge_cli_template/template/http_dependency/package.json",
);
const packageManager = "yarn@1.22.22";
const registry = "https://registry.yarnpkg.com";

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
        lock: `locks/${kind}${store ? `.${store}` : ""}.yarn.lock`,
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
    httpDependency: { lockfile: "locks/http-dependency.yarn.lock" },
  };
};

// What a lock must hold: an exact registry entry for every direct
// dependency, nothing from elsewhere, and each @blossm package at the
// version of its workspace source.
const lockFindings = (label, lockfile, manifest, versions) => {
  const found = [];
  const entries = lockEntries(lockfile);
  const selectors = new Set(entries.flatMap(({ selectors }) => selectors));
  for (const [name, version] of Object.entries({
    ...manifest.dependencies,
    ...manifest.devDependencies,
  }))
    if (!selectors.has(`${name}@${version}`))
      found.push(`${label}: no entry for ${name}@${version}`);
  for (const { name, version, resolved, integrity } of entries) {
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

// Resolves a manifest's lock with Yarn against the registry, in a directory
// and home of its own so no local setting or workspace is read.
const resolveLock = (manifest, lockfile, cache) => {
  const dir = mkdtempSync(join(tmpdir(), "blossm-release-lock-"));
  try {
    mkdirSync(join(dir, "home"));
    mkdirSync(join(dir, "build"));
    writeJson(join(dir, "build/package.json"), manifest);
    execFileSync(
      "yarn",
      ["install", "--ignore-scripts", "--non-interactive", "--no-progress"],
      {
        cwd: join(dir, "build"),
        stdio: ["ignore", "ignore", "inherit"],
        env: {
          PATH: process.env.PATH,
          HOME: join(dir, "home"),
          YARN_CACHE_FOLDER: cache,
          YARN_REGISTRY: registry,
          npm_config_registry: registry,
        },
      },
    );
    copyFileSync(join(dir, "build/yarn.lock"), lockfile);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const write = () => {
  assert.equal(
    execFileSync("yarn", ["--version"], { encoding: "utf8" }).trim(),
    packageManager.split("@")[1],
    "The release is resolved with the Yarn builds use.",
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
  mkdirSync(join(releaseDir, "locks"), { recursive: true });
  const cache = mkdtempSync(join(tmpdir(), "blossm-release-cache-"));
  try {
    for (const { baseConfig, lock } of variants())
      resolveLock(
        packageManifest({
          config: {},
          baseConfig: readJson(baseConfig),
          release: expected,
        }),
        join(releaseDir, lock),
        cache,
      );
    resolveLock(
      readJson(httpManifest),
      join(releaseDir, expected.httpDependency.lockfile),
      cache,
    );
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
  writeJson(join(releaseDir, "release.json"), expected);
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) == fileURLToPath(import.meta.url)
) {
  if (process.argv.includes("--write")) write();
  const found = check();
  if (found.length) {
    process.stderr.write(
      `The generated-build release is not current:\n${found.join("\n")}\nRun node tools/generated_build_release.js --write.\n`,
    );
    process.exitCode = 1;
  }
}
