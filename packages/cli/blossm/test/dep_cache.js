import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import depCache from "../src/test/dep_cache.js";

describe("Staged procedure dependency cache", () => {
  let root;
  const write = (file, contents) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  // A staged procedure that runs with `left-pad` and is tested with `mocha`.
  const procedure = (name, lock = "lock") => {
    const dir = path.join(root, name);
    write(
      path.join(dir, "package.json"),
      JSON.stringify({
        dependencies: { "left-pad": "1.3.0" },
        devDependencies: { mocha: "11.8.0" },
      }),
    );
    write(path.join(dir, "package-lock.json"), lock);
    return dir;
  };
  const installedRoot = (name, versions) => {
    const dir = path.join(root, name);
    for (const [dependency, version] of Object.entries(versions))
      write(
        path.join(dir, "node_modules", dependency, "package.json"),
        JSON.stringify({ version }),
      );
    return dir;
  };
  const linked = (dir) => fs.realpathSync(path.join(dir, "node_modules"));

  beforeEach(() => {
    root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "blossm-dep-cache-")),
    );
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("links an installed tree that holds the procedure's packages, with any version of its test tools", () => {
    const dir = procedure("a");
    // A copy that came with the source is not what is run with.
    write(path.join(dir, "node_modules/stale/index.js"), "");
    const stale = installedRoot("stale", {
      "left-pad": "1.2.0",
      mocha: "12.0.3",
    });
    const current = installedRoot("current", {
      "left-pad": "1.3.0",
      mocha: "12.0.3",
    });
    depCache({
      dir,
      cache: path.join(root, "cache"),
      roots: [stale, current],
      exec: () => assert.fail("Nothing is installed."),
    });
    assert.equal(linked(dir), path.join(current, "node_modules"));
    assert.ok(!fs.existsSync(path.join(root, "cache")));
  });

  it("installs a lock once and links every procedure with that lock to it", () => {
    const cache = path.join(root, "cache");
    const calls = [];
    const exec = (command, args, { cwd }) => {
      calls.push([command, ...args].join(" "));
      // What it installs from is beside it.
      for (const file of ["package.json", "package-lock.json"])
        assert.ok(fs.existsSync(path.join(cwd, file)));
      fs.mkdirSync(path.join(cwd, "node_modules"));
    };
    const [a, b, other] = [
      procedure("a"),
      procedure("b"),
      procedure("other", "another lock"),
    ];
    for (const dir of [a, b, other]) depCache({ dir, cache, roots: [], exec });
    assert.deepEqual(calls, [
      "npm ci --ignore-scripts --no-audit --no-fund",
      "npm ci --ignore-scripts --no-audit --no-fund",
    ]);
    assert.equal(linked(a), linked(b));
    assert.notEqual(linked(a), linked(other));
    assert.match(linked(a), /cache\/[0-9a-f]{64}\/node_modules$/);
    // Only finished installs are kept.
    assert.equal(fs.readdirSync(cache).length, 2);
  });

  it("keeps nothing of an install that failed", () => {
    const cache = path.join(root, "cache");
    assert.throws(
      () =>
        depCache({
          dir: procedure("a"),
          cache,
          roots: [],
          exec: () => {
            throw new Error("npm failed");
          },
        }),
      /npm failed/,
    );
    assert.deepEqual(fs.readdirSync(cache), []);
  });
});
