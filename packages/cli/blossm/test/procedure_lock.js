import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  deploy,
  eventStore,
  profile,
  releaseLock,
} from "./postgres_deploy_fixture.js";

// A procedure's own lock: what `blossm lock` writes, `blossm lock --check`
// verifies and a deployment installs from. npm is a stand-in on the
// child's PATH that records how it was run and resolves by `resolve`, a
// function of the lock it starts from and the manifest.
const release = releaseLock("locks/event-store.postgres.package-lock.json");
const leftPadEntry = {
  version: "1.3.0",
  resolved: "https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz",
  integrity: "sha512-leftpad",
};
const own = { dependencies: { "left-pad": "1.3.0" } };
const withLeftPad = (baseText) => {
  const data = JSON.parse(baseText);
  data.packages[""] = {
    ...(data.packages[""] || {}),
    dependencies: {
      ...(data.packages[""]?.dependencies || {}),
      "left-pad": "1.3.0",
    },
  };
  data.packages["node_modules/left-pad"] = leftPadEntry;
  return `${JSON.stringify(data, null, 2)}\n`;
};
const expectedWithLeftPad = withLeftPad(release);
// What npm does for a manifest naming left-pad and a lock without it: adds
// its entry. Otherwise it drops the entry.
const adds = `(start, manifest) => {
  const data = JSON.parse(start);
  data.packages[""] = { ...(data.packages[""] || {}) };
  if (manifest.dependencies?.["left-pad"]) {
    data.packages[""].dependencies = { ...(data.packages[""].dependencies || {}), "left-pad": "1.3.0" };
    data.packages["node_modules/left-pad"] = ${JSON.stringify(leftPadEntry)};
  } else {
    if (
      !data.packages["node_modules/left-pad"] &&
      !data.packages[""].dependencies?.["left-pad"]
    )
      return start;
    if (data.packages[""].dependencies) delete data.packages[""].dependencies["left-pad"];
    delete data.packages["node_modules/left-pad"];
  }
  return JSON.stringify(data, null, 2) + "\\n";
}`;

