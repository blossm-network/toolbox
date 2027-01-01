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

import { runner } from "@blossm/robo-say";
import { readRelease, writeLocks } from "../src/build_release.js";

const pkg = (name, version, extra = {}) => [
  `node_modules/${name}`,
  {
    version,
    resolved: `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
    integrity: `sha512-${version}`,
    ...extra,
  },
];
const lock = (entries, root = {}) =>
  `${JSON.stringify(
    {
      name: "app",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "app", ...root },
        ...Object.fromEntries(entries),
      },
    },
    null,
    2,
  )}\n`;

describe("A build's release locks", () => {
  let top, scriptDir, workingDir, source;
  const commandEntry = (extra = {}) =>
    pkg("@blossm/command", "0.0.2", {
      dependencies: { moment: "^2.31.0" },
      ...extra,
    });
  const commandLock = lock([commandEntry()], {
    dependencies: { "@blossm/command": "0.0.2" },
  });
  const httpLock = lock([pkg("express", "4.22.3")], {
    dependencies: { express: "4.22.3" },
  });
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
        packageManager: "npm@11.21.3",
        locks: {
          command: "locks/command.package-lock.json",
          "event-store": {
            postgres: "locks/event-store.postgres.package-lock.json",
          },
        },
        httpDependency: { lockfile: "locks/http-dependency.package-lock.json" },
      }),
    );
    writeFileSync(
      join(top, "src/build_release/locks/command.package-lock.json"),
      commandLock,
    );
    writeFileSync(
      join(
        top,
        "src/build_release/locks/event-store.postgres.package-lock.json",
      ),
      lock([pkg("@blossm/postgres-event-store", "0.0.5")], {
        dependencies: { "@blossm/postgres-event-store": "0.0.5" },
      }),
    );
    writeFileSync(
      join(top, "src/build_release/locks/http-dependency.package-lock.json"),
      httpLock,
    );
    workingDir = join(top, "build");
    mkdirSync(join(workingDir, "http_dependency"), { recursive: true });
    source = join(top, "procedure");
    mkdirSync(source);
  });
  afterEach(() => rmSync(top, { recursive: true, force: true }));

  const write = (kind, store, manifest = {}) =>
    writeLocks({
      release: readRelease(scriptDir),
      kind,
      store,
      workingDir,
      source,
      manifest,
    });
  const read = (file) => readFileSync(join(workingDir, file), "utf8");

  it("gives the build its kind's lock and the stand-in its own", () => {
    write("command");
    assert.equal(read("package-lock.json"), commandLock);
    assert.equal(read("http_dependency/package-lock.json"), httpLock);
  });

  it("picks a store's lock by its backend", () => {
    write("event-store", "postgres");
    assert.match(read("package-lock.json"), /postgres-event-store/);
  });

  it("is an internal error without a lock for the kind", () =>
    assert.throws(() => write("event-store", "mongodb"), {
      message:
        "The CLI release has no lock for event-store on mongodb. Reach out to bugs@blossm.network please.",
    }));

  // The source layer has already put the procedure's own lock in the build.
  const own = (text) => {
    writeFileSync(join(source, "package-lock.json"), text);
    writeFileSync(join(workingDir, "package-lock.json"), text);
  };

  it("keeps a procedure's lock that extends the release's", () => {
    const extended = lock([commandEntry(), pkg("zod", "3.0.0")], {
      dependencies: { "@blossm/command": "0.0.2", zod: "3.0.0" },
    });
    own(extended);
    write("command", undefined, {
      dependencies: { "@blossm/command": "0.0.2", zod: "3.0.0" },
    });
    assert.equal(read("package-lock.json"), extended);
  });

  for (const [what, text] of [
    [
      "leaves an entry out",
      lock([pkg("zod", "3.0.0")], {
        dependencies: { "@blossm/command": "0.0.2", zod: "3.0.0" },
      }),
    ],
    [
      "drops a root dependency spec",
      lock([commandEntry()], { dependencies: {} }),
    ],
    [
      "resolves it otherwise",
      lock([pkg("@blossm/command", "0.0.3", { dependencies: { moment: "^2.31.0" } })], {
        dependencies: { "@blossm/command": "0.0.2" },
      }),
    ],
    [
      "changes its integrity",
      lock([commandEntry({ integrity: "sha512-other" })], {
        dependencies: { "@blossm/command": "0.0.2" },
      }),
    ],
    [
      "changes what it depends on",
      lock([commandEntry({ dependencies: { moment: "^2.0.0" } })], {
        dependencies: { "@blossm/command": "0.0.2" },
      }),
    ],
    [
      "drops what it depends on",
      lock([commandEntry({ dependencies: undefined })], {
        dependencies: { "@blossm/command": "0.0.2" },
      }),
    ],
    [
      "demotes a runtime release package to dev",
      lock([commandEntry({ dev: true })], {
        dependencies: { "@blossm/command": "0.0.2" },
      }),
    ],
    [
      "demotes a required release package to optional",
      lock([commandEntry({ optional: true })], {
        dependencies: { "@blossm/command": "0.0.2" },
      }),
    ],
    [
      "adds an optional dependency",
      lock([commandEntry({ optionalDependencies: { fsevents: "~2.3.2" } })], {
        dependencies: { "@blossm/command": "0.0.2" },
      }),
    ],
  ])
    it(`refuses a procedure's lock that ${what}`, () => {
      own(text);
      assert.throws(() => write("command"), {
        message: `${join(source, "package-lock.json")} does not keep the CLI release's @blossm/command@0.0.2. Run ${runner} lock in the procedure's folder.`,
      });
    });

  it("allows promoting a release dev dependency when a procedure runtime dependency also uses it", () => {
    const devRelease = lock(
      [
        commandEntry(),
        pkg("debug", "4.4.3", { dev: true, dependencies: { ms: "^2.1.3" } }),
        pkg("ms", "2.1.3", { dev: true }),
      ],
      {
        dependencies: { "@blossm/command": "0.0.2" },
        devDependencies: { debug: "4.4.3" },
      },
    );
    writeFileSync(
      join(top, "src/build_release/locks/command.package-lock.json"),
      devRelease,
    );
    const promoted = lock(
      [
        commandEntry(),
        pkg("debug", "4.4.3", { dependencies: { ms: "^2.1.3" } }),
        pkg("ms", "2.1.3"),
        pkg("extra", "1.0.0", { dependencies: { debug: "^4.4.3" } }),
      ],
      {
        dependencies: { "@blossm/command": "0.0.2", extra: "1.0.0" },
        devDependencies: { debug: "4.4.3" },
      },
    );
    own(promoted);
    write("command", undefined, {
      dependencies: { "@blossm/command": "0.0.2", extra: "1.0.0" },
      devDependencies: { debug: "4.4.3" },
    });
    assert.equal(read("package-lock.json"), promoted);
  });

  it("ignores extraneous entries in a release lock when checking a procedure lock", () => {
    const withExtraneous = lock(
      [
        commandEntry(),
        pkg("mongoose/node_modules/gaxios", "7.3.1", { extraneous: true }),
      ],
      { dependencies: { "@blossm/command": "0.0.2" } },
    );
    writeFileSync(
      join(top, "src/build_release/locks/command.package-lock.json"),
      withExtraneous,
    );
    const pruned = lock([commandEntry(), pkg("zod", "3.0.0")], {
      dependencies: { "@blossm/command": "0.0.2", zod: "3.0.0" },
    });
    own(pruned);
    write("command", undefined, {
      dependencies: { "@blossm/command": "0.0.2", zod: "3.0.0" },
    });
    assert.equal(read("package-lock.json"), pruned);
  });
});
