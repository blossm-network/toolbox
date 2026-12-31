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
import { basename, join } from "node:path";
import { archiveManifest, sri, start } from "../registry_stand_in.js";
import { npmCli } from "../npm.js";
import { proofOrigins, proveArchive, publish } from "../publish_bundle.js";

// A package packed at `version`, as its archive's path.
const pack = (top, version, source = "export default 1;\n") => {
  const dir = mkdtempSync(join(top, `pkg-${version}-`));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "@blossm/stand-in-test", version }),
  );
  writeFileSync(join(dir, "index.js"), source);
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

// A bundle of one archive, with release locks that lock it as `locked`.
const bundleOf = (top, file, locked = {}) => {
  const bytes = readFileSync(file);
  const { name, version } = archiveManifest(bytes);
  const record = { name, version, file: basename(file), integrity: sri(bytes) };
  const dir = mkdtempSync(join(top, "bundle-"));
  writeFileSync(join(dir, record.file), bytes);
  writeFileSync(
    join(dir, "bundle.json"),
    JSON.stringify({ records: [record] }),
  );
  const locks = join(dir, "locks");
  mkdirSync(locks);
  const resolved =
    locked.resolved ??
    `https://registry.npmjs.org/${name}/-/stand-in-test-${version}.tgz`;
  writeFileSync(
    join(locks, "build.package-lock.json"),
    `${JSON.stringify(
      {
        name: "app",
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": { name: "app" },
          [`node_modules/${name}`]: {
            version,
            resolved,
            integrity: locked.integrity ?? record.integrity,
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  return { dir, locks, record, file: join(dir, record.file) };
};

test("an archive is uploaded only as its record, locked with its integrity", () => {
  const top = mkdtempSync(join(tmpdir(), "prove-"));
  try {
    const file = pack(top, "3.0.0");
    const { record, locks } = bundleOf(top, file);
    proveArchive(record, file, locks);
    assert.throws(
      () => proveArchive({ ...record, version: "3.0.1" }, file, locks),
      /its manifest/,
    );
    assert.throws(
      () => proveArchive({ ...record, integrity: "sha512-other" }, file, locks),
      /its integrity/,
    );
    const otherSri = bundleOf(top, file, { integrity: "sha512-other" });
    assert.throws(
      () => proveArchive(record, file, otherSri.locks),
      /is locked with sha512-other/,
    );
    const elsewhere = bundleOf(top, file, {
      resolved: "https://registry.example.test/x.tgz#a1",
    });
    assert.throws(
      () => proveArchive(record, file, elsewhere.locks),
      /is locked to https:\/\/registry\.example\.test/,
    );
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("a bundle is uploaded once and proven, and other bytes at its version are refused", async () => {
  const top = mkdtempSync(join(tmpdir(), "publish-"));
  const registry = await start({ upstream: null });
  try {
    const userconfig = join(top, ".npmrc");
    writeFileSync(
      userconfig,
      `//${new URL(registry.url).host}/:_authToken=stand-in\n`,
    );
    const env = { ...process.env, npm_config_userconfig: userconfig };
    const bundle = bundleOf(top, pack(top, "4.0.0"));
    await publish({ ...bundle, registry: registry.url, env });
    const entry = await (
      await fetch(`${registry.url}/@blossm/stand-in-test/4.0.0`)
    ).json();
    assert.equal(entry.dist.integrity, bundle.record.integrity);
    // Again, as after an interruption, with the registry spelled with a
    // trailing slash: the published version is found, so npm, here
    // without credentials, is not run to upload it twice.
    await publish({
      ...bundle,
      registry: `${registry.url}/`,
      env: { ...env, npm_config_userconfig: join(top, "none") },
    });
    const other = bundleOf(top, pack(top, "4.0.0", "export default 2;\n"));
    await assert.rejects(
      publish({ ...other, registry: registry.url, env }),
      /published with other bytes/,
    );
  } finally {
    await registry.close();
    rmSync(top, { recursive: true, force: true });
  }
});

// A stand-in that lags as `lag` says, and the npm configuration to
// publish to it.
const lagging = async (top, lag) => {
  const registry = await start({ upstream: null, lag });
  const userconfig = join(top, ".npmrc");
  writeFileSync(
    userconfig,
    `//${new URL(registry.url).host}/:_authToken=stand-in\n`,
  );
  const env = { ...process.env, npm_config_userconfig: userconfig };
  return { registry, env };
};

test("an upload is proven only once an install finds it, however long the registry takes", async () => {
  const top = mkdtempSync(join(tmpdir(), "publish-lag-"));
  const { registry, env } = await lagging(top, {
    version: 3,
    packument: 12,
    tarball: 3,
  });
  try {
    const bundle = bundleOf(top, pack(top, "5.0.0"));
    await publish({
      ...bundle,
      registry: registry.url,
      env,
      wait: { every: 5, total: 60000 },
    });
    const { versions } = await (
      await fetch(`${registry.url}/@blossm%2fstand-in-test`)
    ).json();
    assert.equal(versions["5.0.0"].dist.integrity, bundle.record.integrity);
  } finally {
    await registry.close();
    rmSync(top, { recursive: true, force: true });
  }
});

test("an upload npm still processes is waited for and proven, never sent twice", async () => {
  const top = mkdtempSync(join(tmpdir(), "publish-409-"));
  const { registry, env } = await lagging(top, { version: 40, packument: 40 });
  try {
    const bundle = bundleOf(top, pack(top, "6.0.0"));
    // Stopped while npm processes the upload.
    await assert.rejects(
      publish({
        ...bundle,
        registry: registry.url,
        env,
        wait: { every: 1, total: 0 },
      }),
      /is not on the registry yet/,
    );
    // Again: npm answers 409 for the upload it is processing.
    await publish({
      ...bundle,
      registry: registry.url,
      env,
      wait: { every: 1, total: 60000 },
    });
    const other = bundleOf(top, pack(top, "7.0.0"));
    await assert.rejects(
      publish({
        ...other,
        registry: registry.url,
        env: { ...env, npm_config_userconfig: join(top, "none") },
      }),
      /npm publish .* failed/,
    );
  } finally {
    await registry.close();
    rmSync(top, { recursive: true, force: true });
  }
});

test("npm's registry, however it is spelled, resolves to the canonical npm origin", () => {
  for (const spelling of [
    "https://registry.npmjs.org",
    "https://registry.npmjs.org/",
    "https://registry.npmjs.org:443/",
  ])
    assert.deepEqual(proofOrigins(spelling), ["https://registry.npmjs.org"]);
  assert.deepEqual(proofOrigins("http://127.0.0.1:4873"), [
    "http://127.0.0.1:4873",
  ]);
});