describe("A procedure's lock", function () {
  this.timeout(60000);
  let root, log;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-procedure-lock-"));
    log = path.join(root, "npm-calls");
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const npm = ({ resolve = adds, version = "11.21.3" } = {}) => ({
    npm: `#!${process.execPath}
const fs = require("fs");
const args = process.argv.slice(2);
if (args[0] == "--version") {
  console.log(${JSON.stringify(version)});
  process.exit(0);
}
const start = fs.readFileSync("package-lock.json", "utf8");
const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  args,
  home: process.env.HOME,
  cache: process.env.npm_config_cache,
  start,
  manifest,
}) + "\\n");
fs.writeFileSync("package-lock.json", (${resolve})(start, manifest));
`,
  });
  const calls = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  // Runs `blossm lock` (`--lock` on the deploy) of a procedure with
  // `overrides` in its blossm.yaml and `files` in its folder.
  const run = (args, overrides = {}, files = {}, tools = npm()) => {
    const kind = { ...eventStore, files: { ...eventStore.files, ...files } };
    const deployed = deploy(root, profile(), args, overrides, kind, tools);
    const lockfile = path.join(deployed.source, "package-lock.json");
    return {
      ...deployed,
      lock: fs.existsSync(lockfile)
        ? fs.readFileSync(lockfile, "utf8")
        : undefined,
      folder: fs.readdirSync(deployed.source).sort(),
    };
  };

  // Without a lock of its own, and with one from before left-pad was added.
  for (const files of [{}, { "package-lock.json": release }])
    it(`is refused at deploy when it lacks a dependency of blossm.yaml (${Object.keys(files).length ? "own lock" : "release's"})`, () => {
      const { result, calls: gcloud, remaining } = run([], own, files);
      assert.notEqual(result.status, 0);
      assert.match(result.stdout + result.stderr, /left-pad@1\.3\.0/);
      assert.match(result.stdout + result.stderr, /blossm" lock/);
      assert.deepEqual(gcloud, []);
      assert.deepEqual(remaining, []);
    });

  it("is written by lock from the release's, with scripts off in a home of its own", () => {
    const {
      result,
      lock,
      calls: gcloud,
      remaining,
      folder,
    } = run(["--lock"], own);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(lock, expectedWithLeftPad);
    assert.deepEqual(gcloud, []);
    assert.deepEqual(remaining, []);
    assert.deepEqual(folder, ["blossm.yaml", "handlers.js", "package-lock.json"]);
    const [call] = calls();
    assert.deepEqual(call.args, [
      "install",
      "--package-lock-only",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ]);
    assert.equal(call.start, release);
    assert.equal(call.manifest.dependencies["left-pad"], "1.3.0");
    assert(call.home.startsWith(root) && !fs.existsSync(call.home));
    assert(call.cache.startsWith(call.home));
  });

  it("is what a deployment then installs from", () => {
    const {
      result,
      read,
      calls: gcloud,
    } = run([], own, {
      "package-lock.json": expectedWithLeftPad,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read("package-lock.json"), expectedWithLeftPad);
    assert(gcloud.some((call) => call.includes("builds submit")));
  });

  it("is checked without a write, failing while it is not the resolved one", () => {
    const missing = run(["--lock", "--check"], own);
    assert.notEqual(missing.result.status, 0);
    assert.match(
      missing.result.stdout + missing.result.stderr,
      /blossm" lock/,
    );
    assert.equal(missing.lock, undefined);
    assert.deepEqual(missing.remaining, []);

    const stale = run(["--lock", "--check"], own, {
      "package-lock.json": release,
    });
    assert.notEqual(stale.result.status, 0);
    assert.equal(stale.lock, release);

    const current = run(["--lock", "--check"], own, {
      "package-lock.json": expectedWithLeftPad,
    });
    assert.equal(current.result.status, 0, current.result.stderr);
    assert.equal(current.lock, expectedWithLeftPad);
  });

  it("is not needed by a procedure without dependencies of its own", () => {
    const written = run(["--lock"]);
    assert.equal(written.result.status, 0, written.result.stderr);
    assert.equal(written.lock, undefined);
    assert.match(written.result.stdout, /no package-lock\.json/);

    const checked = run(["--lock", "--check"]);
    assert.equal(checked.result.status, 0, checked.result.stderr);
  });

  it("starts from the procedure's own lock while it keeps the release's", () => {
    const kept = run(["--lock"], own, {
      "package-lock.json": expectedWithLeftPad,
    });
    assert.equal(kept.result.status, 0, kept.result.stderr);
    assert.equal(calls()[0].start, expectedWithLeftPad);
    assert.match(kept.result.stdout, /up to date/);
  });

  it("starts from the release's when the procedure's no longer keeps it", () => {
    const old = release.replace(
      /"integrity": "sha512-[^"]+"/,
      '"integrity": "sha512-old"',
    );
    const { result, lock } = run(["--lock"], own, {
      "package-lock.json": withLeftPad(old),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(calls()[0].start, release);
    assert.equal(lock, expectedWithLeftPad);
  });

  it("refuses a resolution that does not keep the release's, writing nothing", () => {
    const { result, lock } = run(
      ["--lock"],
      own,
      {},
      npm({
        resolve: `(start, manifest) => (${adds})(start.replace(/"integrity": "sha512-[^"]+"/, '"integrity": "sha512-other"'), manifest)`,
      }),
    );
    assert.notEqual(result.status, 0);
    assert.match(
      result.stdout + result.stderr,
      /does not keep the CLI release/,
    );
    assert.equal(lock, undefined);
  });

  it("refuses an npm other than the release's", () => {
    const { result, lock } = run(
      ["--lock"],
      own,
      {},
      npm({ version: "10.0.0" }),
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /npm@11\.21\.3/);
    assert.deepEqual(calls(), []);
    assert.equal(lock, undefined);
  });

  it("refuses --check without --lock", () => {
    const { result, calls: gcloud } = run(["--check"], own);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /--check/);
    assert.deepEqual(gcloud, []);
  });
});
