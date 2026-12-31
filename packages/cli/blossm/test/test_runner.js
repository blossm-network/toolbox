import assert from "assert";
import path from "path";
import os from "os";
import fsExtra from "fs-extra";
import { load } from "./load.js";
import { deployment } from "./deploy.js";
import processDeps from "../../utils/test_cli_template/deps.js";

const fixture = async ({ fail, execute } = {}) => {
  const calls = [];
  const run = await load("utils/test_cli_template/index.js", {
    roboSay: (value) => value,
    chalk: { red: { bold: (value) => value } },
    process: { stdin: {}, stdout: {}, stderr: {}, cwd: () => "/source" },
    console: { error: () => {} },
    path,
    fs: {
      existsSync: () => true,
      copyFileSync: () => {},
      removeSync: () => {},
    },
    deps: {
      execFileSync: (command, args, options) => {
        calls.push({ command, args, options });
        if (execute) return execute(command, args, options);
        if (fail && fail(args)) throw new Error("subprocess failed");
      },
    },
  });
  return {
    run: () => run({ workingDir: "/build", input: { path: "." } }),
    calls,
  };
};

describe("CLI local test runner", () => {
  it("fails immediately when installation fails", async () => {
    const test = await fixture({ fail: () => true });
    await assert.rejects(test.run(), /subprocess failed/);
    assert.deepStrictEqual(
      test.calls.map(({ args }) => args),
      [["ci", "--ignore-scripts", "--no-audit", "--no-fund"]],
    );
  });
  it("fails when either inherited-stdio unit-test subprocess fails", async () => {
    for (const suite of ["test:base-unit", "test:unit"]) {
      const test = await fixture({ fail: (args) => args[1] === suite });
      await assert.rejects(test.run(), /subprocess failed/);
      assert.deepStrictEqual(test.calls.at(-1).args, ["run", suite]);
    }
  });
  it("propagates a real failed test through deployment without reporting success", async () => {
    const test = await fixture({
      execute: (command, args) =>
        args[1] == "test:base-unit" &&
        processDeps.execFileSync(process.execPath, ["-e", "process.exit(7)"], {
          stdio: "inherit",
        }),
    });
    const deploy = await deployment({
      input: { unitTest: true },
      testCliTemplate: test.run,
    });
    await assert.rejects(deploy.run(), (error) => error.status === 7);
    assert.strictEqual(test.calls.length, 2);
    assert.deepStrictEqual(test.calls[1].args, ["run", "test:base-unit"]);
    assert(!deploy.logs.some((args) => args.includes("done")));
    assert.deepStrictEqual(deploy.removed, ["/fixture/build"]);
  });
  // Modules an earlier run left may not be what blossm.yaml, the manifest
  // or the lock now name, so every run installs first, from the lock alone.
  it("installs and runs both suites when their subprocesses succeed", async () => {
    const test = await fixture();
    await test.run();
    assert.deepStrictEqual(
      test.calls.map(({ args }) => args),
      [
        ["ci", "--ignore-scripts", "--no-audit", "--no-fund"],
        ["run", "test:base-unit"],
        ["run", "test:unit"],
      ],
    );
  });
});

// On disk, with an npm stand-in that behaves like an install skipping
// work if a prior lock marker is found unless node_modules was cleared first.
describe("CLI local test runner's install", () => {
  let top, procedure, build;
  beforeEach(() => {
    top = fsExtra.mkdtempSync(path.join(os.tmpdir(), "blossm-runner-"));
    procedure = path.join(top, "procedure");
    build = path.join(top, "build");
    // What the source layer copies in: modules an earlier run left, beside
    // a lock that now asks for 2.0.0.
    fsExtra.outputFileSync(
      path.join(build, "node_modules/pkg/version"),
      "1.0.0",
    );
    fsExtra.outputFileSync(
      path.join(build, "node_modules/.package-lock.json"),
      "{}",
    );
    fsExtra.outputFileSync(
      path.join(build, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "node_modules/pkg": { version: "2.0.0" } },
      }),
    );
  });
  afterEach(() => fsExtra.removeSync(top));

  const run = async () => {
    fsExtra.mkdirSync(procedure);
    const test = await load("utils/test_cli_template/index.js", {
      roboSay: (value) => value,
      chalk: { red: { bold: (value) => value } },
      process: { stdin: {}, stdout: {}, stderr: {}, cwd: () => procedure },
      console: { error: () => {} },
      path,
      fs: fsExtra,
      deps: {
        execFileSync: (command, args, { cwd }) => {
          const modules = path.join(cwd, "node_modules");
          if (
            args[0] == "run" ||
            fsExtra.existsSync(path.join(modules, ".package-lock.json"))
          )
            return;
          const lock = JSON.parse(
            fsExtra.readFileSync(path.join(cwd, "package-lock.json"), "utf8"),
          );
          fsExtra.outputFileSync(
            path.join(modules, "pkg/version"),
            lock.packages["node_modules/pkg"].version,
          );
          fsExtra.outputFileSync(
            path.join(modules, ".package-lock.json"),
            "{}",
          );
        },
      },
    });
    await test({ workingDir: build, input: { path: "." } });
  };

  it("installs what the lock names, not modules it was given", async () => {
    await run();
    assert.strictEqual(
      fsExtra.readFileSync(
        path.join(build, "node_modules/pkg/version"),
        "utf8",
      ),
      "2.0.0",
    );
  });

  it("leaves no modules and no lock in the procedure", async () => {
    await run();
    assert.deepStrictEqual(fsExtra.readdirSync(procedure), []);
  });
});
