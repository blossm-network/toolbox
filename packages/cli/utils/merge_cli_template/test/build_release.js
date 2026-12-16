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
      manifest: {},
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
        message: `${join(source, "yarn.lock")} does not keep the CLI release's @blossm/command@0.0.2 at 0.0.2. Run "$(yarn --silent bin blossm)" lock in the procedure's folder.`,
      });
    });

  // Entries of the job release's lock, and the same after a real Yarn
  // 1.22.22 install added `debug: 4.4.3` to the procedure: Yarn put the new
  // selector on the release's entry and left its fields as they were.
  const debugBody = `
  version "4.4.3"
  resolved "https://registry.yarnpkg.com/debug/-/debug-4.4.3.tgz#c6ae432d9bd9662582fce08709b038c58e9e3d6a"
  integrity sha512-RGwwWnwQvkVfavKVt22FGLw+xYSdzARwm0ru6DhTVA3umU5hZc28V3kO4stgYryrTlLpuvgI9GiijltAjNbcqA==
  dependencies:
    ms "^2.1.3"
`;
  const ms = `ms@2.1.3, ms@^2.1.1, ms@^2.1.3:
  version "2.1.3"
  resolved "https://registry.yarnpkg.com/ms/-/ms-2.1.3.tgz#574c8138ce1d2b5861f0b44579dbadd60c6615b2"
  integrity sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==
`;
  const debug = (selectors) => `${selectors}:${debugBody}`;
  const releaseDebug = "debug@4, debug@^4.3.4, debug@^4.3.5, debug@^4.4.3";
  const withDebug = () =>
    writeFileSync(
      join(top, "src/build_release/locks/command.yarn.lock"),
      lock(debug(releaseDebug), ms),
    );

  it("keeps an entry Yarn gave a selector of the procedure's own", () => {
    withDebug();
    const merged = lock(
      debug("debug@4, debug@4.4.3, debug@^4.3.4, debug@^4.3.5, debug@^4.4.3"),
      ms,
    );
    own(merged);
    write("command");
    assert.equal(read("yarn.lock"), merged);
  });

  for (const [what, text] of [
    [
      "splits a release entry's selectors",
      lock(
        debug("debug@4, debug@^4.3.4"),
        debug("debug@^4.3.5, debug@^4.4.3"),
        ms,
      ),
    ],
    [
      "leaves a release selector out",
      lock(debug("debug@4, debug@^4.3.4, debug@^4.3.5"), ms),
    ],
  ])
    it(`refuses a procedure's lock that ${what}`, () => {
      withDebug();
      own(text);
      assert.throws(() => write("command"), {
        message: `${join(source, "yarn.lock")} does not keep the CLI release's ${releaseDebug} at 4.4.3. Run "$(yarn --silent bin blossm)" lock in the procedure's folder.`,
      });
    });

  // A later key wins in Yarn, so no selector may be on two entries, the
  // release's or any other, however the header writes it.
  const merged = () =>
    lock(
      debug("debug@4, debug@4.4.3, debug@^4.3.4, debug@^4.3.5, debug@^4.4.3"),
      ms,
    );
  const other = (selectors) => `${selectors}:\n  version "9.9.9"\n`;
  for (const [what, text, selector] of [
    [
      "names a release selector again without a space",
      `${merged()}\n${other("other@1,debug@4")}`,
      "debug@4",
    ],
    [
      "names a release selector again quoted",
      `${merged()}\n${other('"other@1","debug@^4.3.4"')}`,
      "debug@^4.3.4",
    ],
    [
      "names a release selector again with no blank line before",
      `${merged()}${other("debug@^4.3.5")}`,
      "debug@^4.3.5",
    ],
    [
      "names a selector of its own twice",
      `${merged()}\n${other("zod@3.0.0")}\n${other("zod@3.0.0, zod@^3.0.0")}`,
      "zod@3.0.0",
    ],
  ])
    it(`refuses a procedure's lock that ${what}`, () => {
      withDebug();
      own(text);
      assert.throws(() => write("command"), {
        message: `${join(source, "yarn.lock")} names ${selector} on more than one entry. Run "$(yarn --silent bin blossm)" lock in the procedure's folder.`,
      });
    });

  // Line endings are not part of an entry.
  it("reads a lock written with CRLF as with LF", () => {
    withDebug();
    own(merged().replaceAll("\n", "\r\n"));
    write("command");
    own(
      merged().replace('ms "^2.1.3"', 'ms "^2.1.0"').replaceAll("\n", "\r\n"),
    );
    assert.throws(() => write("command"), {
      message: `${join(source, "yarn.lock")} does not keep the CLI release's debug@4, debug@^4.3.4, debug@^4.3.5, debug@^4.4.3 at 4.4.3. Run "$(yarn --silent bin blossm)" lock in the procedure's folder.`,
    });
  });
});
