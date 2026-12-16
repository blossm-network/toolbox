import assert from "assert";
import fs from "fs";
import path from "path";
import { load } from "./load.js";
import processDeps from "../../utils/deploy_cli_template/deps.js";
import flags from "../../utils/deploy_cli_template/flags.js";

const identity = (value) => value;
const chalk = { green: { bold: identity }, red: { bold: identity } };
const stdio = { stdin: {}, stdout: {}, stderr: {} };

export const deployment = async ({
  input = {},
  execFileSync = () => {},
  testCliTemplate = async () => {},
  ensureRuntimeIdentity = () => {},
  preflight,
} = {}) => {
  const removed = [];
  const logs = [];
  const deploy = await load("utils/deploy_cli_template/index.js", {
    normalize: async () => ({ env: "development", path: ".", ...input }),
    flags,
    roboSay: identity,
    mergeCliTemplate: async () => {},
    testCliTemplate,
    fs: {
      mkdtempSync: () => "/fixture/build",
      removeSync: (target) => removed.push(target),
    },
    deps: { execFileSync },
    ensureRuntimeIdentity,
    rootDir: {
      config: () => ({
        vendors: { cloud: { gcp: { projects: { development: "test" } } } },
      }),
    },
    path,
    chalk,
    os: { tmpdir: () => "/fixture" },
    process: { cwd: () => "/caller", ...stdio },
    console: { log: (...args) => logs.push(args) },
  });
  return {
    run: () =>
      deploy({ domain: "command", dir: "/templates", preflight })(
        [],
        () => ({}),
      ),
    removed,
    logs,
  };
};

// Each of the ten commands that deploy a procedure, as its own source has
// it: the file is read and run with what it imports stood in for, so what
// it hands the deployment is what it really hands it.
describe("Every command that deploys a procedure", () => {
  const kinds = [
    ...["command", "fact", "projection", "job"],
    ...["command_gateway", "fact_gateway", "view_gateway"],
    ...["event_store", "view_store", "view_composite"],
  ];
  it("is one of the ten, and no other deploys", () => {
    assert.deepStrictEqual(
      fs
        .readdirSync(new URL("../src", import.meta.url))
        .filter((kind) =>
          fs.existsSync(
            new URL(`../src/${kind}/deploy/index.js`, import.meta.url),
          ),
        )
        .sort(),
      [...kinds].sort(),
    );
  });
  for (const kind of kinds)
    it(`${kind} reads what the project must hold with the project's own preflight`, async () => {
      const file = `blossm/src/${kind}/deploy/index.js`;
      const source = fs.readFileSync(
        new URL(`../src/${kind}/deploy/index.js`, import.meta.url),
        "utf8",
      );
      assert(
        source.includes('import preflight from "../../project/preflight.js";'),
      );
      const marker = async () => {};
      const handed = await load(file, {
        deployCliTemplate: (options) => options,
        preflight: marker,
        fileURLToPath: () => "/templates/index.js",
        dirname: () => "/templates",
      });
      assert.equal(handed.preflight, marker);
      assert.equal(handed.domain, kind.replaceAll("_", "-"));
      assert.equal(handed.dir, "/templates");
    });
});

