import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  failures,
  inspectBuild,
  kinds,
  provenance,
} from "../check_archive_consumer.js";

// A generated build in small: an entrypoint importing a template file, a
// @blossm package that imports another Yarn hoisted beside it, and local or
// cloud clients chosen as a store chooses them. Kept as a file map, since
// node_modules is never committed.
const fixture = JSON.parse(
  readFileSync(
    new URL("../fixtures/archive_consumer_build.json", import.meta.url),
    "utf8",
  ),
);
const write = (top, file, contents) => {
  mkdirSync(dirname(join(top, file)), { recursive: true });
  writeFileSync(join(top, file), contents);
};
const judged = (change = () => {}, expected = {}) => {
  const top = mkdtempSync(
    join(realpathSync(tmpdir()), "blossm-archive-fixture-"),
  );
  try {
    for (const [file, contents] of Object.entries(fixture))
      write(top, file, contents);
    change(top);
    const build = inspectBuild(top, { PATH: dirname(process.execPath) }, {});
    return failures(
      {
        mode: "registry",
        kinds: { fixture: { ...build, locked: [], needs: {} } },
      },
      expected,
    );
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
};
// An entrypoint that tries to connect `times` times, each refusal caught,
// and then does `then`.
const connecting =
  (times, then = "") =>
  (top) =>
    write(
      top,
      "index.js",
      `import net from "node:net";
for (let i = 0; i < ${times}; i++)
  try {
    new net.Socket().connect(5432, "postgres.test");
  } catch {}
${then}
export default {};
`,
    );

test("an intact build passes the build inspection", () => {
  assert.deepEqual(judged(), []);
});

test("a build missing a required template file fails", () => {
  const found = judged((top) => rmSync(join(top, "route.js")));
  assert(
    found.includes(
      "fixture: unresolved index.js: ./route.js (ERR_MODULE_NOT_FOUND)",
    ),
    found.join("\n"),
  );
  assert(found.some((line) => line.startsWith("fixture: import fail")));
});

test("an installed package missing one runtime dependency fails, though Yarn hoisted it", () => {
  const found = judged((top) => {
    const manifest = join(top, "node_modules/@blossm/alpha/package.json");
    const { dependencies: _, ...rest } = JSON.parse(
      readFileSync(manifest, "utf8"),
    );
    writeFileSync(manifest, JSON.stringify(rest));
  });
  assert.deepEqual(found, [
    "fixture: undeclared node_modules/@blossm/alpha: @blossm/beta",
  ]);
});

test("the cloud branch a local import never loads is judged too", () => {
  const found = judged((top) => rmSync(join(top, "cloud.js")));
  assert.deepEqual(found, [
    "fixture: unresolved index.js: ./cloud.js (ERR_MODULE_NOT_FOUND)",
  ]);
  const broken = judged((top) =>
    write(top, "cloud.js", 'import gamma from "@blossm/gamma";\n'),
  );
  assert(
    broken.some((line) => line.includes("cloud.js: @blossm/gamma")),
    broken.join("\n"),
  );
});

test("an import whose target no literal names fails as unjudged", () => {
  const found = judged((top) =>
    write(
      top,
      "index.js",
      'const name = "./route.js";\nexport default await import(name);\n',
    ),
  );
  assert.deepEqual(found, ["fixture: unjudged index.js: import(name);"]);
});

test("a refused start passes; any other error after a refusal fails", () => {
  assert.deepEqual(
    judged(
      (top) =>
        write(
          top,
          "index.js",
          'import net from "node:net";\nnew net.Socket().connect(5432, "postgres.test");\nexport default {};\n',
        ),
      { fixture: 1 },
    ),
    [],
  );
  const found = judged(
    connecting(1, 'throw new Error("unrelated startup failure");'),
    { fixture: 1 },
  );
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^fixture: import fail: .*unrelated startup failure/);
});

test("a start must reach for the network exactly as often as recorded", () => {
  assert.deepEqual(judged(connecting(1), { fixture: 1 }), []);
  assert.deepEqual(judged(connecting(1), { fixture: 2 }), [
    "fixture: its start reached for the network 1 times, not the 2 recorded",
  ]);
  assert.deepEqual(judged(connecting(1)), [
    "fixture: its start reached for the network 1 times, not the 0 recorded",
  ]);
});

