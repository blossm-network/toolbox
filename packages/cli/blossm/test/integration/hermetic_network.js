import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import yaml from "yaml";
import { connect } from "@blossm/postgres-database";
import { cliDir } from "../load.js";
import { profile } from "../postgres_deploy_fixture.js";

// Runs `blossm test --network` as a user runs it, on the workspace kept in
// ../fixtures/hermetic_network: an event store, two commands, a fact, a view
// store, a projection and a command gateway. Every procedure is started from
// this repository's packages on loopback, on the PostgreSQL server named
// below. The child is given no PATH, an empty home and no credentials, so
// neither a cloud command nor Docker can run and no cloud client can sign in.
// This says the base suites pass on the doubles; it is not evidence of
// Pub/Sub delivery, IAM, KMS or anything else deployed.
if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

const unmapped = "animals/bird/commands/migrate";

describe("blossm test --network", function () {
  this.timeout(300000);
  let root;
  let workspace;
  let database;

  const schemas = async () =>
    (
      await database.query(
        "SELECT schema_name FROM information_schema.schemata ORDER BY 1",
      )
    ).rows.map(({ schema_name }) => schema_name);

  const blossm = (args) =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        [path.join(cliDir, "blossm/bin/blossm"), "test", "--network", ...args],
        {
          cwd: workspace,
          env: {
            PATH: "",
            HOME: root,
            TEST_POSTGRES_URL: process.env.TEST_POSTGRES_URL,
          },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let output = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk) => (output += chunk));
      child.once("close", (status) => resolve({ status, output }));
    });

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-hermetic-"));
    workspace = path.join(root, "workspace");
    fs.cpSync(
      path.join(cliDir, "blossm/test/fixtures/hermetic_network"),
      workspace,
      {
        recursive: true,
      },
    );
    fs.writeFileSync(
      path.join(workspace, "config.yaml"),
      yaml.stringify(
        profile({
          defaults: {
            eventStore: "postgres",
            viewStore: "postgres",
            cloud: "gcp",
          },
        }),
      ),
    );
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 1,
    });
  });

  after(async () => {
    if (database) await database.end();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it("passes every procedure's base suites with no cloud credentials and no Compose", async () => {
    const before = await schemas();
    // A file a suite would fill its environment from is left out of a run:
    // the fixture's chirp command refuses to load with this set.
    fs.writeFileSync(
      path.join(workspace, "animals/bird/commands/chirp/.env"),
      "BLOSSM_FIXTURE_LEAK=1\n",
    );
    const { status, output } = await blossm(["--ignore", unmapped]);
    assert.equal(status, 0, output);
    assert.match(output, /6 procedures passed/);
    assert.doesNotMatch(output, /failing|pending/);
    for (const at of [
      "animals/bird/event_store",
      "animals/bird/commands/chirp",
      "animals/bird/facts/sound",
      "animals/bird/command_gateway",
      "views/dashboard/store",
      "views/dashboard/projection",
    ])
      assert.ok(output.includes(`Testing ${at}...`), output);
    // Each namespace the run made is dropped, and nothing else is.
    assert.deepEqual(await schemas(), before);
  });

  it("fails at once on a call to a host the run did not start", async () => {
    const started = Date.now();
    const { status, output } = await blossm(["--only", unmapped]);
    assert.notEqual(status, 0, output);
    assert.match(
      output,
      /Unmapped host c\.account\.some-account-service\.some\.account-network/,
    );
    assert.match(
      output,
      /1 of 1 procedures failed:\nanimals\/bird\/commands\/migrate/,
    );
    // Refused as the call was made: no name lookup or suite timeout was
    // waited out.
    assert.ok(Date.now() - started < 40000, output);
  });

  it("keeps every double out of the cloud packages", () => {
    const git = (args) =>
      execFileSync("git", args, { cwd: cliDir, encoding: "utf8" });
    // The packages are as their last commit left them.
    assert.equal(git(["status", "--porcelain", "--", "../vendors/gcp"]), "");
    // And no commit has put the run's switches into them.
    assert.throws(() =>
      git(["grep", "-qE", "BLOSSM_(TEST|HERMETIC)", "--", "../vendors/gcp"]),
    );
  });
});
