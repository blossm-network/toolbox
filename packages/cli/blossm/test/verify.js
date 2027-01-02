import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  failures,
  write,
} from "../../utils/merge_cli_template/test/verify_workspace.js";

import { deploy, procedure, profile } from "./postgres_deploy_fixture.js";

const bin = fileURLToPath(new URL("../bin/blossm", import.meta.url));

// The command as it is typed, in a workspace of its own.
describe("blossm verify", function () {
  this.timeout(20000);
  const made = [];
  const run = (change, ...args) => {
    const root = write(change);
    made.push(root);
    const started = Date.now();
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [bin, "verify", ...args],
      { cwd: root, encoding: "utf8" },
    );
    return { status, stdout, stderr, took: Date.now() - started };
  };
  const broken = (all) => {
    for (const [, change] of failures) change(all);
  };
  after(() => {
    for (const root of made) fs.rmSync(root, { recursive: true, force: true });
  });

  it("exits 0 and says so when nothing is wrong", () => {
    const { status, stdout, stderr } = run();
    assert.equal(stderr, "");
    assert.match(
      stdout,
      /^7 procedures verified for development in \d+ms: 0 errors, 0 warnings\.\n$/,
    );
    assert.equal(status, 0);
  });

  it("exits 1 with every way a live rollout failed, in under a second", () => {
    const { status, stdout, took } = run(broken, "--json");
    assert.equal(status, 1);
    const result = JSON.parse(stdout);
    for (const [name, , file, key, message] of failures)
      assert.ok(
        result.diagnostics.some(
          (finding) =>
            finding.file == file &&
            finding.key == key &&
            finding.severity == "error" &&
            message.test(finding.message),
        ),
        `${name}: ${stdout}`,
      );
    assert.equal(result.errors, result.diagnostics.length);
    assert.ok(result.errors >= failures.length);
    assert.ok(result.ms < 1000, `verified in ${result.ms}ms`);
    // Starting Node and loading the CLI included.
    assert.ok(took < 3000, `ran in ${took}ms`);
  });

  it("says each finding's file, key and words", () => {
    const { status, stdout } = run((all) => failures[5][1](all));
    assert.equal(status, 1);
    const [where, what, summary, ...rest] = stdout.split("\n");
    assert.equal(
      where,
      "error services/core/domains/session/commands/refresh/blossm.yaml store",
    );
    assert.equal(
      what,
      "  store is not read by a command: only `testing.store: false` leaves a command's store out.",
    );
    assert.match(
      summary,
      /^7 procedures verified for development in \d+ms: 1 errors, 0 warnings\.$/,
    );
    assert.deepEqual(rest, [""]);
  });

  it("takes the folders to read or leave, and the environment", () => {
    const only = JSON.parse(
      run(
        broken,
        "--json",
        "--only",
        "views",
        "--only",
        "services/core/domains/scene",
      ).stdout,
    );
    assert.equal(only.procedures, 4);
    assert.deepEqual(
      only.diagnostics.map(({ key }) => key),
      ["postgres"],
    );
    const ignored = run(
      broken,
      "--ignore",
      "services/core/domains/session/commands/",
      "--ignore",
      "views/stores/sessions/projection",
    );
    assert.equal(ignored.status, 0);
    assert.match(ignored.stdout, /^5 procedures verified/);
    const production = JSON.parse(
      run(undefined, "--json", "--env", "production").stdout,
    );
    assert.equal(production.env, "production");
    // No procedure names the account it runs as there, and no store its
    // connection.
    assert.deepEqual(
      [...new Set(production.diagnostics.map(({ key }) => key))],
      ["runtimeServiceAccounts", "postgres"],
    );
  });

  it("refuses a flag it does not have", () => {
    const { status, stdout } = run(undefined, "--fix");
    assert.equal(status, 1);
    assert.doesNotMatch(stdout, /procedures verified/);
  });
});

// The deploy command reads a manifest with the same checks, before it
// writes or submits anything.
describe("A manifest the build is stopped at", function () {
  this.timeout(30000);
  let root;
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-verify-build-"));
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it("says every finding together", () => {
    const { result, calls, remaining } = deploy(root, profile(), [], {
      store: false,
      schema: { device: "String", grid: [["Number"]], id: "ObjectId" },
      testing: { ...procedure.testing, banana: true },
    });
    assert.notEqual(result.status, 0);
    const said = result.stderr + result.stdout;
    for (const message of [
      "store is not read by a event-store",
      "Unsupported PostgreSQL event-store schema type at grid: array of arrays.",
      "Unsupported PostgreSQL event-store schema type at id: ObjectId.",
      "testing.banana is not a known member of a event-store's tests",
    ])
      assert.ok(said.includes(message), said);
    assert.deepEqual(calls, []);
    assert.deepEqual(remaining, []);
  });

  it("builds a manifest with nothing wrong", () => {
    const { result } = deploy(root, profile());
    assert.equal(result.status, 0, result.stderr);
  });
});
