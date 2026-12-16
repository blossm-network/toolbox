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
// verifies and a deployment installs from. Yarn is a stand-in on the
// child's PATH that records how it was run and resolves by `resolve`, a
// function of the lock it starts from and the manifest.
const release = releaseLock("locks/event-store.postgres.yarn.lock");
const leftPad = `
left-pad@1.3.0:
  version "1.3.0"
  resolved "https://registry.yarnpkg.com/left-pad/-/left-pad-1.3.0.tgz#0"
  integrity sha512-leftpad
`;
const own = { dependencies: { "left-pad": "1.3.0" } };
// What Yarn does for a manifest naming left-pad and a lock without it: adds
// its entry. Otherwise it drops the entry.
const adds = `(start, manifest) => start.replace(${JSON.stringify(leftPad)}, "") + (manifest.dependencies["left-pad"] ? ${JSON.stringify(leftPad)} : "")`;

describe("A procedure's lock", function () {
  this.timeout(60000);
  let root, log;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-procedure-lock-"));
    log = path.join(root, "yarn-calls");
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const yarn = ({ resolve = adds, version = "1.22.22" } = {}) => ({
    yarn: `#!${process.execPath}
const fs = require("fs");
const args = process.argv.slice(2);
if (args[0] == "--version") {
  console.log(${JSON.stringify(version)});
  process.exit(0);
}
const start = fs.readFileSync("yarn.lock", "utf8");
const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  args,
  home: process.env.HOME,
  cache: process.env.YARN_CACHE_FOLDER,
  start,
  manifest,
}) + "\\n");
fs.writeFileSync("yarn.lock", (${resolve})(start, manifest));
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
  const run = (args, overrides = {}, files = {}, tools = yarn()) => {
    const kind = { ...eventStore, files: { ...eventStore.files, ...files } };
    const deployed = deploy(root, profile(), args, overrides, kind, tools);
    const lockfile = path.join(deployed.source, "yarn.lock");
    return {
      ...deployed,
      lock: fs.existsSync(lockfile)
        ? fs.readFileSync(lockfile, "utf8")
        : undefined,
      folder: fs.readdirSync(deployed.source).sort(),
    };
  };

  // Without a lock of its own, and with one from before left-pad was added.
  for (const files of [{}, { "yarn.lock": release }])
    it(`is refused at deploy when it lacks a dependency of blossm.yaml (${Object.keys(files).length ? "own lock" : "release's"})`, () => {
      const { result, calls: gcloud, remaining } = run([], own, files);
      assert.notEqual(result.status, 0);
      assert.match(result.stdout + result.stderr, /left-pad@1\.3\.0/);
      assert.match(result.stdout + result.stderr, /blossm\)" lock/);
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
    assert.equal(lock, release + leftPad);
    assert.deepEqual(gcloud, []);
    assert.deepEqual(remaining, []);
    assert.deepEqual(folder, ["blossm.yaml", "handlers.js", "yarn.lock"]);
    const [call] = calls();
    assert.deepEqual(call.args, [
      "install",
      "--ignore-scripts",
      "--non-interactive",
      "--no-progress",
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
      "yarn.lock": release + leftPad,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read("yarn.lock"), release + leftPad);
    assert(gcloud.some((call) => call.includes("builds submit")));
  });

  it("is checked without a write, failing while it is not the resolved one", () => {
    const missing = run(["--lock", "--check"], own);
    assert.notEqual(missing.result.status, 0);
    assert.match(
      missing.result.stdout + missing.result.stderr,
      /blossm\)" lock/,
    );
    assert.equal(missing.lock, undefined);
    assert.deepEqual(missing.remaining, []);

    const stale = run(["--lock", "--check"], own, {
      "yarn.lock": release,
    });
    assert.notEqual(stale.result.status, 0);
    assert.equal(stale.lock, release);

    const current = run(["--lock", "--check"], own, {
      "yarn.lock": release + leftPad,
    });
    assert.equal(current.result.status, 0, current.result.stderr);
    assert.equal(current.lock, release + leftPad);
  });

  it("is not needed by a procedure without dependencies of its own", () => {
    const written = run(["--lock"]);
    assert.equal(written.result.status, 0, written.result.stderr);
    assert.equal(written.lock, undefined);
    assert.match(written.result.stdout, /no yarn\.lock/);

    const checked = run(["--lock", "--check"]);
    assert.equal(checked.result.status, 0, checked.result.stderr);
  });

  it("starts from the procedure's own lock while it keeps the release's", () => {
    const kept = run(["--lock"], own, { "yarn.lock": release + leftPad });
    assert.equal(kept.result.status, 0, kept.result.stderr);
    assert.equal(calls()[0].start, release + leftPad);
    assert.match(kept.result.stdout, /up to date/);
  });

  it("starts from the release's when the procedure's no longer keeps it", () => {
    const old = release.replace(
      /integrity sha512-[^\n]+/,
      "integrity sha512-old",
    );
    const { result, lock } = run(["--lock"], own, {
      "yarn.lock": old + leftPad,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(calls()[0].start, release);
    assert.equal(lock, release + leftPad);
  });

  it("refuses a resolution that does not keep the release's, writing nothing", () => {
    const { result, lock } = run(
      ["--lock"],
      own,
      {},
      yarn({
        resolve: `(start) => start.replace(/integrity sha512-[^\\n]+/, "integrity sha512-other") + ${JSON.stringify(leftPad)}`,
      }),
    );
    assert.notEqual(result.status, 0);
    assert.match(
      result.stdout + result.stderr,
      /does not keep the CLI release/,
    );
    assert.equal(lock, undefined);
  });

  it("refuses a Yarn other than the release's", () => {
    const { result, lock } = run(
      ["--lock"],
      own,
      {},
      yarn({ version: "1.22.19" }),
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /yarn@1\.22\.22/);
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