describe("CLI deployment result", () => {
  it("propagates nonzero exit, launch and signal failures", async () => {
    for (const details of [
      { status: 1 },
      { code: "ENOENT" },
      { signal: "SIGTERM" },
    ]) {
      const failure = Object.assign(new Error("build failed"), details);
      const fixture = await deployment({
        execFileSync: () => {
          throw failure;
        },
      });
      await assert.rejects(fixture.run(), (err) => err === failure);
      assert(!fixture.logs.some((args) => args.includes("done")));
      assert(fixture.removed.includes("/fixture/build"));
    }
  });
  it("propagates an actual native subprocess nonzero exit", async () => {
    const fixture = await deployment({
      execFileSync: () =>
        processDeps.execFileSync(process.execPath, ["-e", "process.exit(7)"], {
          stdio: "ignore",
        }),
    });
    await assert.rejects(fixture.run(), (error) => error.status === 7);
    assert(!fixture.logs.some((args) => args.includes("done")));
    assert(fixture.removed.includes("/fixture/build"));
  });
  it("reports success only when build completes successfully", async () => {
    const calls = [];
    const fixture = await deployment({
      execFileSync: (...args) => calls.push(args),
    });
    await fixture.run();
    // Only the beta track streams a CLOUD_LOGGING_ONLY build to the terminal.
    assert.deepStrictEqual(calls, [
      [
        "gcloud",
        [
          "beta",
          "builds",
          "submit",
          ".",
          "--config=build.yaml",
          "--project=test",
        ],
        {
          stdio: [stdio.stdin, stdio.stdout, stdio.stderr],
          cwd: "/fixture/build",
        },
      ],
    ]);
    assert.deepStrictEqual(fixture.removed, ["/fixture/build"]);
    assert(fixture.logs.some((args) => args.includes("done")));
  });
  it("ensures the runtime identity before submitting and reports a new one", async () => {
    const order = [];
    const fixture = await deployment({
      execFileSync: () => order.push("submit"),
      ensureRuntimeIdentity: ({ workingDir, project, execFileSync }) => {
        assert.deepStrictEqual(
          [workingDir, project],
          ["/fixture/build", "test"],
        );
        assert.equal(typeof execFileSync, "function");
        order.push("identity");
        return "start@test.iam.gserviceaccount.com";
      },
    });
    await fixture.run();
    assert.deepStrictEqual(order, ["identity", "submit"]);
    assert(
      fixture.logs.some(([line]) =>
        line.includes("start@test.iam.gserviceaccount.com"),
      ),
    );
  });
  it("runs every gcloud of a deployment as the account named, and as gcloud is set to with none", async () => {
    const ran = async (input) => {
      const calls = [];
      const fixture = await deployment({
        input,
        execFileSync: (command, args) => calls.push([command, ...args]),
        // What it is handed to run gcloud with, used as it uses it.
        ensureRuntimeIdentity: ({ execFileSync }) =>
          void execFileSync("gcloud", ["iam", "service-accounts", "describe"]),
      });
      await fixture.run();
      return calls;
    };
    const named = await ran({ account: "operator@example.test" });
    assert.deepStrictEqual(
      named.map((call) => call.slice(1, 3)),
      [
        ["iam", "service-accounts"],
        ["beta", "builds"],
      ],
    );
    for (const call of named)
      assert.equal(call.at(-1), "--account=operator@example.test");
    for (const call of await ran({}))
      assert(!call.some((arg) => `${arg}`.startsWith("--account")));
  });
  it("reads what the project must hold before either, in a dry run too, and a refusal changes nothing", async () => {
    for (const input of [
      {},
      { dryRun: true },
      { account: "operator@example.test" },
    ]) {
      const order = [];
      const fixture = (preflight) =>
        deployment({
          input,
          execFileSync: () => order.push("submit"),
          ensureRuntimeIdentity: () => void order.push("identity"),
          preflight,
        });
      const read = await fixture(async ({ config, env, account }) => {
        assert.equal(config.vendors.cloud.gcp.projects[env], "test");
        // Who it reads as is whoever --account names, and no one else.
        assert.equal(account, input.account);
        order.push("preflight");
      });
      await read.run();
      assert.deepStrictEqual(order, ["preflight", "identity", "submit"]);
      order.length = 0;
      const refusal = new Error("Nothing was deployed");
      const refused = await fixture(async () => {
        throw refusal;
      });
      await assert.rejects(refused.run(), (error) => error === refusal);
      assert.deepStrictEqual(order, []);
      assert(refused.removed.includes("/fixture/build"));
    }
  });
  it("reads nothing of the project for a build that only tests", async () => {
    let read = false;
    const fixture = await deployment({
      input: { unitTest: true },
      preflight: async () => (read = true),
    });
    await fixture.run();
    assert.equal(read, false);
  });
});