test("a @blossm package supplied from outside the build fails", () => {
  const elsewhere = mkdtempSync(
    join(realpathSync(tmpdir()), "blossm-elsewhere-"),
  );
  try {
    write(
      elsewhere,
      "package.json",
      fixture["node_modules/@blossm/beta/package.json"],
    );
    write(elsewhere, "index.js", fixture["node_modules/@blossm/beta/index.js"]);
    const found = judged((top) => {
      rmSync(join(top, "node_modules/@blossm/beta"), { recursive: true });
      symlinkSync(elsewhere, join(top, "node_modules/@blossm/beta"), "dir");
    });
    assert(
      found.includes("fixture: outside @blossm/beta from cloud.js"),
      found.join("\n"),
    );
  } finally {
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

const empty = {
  locked: [],
  needs: {},
  unresolved: [],
  undeclared: [],
  outside: [],
  unjudged: [],
  imported: "pass",
  refused: 0,
};

test("a package the contract requires and the build never reaches fails", () => {
  assert.deepEqual(
    failures({
      kinds: { command: { ...empty, needs: { "@blossm/redis": "MISSING" } } },
    }),
    ["command: @blossm/redis not reached"],
  );
});

test("candidate provenance takes only this run's archives", () => {
  const run = {
    mode: "candidate",
    packed: ["/run/archives/blossm-redis-1.0.0.tgz"],
  };
  const entry = (resolved) => ({
    name: "@blossm/redis",
    version: "1.0.0",
    resolved,
  });
  assert.deepEqual(
    provenance(
      "consumer",
      entry("file:/run/archives/blossm-redis-1.0.0.tgz#a1"),
      run,
    ),
    [],
  );
  assert.deepEqual(
    provenance("consumer", entry("file:/checkout/packages/vendors/redis"), run),
    [
      "consumer: @blossm/redis is not from this run's archives but from another source",
    ],
  );
  assert.deepEqual(
    provenance(
      "command",
      entry("https://registry.npmjs.org/@blossm/redis/-/redis-1.0.0.tgz#a1"),
      run,
    ),
    [
      "command: @blossm/redis is not from this run's archives but from the registry",
    ],
  );
});

test("registry provenance takes only the release's versions", () => {
  const run = { mode: "registry", versions: { "@blossm/redis": "1.0.1" } };
  assert.deepEqual(
    provenance("command", { name: "@blossm/redis", version: "1.0.0" }, run),
    ["command: @blossm/redis 1.0.0 is not the release's 1.0.1"],
  );
  assert.deepEqual(
    provenance("command", { name: "@blossm/lost", version: "1.0.0" }, run),
    ["command: @blossm/lost has no workspace source"],
  );
});

test("a matrix that shrinks fails", () => {
  const whole = {
    kinds: 10,
    builds: 16,
    consumers: kinds.slice(0, 6),
    gateways: kinds.slice(5, 8),
  };
  assert.deepEqual(failures({ kinds: {}, matrix: whole }), []);
  assert.deepEqual(
    failures({
      kinds: {},
      matrix: { ...whole, kinds: 9, builds: 15, gateways: kinds.slice(5, 7) },
    }),
    [
      "matrix: 9 kinds, not 10",
      "matrix: 15 builds, not 16",
      "matrix: 2 gateways, not 3",
    ],
  );
});

test("a registry integrity mismatch fails", () => {
  assert.deepEqual(
    failures({
      kinds: {},
      archives: [{ name: "@blossm/cli", integrity: "MISMATCH" }],
    }),
    ["@blossm/cli: archive integrity MISMATCH"],
  );
});

test("a procedure's optional file is judged where present", () => {
  const optional = (top) => {
    write(
      top,
      "optional_import.js",
      "export default async (url) => (await import(url)).default;\n",
    );
    write(
      top,
      "index.js",
      'import optionalImport from "./optional_import.js";\n\nexport default { hook: await optionalImport(new URL("./hook.js", import.meta.url)) };\n',
    );
  };
  assert.deepEqual(
    judged((top) => {
      optional(top);
      write(top, "hook.js", "export default 1;\n");
    }),
    [],
  );
  const found = judged((top) => {
    optional(top);
    write(top, "hook.js", 'import gamma from "@blossm/gamma";\n');
  });
  assert(
    found.some((line) =>
      line.startsWith("fixture: unresolved hook.js: @blossm/gamma"),
    ),
    found.join("\n"),
  );
});
