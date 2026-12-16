import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readRelease, writeLocks } from "../src/build_release.js";

const entry = (selector, version, integrity = `sha512-${version}`, more = "") =>
  `"${selector}":
  version "${version}"
  resolved "https://registry.yarnpkg.com/x/-/x-${version}.tgz#0"
  integrity ${integrity}
${more}`;
const lock = (...entries) => `# yarn lockfile v1\n\n\n${entries.join("\n")}`;

describe("A build's release locks", () => {
  let top, scriptDir, workingDir, source;
  const moment = '  dependencies:\n    moment "^2.31.0"\n';
  const commandEntry = (more = moment, integrity = undefined) =>
    entry("@blossm/command@0.0.2", "0.0.2", integrity, more);
  const commandLock = lock(commandEntry());
  const httpLock = lock(entry("express@4.22.3", "4.22.3"));
  beforeEach(() => {
    top = mkdtempSync(join(tmpdir(), "blossm-release-"));
    // The CLI's layout: each kind's script beside build_release.
    scriptDir = join(top, "src/command/deploy");
    mkdirSync(scriptDir, { recursive: true });
    mkdirSync(join(top, "src/build_release/locks"), { recursive: true });
    writeFileSync(
      join(top, "src/build_release/release.json"),
      JSON.stringify({
        schema: 1,
        cliVersion: "0.0.9",
        packageManager: "yarn@1.22.22",
        locks: {
          command: "locks/command.yarn.lock",
          "event-store": { postgres: "locks/event-store.postgres.yarn.lock" },
        },
        httpDependency: { lockfile: "locks/http-dependency.yarn.lock" },
      }),
    );
    writeFileSync(
      join(top, "src/build_release/locks/command.yarn.lock"),
      commandLock,
    );
    writeFileSync(
      join(top, "src/build_release/locks/event-store.postgres.yarn.lock"),
      lock(entry("@blossm/postgres-event-store@0.0.5", "0.0.5")),
    );
    writeFileSync(
      join(top, "src/build_release/locks/http-dependency.yarn.lock"),
      httpLock,
    );
    workingDir = join(top, "build");
    mkdirSync(join(workingDir, "http_dependency"), { recursive: true });
    source = join(top, "procedure");
    mkdirSync(source);
  });
  afterEach(() => rmSync(top, { recursive: true, force: true }));

  const write = (kind, store) =>
    writeLocks({
      release: readRelease(scriptDir),
      kind,
      store,
      workingDir,
      source,
    });
  const read = (file) => readFileSync(join(workingDir, file), "utf8");

  it("gives the build its kind's lock and the stand-in its own", () => {
    write("command");
    assert.equal(read("yarn.lock"), commandLock);
    assert.equal(read("http_dependency/yarn.lock"), httpLock);
  });

  it("picks a store's lock by its backend", () => {
    write("event-store", "postgres");
    assert.match(read("yarn.lock"), /postgres-event-store/);
  });

  it("is an internal error without a lock for the kind", () =>
    assert.throws(() => write("event-store", "mongodb"), {
      message:
        "The CLI release has no lock for event-store on mongodb. Reach out to bugs@blossm.network please.",
    }));

  // The source layer has already put the procedure's own lock in the build.
  const own = (text) => {
    writeFileSync(join(source, "yarn.lock"), text);
    writeFileSync(join(workingDir, "yarn.lock"), text);
  };

  it("keeps a procedure's lock that extends the release's", () => {
    const extended = lock(commandEntry(), entry("zod@3.0.0", "3.0.0"));
    own(extended);
    write("command");
    assert.equal(read("yarn.lock"), extended);
  });

  for (const [what, text] of [
    ["leaves an entry out", lock(entry("zod@3.0.0", "3.0.0"))],
    ["resolves it otherwise", lock(entry("@blossm/command@0.0.2", "0.0.3"))],
    ["changes its integrity", lock(commandEntry(moment, "sha512-other"))],
    // What the entry asks for in turn is resolved as well.
    [
      "changes what it depends on",
      lock(commandEntry('  dependencies:\n    moment "^2.0.0"\n')),
    ],
    ["drops what it depends on", lock(commandEntry(""))],
    // Any field Yarn writes counts, named or not.
    ["adds a name", lock(commandEntry(`${moment}  name "other"\n`))],
    [
      "adds prebuilt variants",
      lock(
        commandEntry(`${moment}  prebuiltVariants:\n    darwin-arm64 "x"\n`),
      ),
    ],
    [
      "reorders its fields",
      lock(
        commandEntry().replace(/( {2}version .*\n)( {2}resolved .*\n)/, "$2$1"),
      ),
    ],
    [
      "adds an optional dependency",
      lock(
        commandEntry(
          `${moment}  optionalDependencies:\n    fsevents "~2.3.2"\n`,
        ),
      ),
    ],
  ])
    it(`refuses a procedure's lock that ${what}`, () => {
      own(text);
      assert.throws(() => write("command"), {
        message: `${join(source, "yarn.lock")} does not keep the CLI release's @blossm/command@0.0.2 at 0.0.2. Remove it to build from the release's lock.`,
      });
    });
});
