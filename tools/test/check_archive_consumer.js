import assert from "node:assert/strict";
import { test } from "node:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import yaml from "yaml";
import { P } from "../../packages/cli/blossm/test/project_check_stand_in.js";
import {
  check,
  contractSays,
  expectedBackends,
  expectedMatrix,
  failures,
  inspectBuild,
  classify,
  judgeProjectRun,
  kinds,
  provenance,
  resolvedOnly,
  transport,
} from "../check_archive_consumer.js";

// A generated build in small: an entrypoint importing a template file, a
// @blossm package that imports another npm hoisted beside it, and local or
// cloud clients chosen as a store chooses them. Kept as a file map, since
// node_modules is never committed.
const fixture = JSON.parse(
  readFileSync(
    new URL("../fixtures/archive_consumer_build.json", import.meta.url),
    "utf8",
  ),
);
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const write = (top, file, contents) => {
  mkdirSync(dirname(join(top, file)), { recursive: true });
  writeFileSync(join(top, file), contents);
};
// An `npm` that runs a package script with sh, as `npm run <script>` runs one.
const bin = mkdtempSync(join(realpathSync(tmpdir()), "blossm-npm-"));
writeFileSync(
  join(bin, "npm"),
  `#!/bin/sh\nexec /bin/sh -c "$(node -p "JSON.parse(require('fs').readFileSync('package.json')).scripts['$2']")"\n`,
  { mode: 0o755 },
);
process.on("exit", () => rmSync(bin, { recursive: true, force: true }));
const judged = (change = () => {}, expected = {}) => {
  const top = mkdtempSync(
    join(realpathSync(tmpdir()), "blossm-archive-fixture-"),
  );
  try {
    for (const [file, contents] of Object.entries(fixture))
      write(top, file, contents);
    change(top);
    const build = inspectBuild(
      top,
      { PATH: `${bin}:${dirname(process.execPath)}` },
      {},
    );
    return failures(
      {
        mode: "candidate",
        packed: [],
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

test("an installed package missing one runtime dependency fails, though npm hoisted it", () => {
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
  assert.deepEqual(found, ["fixture: unjudged index.js: import(name)"]);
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
  unparsed: [],
  unwalkable: [],
  misnamed: [],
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
    packed: [
      { name: "@blossm/redis", file: "/run/archives/blossm-redis-1.0.0.tgz" },
    ],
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

test("registry provenance takes only the registry and the release's versions", () => {
  const run = { mode: "registry", versions: { "@blossm/redis": "1.0.1" } };
  const entry = (
    name,
    version,
    resolved = `https://registry.npmjs.org/${name}/-/${name.split("/")[1]}-${version}.tgz`,
  ) => ({
    name,
    version,
    resolved,
  });
  assert.deepEqual(
    provenance("command", entry("@blossm/redis", "1.0.1"), run),
    [],
  );
  assert.deepEqual(
    provenance("command", entry("@blossm/redis", "1.0.0"), run),
    ["command: @blossm/redis 1.0.0 is not the release's 1.0.1"],
  );
  assert.deepEqual(provenance("command", entry("@blossm/lost", "1.0.0"), run), [
    "command: @blossm/lost has no workspace source",
  ]);
  // The right name and version, from a file or a foreign tarball.
  for (const resolved of [
    "file:/elsewhere/blossm-redis-1.0.1.tgz",
    "https://example.test/blossm-redis-1.0.1.tgz",
  ])
    assert.deepEqual(
      provenance("command", entry("@blossm/redis", "1.0.1", resolved), {
        mode: "registry",
        versions: null,
      }),
      [`command: @blossm/redis is not from the registry but ${resolved}`],
    );
});

test("the matrix must be exactly the expected sets", () => {
  const matrix = (change) => {
    const whole = structuredClone(expectedMatrix);
    change(whole);
    return failures({ kinds: {}, matrix: whole });
  };
  assert.deepEqual(
    matrix(() => {}),
    [],
  );
  // Six valid names, one of them six times.
  assert.equal(
    matrix((m) => (m.consumers = Array(6).fill("command"))).length,
    1,
  );
  assert.deepEqual(
    matrix((m) => m.consumers.pop()),
    [
      `matrix: consumers are ${expectedMatrix.consumers.slice(0, -1).join(", ")}, not ${expectedMatrix.consumers.join(", ")}`,
    ],
  );
  // A gateway replaced by another kind keeps the count.
  assert.equal(
    matrix((m) => (m.gateways = ["command", "fact-gateway", "view-gateway"]))
      .length,
    1,
  );
  // Init loses one of the satellite's forwarding gateways.
  assert.equal(
    matrix((m) =>
      m.starters.splice(
        m.starters.findIndex((line) => line.includes("/challenge/")),
        1,
      ),
    ).length,
    1,
  );
  assert.equal(matrix((m) => (m.mongodb = ["event-store"])).length, 1);
});

const published = "sha512-published";
const registryCli = {
  name: "@blossm/cli",
  version: "1.0.0",
  resolved: "https://registry.npmjs.org/@blossm/cli/-/cli-1.0.0.tgz",
  integrity: published,
};
const registryRun = (archive, cli) =>
  failures({
    mode: "registry",
    published,
    archives: [{ name: "@blossm/cli", integrity: archive, published }],
    consumer: { locked: [cli] },
    kinds: {},
  });

test("registry mode takes the published CLI, by origin and integrity", () => {
  assert.deepEqual(registryRun(published, registryCli), []);
  assert.deepEqual(registryRun("sha512-other", registryCli), [
    `@blossm/cli: archive integrity sha512-other, not the published ${published}`,
  ]);
  assert.deepEqual(
    registryRun(published, { ...registryCli, integrity: "sha512-other" }),
    [
      `consumer: @blossm/cli locked with sha512-other, not the published ${published}`,
    ],
  );
  // A packed file of the expected version and integrity is still not the
  // registry's.
  assert.deepEqual(
    registryRun(published, {
      ...registryCli,
      resolved: "file:/run/archives/blossm-cli-1.0.0.tgz",
    }),
    [
      "consumer: @blossm/cli is not from the registry but file:/run/archives/blossm-cli-1.0.0.tgz",
    ],
  );
});

test("a candidate consumer lock from outside the run fails", () => {
  assert.deepEqual(
    failures({
      mode: "candidate",
      packed: [
        { name: "@blossm/cli", file: "/run/archives/blossm-cli-1.0.0.tgz" },
      ],
      consumer: {
        locked: [{ ...registryCli, resolved: "file:/checkout/packages/cli" }],
      },
      kinds: {},
    }),
    [
      "consumer: @blossm/cli is not from this run's archives but from another source",
    ],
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

test("an import is judged only where it is code", () => {
  assert.deepEqual(
    judged((top) =>
      write(
        top,
        "route.js",
        '// import gone from "@blossm/gone";\n/* await import("./gone.js") */\nexport default "import(\\"./gone.js\\")";\n',
      ),
    ),
    [],
  );
});

test("every import whose target no literal names fails", () => {
  for (const [source, call] of [
    [
      'export default await import("./ro" + "ute.js");\n',
      'import("./ro" + "ute.js")',
    ],
    [
      'const at = "ro";\nexport default await import(`./${at}ute.js`);\n',
      "import(`./${at}ute.js`)",
    ],
    [
      'const name = "./x.cjs";\nexport default require(name);\n',
      "require(name)",
    ],
    // CommonJS at all, literal or not.
    ['export default require("./x.cjs");\n', 'require("./x.cjs")'],
  ])
    assert.deepEqual(
      judged((top) => {
        write(top, "index.js", source);
        write(top, "x.cjs", "module.exports = 1;\n");
      }).filter((line) => !line.startsWith("fixture: import fail")),
      [`fixture: unjudged index.js: ${call}`],
      source,
    );
});

test("the optional loader is trusted only with a literal URL", () => {
  const found = judged((top) => {
    write(
      top,
      "optional_import.js",
      "export default async (url) => (await import(url)).default;\n",
    );
    write(
      top,
      "index.js",
      'import optionalImport from "./optional_import.js";\nconst name = "./route.js";\nexport default { hook: await optionalImport(new URL(name, import.meta.url)) };\n',
    );
  });
  assert.deepEqual(found, [
    "fixture: unjudged index.js: optionalImport used indirectly at line 3",
  ]);
});

test("the optional loader and a test's filename are trusted only when used directly", () => {
  const loader = "export default async (url) => (await import(url)).default;\n";
  const unjudged = (files) =>
    judged((top) => {
      write(top, "optional_import.js", loader);
      write(top, "hook.js", "export default 1;\n");
      for (const [file, source] of Object.entries(files))
        write(top, file, source);
    }).filter((line) => !line.startsWith("fixture: import fail"));
  // The direct form passes.
  assert.deepEqual(
    unjudged({
      "index.js":
        'import optionalImport from "./optional_import.js";\nexport default { hook: await optionalImport(new URL("./hook.js", import.meta.url)) };\n',
    }),
    [],
  );
  for (const [source, line] of [
    // An alias, called with a computed URL.
    [
      'import optionalImport from "./optional_import.js";\nconst load = optionalImport;\nconst name = "./route.js";\nexport default await load(new URL(name, import.meta.url));\n',
      "fixture: unjudged index.js: optionalImport used indirectly at line 2",
    ],
    // A re-export.
    [
      'export { default } from "./optional_import.js";\n',
      'fixture: unjudged index.js: export { default } from "./optional_import.js";',
    ],
    // A namespace import.
    [
      'import * as loader from "./optional_import.js";\nexport default loader;\n',
      'fixture: unjudged index.js: import * as loader from "./optional_import.js";',
    ],
    // A filename that is not the one const URL.
    [
      'let filename = new URL("./hook.js", import.meta.url);\nfilename = new URL("./route.js", import.meta.url);\nexport default await import(filename.href);\n',
      "fixture: unjudged index.js: import(filename.href)",
    ],
    // A const URL, shadowed where it is imported.
    [
      'const filename = new URL("./hook.js", import.meta.url);\nconst load = async (filename) => import(filename.href);\nexport default await load(new URL("./route.js", import.meta.url));\n',
      "fixture: unjudged index.js: filename used indirectly at line 2",
    ],
  ])
    assert(
      unjudged({ "index.js": source }).includes(line),
      `${source}\n${unjudged({ "index.js": source }).join("\n")}`,
    );
  // The loader's own url, reassigned.
  assert(
    unjudged({
      "index.js":
        'import optionalImport from "./optional_import.js";\nexport default { hook: await optionalImport(new URL("./hook.js", import.meta.url)) };\n',
      "optional_import.js":
        'export default async (url) => { url = "./route.js"; return (await import(url)).default; };\n',
    }).includes(
      "fixture: unjudged optional_import.js: url used indirectly at line 1",
    ),
  );
});

test("the cloud branch must parse and load", () => {
  const unparsed = judged((top) =>
    write(top, "cloud.js", "export default {\n"),
  );
  assert(
    unparsed.some((line) => line.startsWith("fixture: unparsed cloud.js: ")),
    unparsed.join("\n"),
  );
  const failing = judged((top) =>
    write(
      top,
      "cloud.js",
      'import beta from "@blossm/beta";\nthrow new Error("cloud start failed");\nexport default beta;\n',
    ),
  );
  assert.equal(failing.length, 1, failing.join("\n"));
  assert.match(failing[0], /^fixture: import fail: .*cloud start failed/);
});

test("a failing cloud branch fails behind a refused entrypoint", () => {
  const behind = (cloud) => (top) => {
    connecting(
      1,
      'export const clients = await import(process.env.NODE_ENV == "local" ? "./local.js" : "./cloud.js");\nthrow new Error("refused", { cause: (() => { try { new net.Socket().connect(1, "db.test"); } catch (e) { return e; } })() });',
    )(top);
    write(top, "cloud.js", cloud);
  };
  assert.deepEqual(judged(behind("export default 1;\n"), { fixture: 2 }), []);
  const found = judged(behind('throw new Error("cloud start failed");\n'), {
    fixture: 2,
  });
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^fixture: import fail: .*cloud start failed/);
});

test("a cloud branch that never settles fails, though the entrypoint refused", () => {
  const found = judged(
    (top) => {
      connecting(1)(top);
      write(
        top,
        "index.js",
        readFileSync(join(top, "index.js"), "utf8").replace(
          "export default {};",
          'export default {};\nexport const choose = () => import(process.env.NODE_ENV == "local" ? "./local.js" : "./cloud.js");',
        ),
      );
      write(
        top,
        "cloud.js",
        "await new Promise(() => {});\nexport default 1;\n",
      );
    },
    { fixture: 1 },
  );
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^fixture: import fail: .*unsettled top-level await/);
});

test("a branch inside an installed @blossm package must settle too", () => {
  const at = "node_modules/@blossm/beta";
  const branching = (cloud) => (top) => {
    write(
      top,
      `${at}/index.js`,
      'const clients = await import(process.env.NODE_ENV == "local" ? "./local.js" : "./cloud.js");\nexport default clients.default;\n',
    );
    write(top, `${at}/local.js`, fixture[`${at}/index.js`]);
    write(top, `${at}/cloud.js`, cloud);
  };
  assert.deepEqual(judged(branching(fixture[`${at}/index.js`])), []);
  const found = judged(
    branching(`await new Promise(() => {});\n${fixture[`${at}/index.js`]}`),
  );
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^fixture: import fail: .*unsettled top-level await/);
});

test("an aggregate passes only when every member is a refusal", () => {
  const aggregate = (other) =>
    connecting(
      0,
      `const refusal = (() => { try { new net.Socket().connect(1, "a.test"); } catch (e) { return e; } })();
const second = (() => { try { new net.Socket().connect(1, "b.test"); } catch (e) { return e; } })();
throw new AggregateError([refusal, ${other}]);`,
    );
  assert.deepEqual(judged(aggregate("second"), { fixture: 2 }), []);
  const found = judged(aggregate('new Error("unrelated")'), { fixture: 2 });
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^fixture: import fail: /);
});

test("a name lookup is refused and counted like a connection", () => {
  const lookups = (top) =>
    write(
      top,
      "index.js",
      `import dns from "node:dns";
import { lookup, promises, Resolver } from "node:dns";
import { lookup as promisedLookup } from "node:dns/promises";
for (const look of [
  () => dns.lookup("db.test", () => {}),
  () => lookup("db.test", () => {}),
  () => promisedLookup("db.test"),
  () => promises.lookup("db.test"),
  () => new Resolver().resolve4("db.test", () => {}),
  () => new promises.Resolver().resolve4("db.test"),
])
  try {
    look();
  } catch {}
export default {};
`,
    );
  assert.deepEqual(judged(lookups, { fixture: 6 }), []);
  assert.deepEqual(judged(lookups), [
    "fixture: its start reached for the network 6 times, not the 0 recorded",
  ]);
});

test("the installed contract is read in the sandbox, with the network denied", () => {
  const top = mkdtempSync(join(realpathSync(tmpdir()), "blossm-contract-"));
  const box = {
    at: { consumer: top },
    env: { PATH: dirname(process.execPath), HOME: join(top, "home") },
  };
  const contract = (body) =>
    write(
      top,
      "node_modules/@blossm/gcp-project-contract/index.js",
      `${body}
export const serviceNetwork = { redis: { consumers: [process.env.HOME, String(process.env.BLOSSM_AMBIENT)] } };
export const gateways = [];
`,
    );
  try {
    process.env.BLOSSM_AMBIENT = "leaked";
    contract("");
    assert.deepEqual(contractSays(box), {
      consumers: [box.env.HOME, "undefined"],
      gateways: [],
    });
    contract(
      'import dns from "node:dns";\ntry { dns.lookup("x.test", () => {}); } catch {}',
    );
    assert.throws(
      () => contractSays(box),
      /reading the installed project contract/,
    );
  } finally {
    delete process.env.BLOSSM_AMBIENT;
    rmSync(top, { recursive: true, force: true });
  }
});

test("project check and setup must show they read the project", () => {
  const read = {
    project: "p-test",
    asked: ["projects describe p-test --project=p-test"],
    wrong: [],
  };
  const rows = "MISSING  the project  not attached\n\n";
  assert.deepEqual(
    judgeProjectRun("check", { status: 1, stdout: `${rows}NOT READY\n` }, read),
    [],
  );
  assert.deepEqual(
    judgeProjectRun(
      "setup --plan",
      {
        status: 1,
        stdout: `${rows}Nothing is changed while these are not READY: the project.\n`,
      },
      read,
    ),
    [],
  );
  // A crash before the project is read: status 1 and nothing else.
  assert.deepEqual(
    judgeProjectRun("check", { status: 1, stdout: "" }, { ...read, asked: [] }),
    [
      "project check gave no verdict",
      "project check gave no rows",
      "project check read nothing of the project",
    ],
  );
  // And what it finds fails the run.
  assert.deepEqual(
    failures({ kinds: {}, project: ["core: project check gave no verdict"] }),
    ["project: core: project check gave no verdict"],
  );
});

// The whole gate, `check()` as it runs, with stand-ins for what it does to
// the world: no registry, no npm, and a `blossm` that writes what init and
// deploy would. The sets it is held to are written here, apart from the
// gate's own.
const oracle = {
  core: [
    "services/animals/domains/bird/command_gateway command-gateway",
    "services/animals/domains/bird/commands/chirp command",
    "services/animals/domains/bird/event_store event-store",
    "views/stores/dashboard/view_store view-store",
    "views/view_gateway view-gateway",
  ],
  satellite: [
    "services/animals/domains/bird/command_gateway command-gateway",
    "services/animals/domains/bird/commands/chirp command",
    "services/animals/domains/bird/event_store event-store",
    "services/base/domains/challenge/command_gateway command-gateway",
    "services/base/domains/session/command_gateway command-gateway",
    "views/stores/dashboard/projection projection",
    "views/stores/dashboard/view_store view-store",
    "views/view_gateway view-gateway",
  ],
  consumers: [
    "command",
    "command-gateway",
    "fact",
    "fact-gateway",
    "projection",
    "view-gateway",
  ],
  gateways: ["command-gateway", "fact-gateway", "view-gateway"],
};
const PUBLISHED = "sha512-published";
const config = `vendors:
  eventStore:
    postgres: {}
  viewStore:
    postgres: {}
  network:
    gcp:
      computeUrlIds:
        development:
      dns:
        root:
defaults:
  eventStore: postgres
  viewStore: postgres
`;
const registryLock = (entries) =>
  `${JSON.stringify(
    {
      name: "app",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "app" },
        ...Object.fromEntries(
          entries.map(
            ({ name, version = "1.0.0", resolved, integrity = "sha512-x" }) => [
              `node_modules/${name}`,
              {
                version,
                resolved:
                  resolved ??
                  `https://registry.npmjs.org/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
                integrity,
              },
            ],
          ),
        ),
      },
    },
    null,
    2,
  )}\n`;
// Candidate mode's world: every @blossm package a build can need, each
// published at 1.0.0 with sha512-x, except @blossm/redis, which is not
// published and is in the release plan, and @blossm/connection-token, whose
// workspace archive differs from what was published.
const candidatePackages = [
  "@blossm/cli",
  "@blossm/node-external-token",
  "@blossm/connection-token",
  "@blossm/redis",
  "@blossm/permissions-lookup",
  ...Object.entries(expectedBackends).flatMap(([key, parts]) =>
    parts.map((part) => `@blossm/${key.split(" ")[1]}-${part}`),
  ),
].filter((name, at, all) => all.indexOf(name) == at);
const archiveIntegrity = (name) =>
  ({
    "@blossm/redis": "sha512-candidate",
    "@blossm/connection-token": "sha512-workspace",
  })[name] ?? "sha512-x";
// The release bundle: @blossm/redis's archive.
const bundle = {
  dir: "/bundle",
  records: [
    {
      name: "@blossm/redis",
      version: "1.0.0",
      file: "@blossm/redis.tgz",
      integrity: "sha512-candidate",
    },
  ],
};
const upward = (dir) =>
  existsSync(join(dir, "config.yaml")) ? dir : upward(dirname(dir));
const standIns = (broken = {}) => ({
  tools: () => "11.21.3",
  packPublished: (box, version) => ({
    name: "@blossm/cli",
    version,
    files: 1,
    integrity: PUBLISHED,
    published: PUBLISHED,
  }),
  installConsumer: (box) => {
    const consumer = box.at.consumer;
    const installed = join(consumer, "node_modules/@blossm/cli");
    write(
      installed,
      "package.json",
      '{"name":"@blossm/cli","version":"1.0.0"}',
    );
    for (const role of ["core", "satellite"])
      write(installed, `test/fixtures/init/${role}/config.yaml`, config);
    const consumers = broken.consumers ?? oracle.consumers;
    write(
      consumer,
      "node_modules/@blossm/gcp-project-contract/index.js",
      `export const serviceNetwork = { redis: { consumers: ${JSON.stringify(consumers)} } };
export const gateways = ${JSON.stringify(oracle.gateways)};
`,
    );
    // The release every kind's build keeps: here, no entries.
    write(
      installed,
      "src/build_release/release.json",
      JSON.stringify({
        locks: Object.fromEntries(
          [...kinds, "event-store", "view-store"].map((kind) => [
            kind,
            "locks/all.package-lock.json",
          ]),
        ),
      }),
    );
    write(
      installed,
      "src/build_release/locks/all.package-lock.json",
      registryLock([]),
    );
    write(
      consumer,
      "package-lock.json",
      registryLock([
        broken.mode == "candidate"
          ? {
              name: "@blossm/cli",
              resolved: `file:${join(box.at.archives, "@blossm/cli.tgz")}`,
              integrity: archiveIntegrity("@blossm/cli"),
            }
          : {
              name: "@blossm/cli",
              resolved: broken.cliFrom,
              integrity: PUBLISHED,
            },
      ]),
    );
    return { installed, bin: "blossm" };
  },
  packCandidates: (box) =>
    candidatePackages.map((name) => {
      const file = join(box.at.archives, `${name}.tgz`);
      write(box.at.archives, `${name}.tgz`, name);
      return {
        name,
        version: "1.0.0",
        file,
        files: 1,
        integrity: archiveIntegrity(name),
      };
    }),
  // A candidate run's @blossm/redis is unpublished; in registry mode
  // every package is published.
  registryIntegrity: async (name) =>
    name == "@blossm/redis" && broken.mode == "candidate" ? null : "sha512-x",
  blossm: (box, bin, cwd, args, extra = {}) => {
    const done = (stdout = "") => ({ status: 0, stdout, stderr: "" });
    if (args[0] == "init") {
      const role = args[1];
      write(join(cwd, role), "config.yaml", config);
      for (const line of oracle[role]) {
        const [at, kind] = line.split(" ");
        if (role == "satellite" && at == broken.lose) continue;
        write(
          join(cwd, role, at),
          "blossm.yaml",
          `procedure: ${kind}\nruntimeServiceAccounts:\n  development: a-b@example-network-development.iam.gserviceaccount.com\n`,
        );
      }
      return done();
    }
    if (args[0] == "project") {
      if (broken.crash) return { status: 1, stdout: "", stderr: "Failed" };
      writeFileSync(
        box.env.STAND_IN_ASKED,
        `projects describe ${P} --project=${P}\n`,
        { flag: "a" },
      );
      return {
        status: 1,
        stdout: `MISSING  the project  absent\n\n${args[1] == "check" ? "NOT READY" : "Nothing is changed while these are not READY: the project."}\n`,
        stderr: "",
      };
    }
    const [kind, verb] = args;
    if (verb == "init") {
      write(join(cwd, args[2]), "blossm.yaml", `procedure: ${kind}\n`);
      return done();
    }
    assert.equal(verb, "deploy");
    // A build as deploy assembles it: the packages its kind needs, the
    // store's backend as config.yaml chooses it, and the start's
    // connections.
    const { defaults } = yaml.parse(
      readFileSync(join(upward(cwd), "config.yaml"), "utf8"),
    );
    const backend = {
      "event-store": defaults.eventStore,
      "view-store": defaults.viewStore,
    }[kind];
    const packages = [
      "@blossm/node-external-token",
      "@blossm/connection-token",
      "@blossm/redis",
      "@blossm/permissions-lookup",
      ...(expectedBackends[`${kind} ${backend}`] ?? []).map(
        (part) => `@blossm/${backend}-${part}`,
      ),
    ];
    const times =
      { "command-gateway": 3, "event-store": 1, "view-store": 1 }[kind] ?? 0;
    const top = extra.BUILD_CAPTURE;
    write(
      top,
      "package.json",
      '{"main":"index.js","type":"module","scripts":{}}',
    );
    write(
      top,
      "index.js",
      `import net from "node:net";
${packages.map((name, i) => `import p${i} from "${name}";`).join("\n")}
for (let i = 0; i < ${times}; i++)
  try {
    new net.Socket().connect(5432, "db.test");
  } catch {}
export default {};
`,
    );
    for (const name of packages) {
      write(
        top,
        `node_modules/${name}/package.json`,
        `{"name":"${name}","version":"1.0.0","type":"module","main":"index.js"}`,
      );
      write(top, `node_modules/${name}/index.js`, "export default 1;\n");
    }
    write(
      top,
      "package-lock.json",
      registryLock(
        packages.map((name) => ({
          name,
          integrity:
            name == "@blossm/redis" && broken.mode == "candidate"
              ? "sha512-candidate"
              : "sha512-x",
        })),
      ),
    );
    write(
      top,
      "http_dependency/package-lock.json",
      registryLock([
        {
          name: "express",
          integrity: broken.badHttp ? "sha512-bad" : "sha512-x",
        },
      ]),
    );
    write(top, "http_dependency/package.json", "{}");
    write(
      top,
      "http_dependency/Dockerfile",
      "FROM node\nRUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund\n",
    );
    write(
      top,
      "build.yaml",
      "steps:\n  - entrypoint: npm\n    args: [ci, --ignore-scripts, --no-audit, --no-fund]\n",
    );
    write(
      top,
      "docker-compose.yaml",
      "services:\n  main:\n    environment: {}\n",
    );
    return done();
  },
  npm: (box, args, cwd) => {
    // A bundled package outside the candidates, from its archive alone.
    if (basename(dirname(cwd)) == "bundled") {
      const { dependencies } = readJson(join(cwd, "package.json"));
      const [name] = Object.keys(dependencies);
      const at = join(cwd, "node_modules", name);
      write(
        at,
        "package.json",
        JSON.stringify({
          name,
          version: "1.0.0",
          main: "index.js",
          type: "module",
        }),
      );
      write(
        at,
        "index.js",
        broken.brokenArchive
          ? 'import "./lost.js";\n'
          : broken.program
            ? "JSON.parse(process.env.MOCKS);\n"
            : "export default 1;\n",
      );
      return;
    }
    // The HTTP stand-in: npm checks each archive's integrity.
    if (basename(cwd) == "http_dependency") {
      broken.standIns?.push({
        args,
        lock: readFileSync(join(cwd, "package-lock.json"), "utf8"),
      });
      if (
        readFileSync(join(cwd, "package-lock.json"), "utf8").includes(
          "sha512-bad",
        )
      )
        throw new Error("npm ci failed: Integrity check failed");
      return;
    }
    const installed = readdirSync(join(cwd, "node_modules/@blossm")).map(
      (name) => `@blossm/${name}`,
    );
    // Frozen: npm ci leaves the lock as it is, unless it is broken.
    if (args[0] == "ci") {
      broken.installs?.push({
        args,
        lock: readFileSync(join(cwd, "package-lock.json"), "utf8"),
      });
      if (broken.mutate) {
        const data = readJson(join(cwd, "package-lock.json"));
        data.packages["node_modules/extra"] = {
          version: "1.0.0",
          resolved: "https://registry.npmjs.org/extra/-/extra-1.0.0.tgz",
          integrity: "sha512-x",
        };
        writeFileSync(
          join(cwd, "package-lock.json"),
          `${JSON.stringify(data, null, 2)}\n`,
        );
      }
      return;
    }
    // Over the archives the manifest's overrides name.
    const { overrides } = readJson(join(cwd, "package.json"));
    broken.overlays?.push(overrides);
    if (broken.touchCanonical)
      write(
        join(box.top, "capture", basename(cwd)),
        "package-lock.json",
        "touched\n",
      );
    write(
      cwd,
      "package-lock.json",
      registryLock(
        installed.map((name) => ({
          name,
          resolved: overrides[name],
          integrity: archiveIntegrity(name),
        })),
      ),
    );
  },
});
const gate = (broken) =>
  check("registry", { version: "0.0.0-test" }, standIns(broken));
const candidateGate = (broken = {}) =>
  check(
    "candidate",
    { version: "0.0.0-test", bundle },
    standIns({ ...broken, mode: "candidate" }),
  );

test("the whole gate passes a sound release, built as the oracle says", async () => {
  const report = await gate();
  assert.deepEqual(report.failures, []);
  assert.deepEqual(
    report.matrix.starters,
    ["core", "satellite"]
      .flatMap((role) => oracle[role].map((line) => `${role}/${line}`))
      .sort(),
  );
  assert.deepEqual(report.matrix.consumers, oracle.consumers);
  // Both stores were built on MongoDB as asked, and on PostgreSQL.
  for (const store of ["event-store", "view-store"]) {
    assert(report.kinds[`${store} mongodb`].blossm[`@blossm/mongodb-${store}`]);
    assert(
      report.kinds[`${store} scaffold`].blossm[`@blossm/postgres-${store}`],
    );
  }
});

test("the whole gate fails each broken part of a release", async () => {
  const { failures: found } = await gate({
    crash: true,
    consumers: oracle.consumers.slice(1),
    lose: "services/base/domains/challenge/command_gateway",
    cliFrom: "file:/elsewhere/blossm-cli-1.0.0.tgz",
  });
  for (const expected of [
    "project: core: project check gave no verdict",
    "project: satellite: project setup --plan read nothing of the project",
    "consumer: @blossm/cli is not from the registry but file:/elsewhere/blossm-cli-1.0.0.tgz",
  ])
    assert(found.includes(expected), `${expected}\n${found.join("\n")}`);
  for (const what of ["starters", "consumers"])
    assert(
      found.some((line) => line.startsWith(`matrix: ${what} are `)),
      found.join("\n"),
    );
});

test("a store build must reach exactly its backend's packages", () => {
  const reaching = (backend, store) =>
    Object.fromEntries(
      expectedBackends[`${store} ${backend}`].map((part) => [
        `@blossm/${backend}-${part}`,
        "1.0.0",
      ]),
    );
  const judge = (label, reached) =>
    failures({ kinds: { [label]: { ...empty, reached } } }, { [label]: 0 });
  assert.deepEqual(
    judge("view-store mongodb", reaching("mongodb", "view-store")),
    [],
  );
  assert.deepEqual(
    judge("view-store scaffold", reaching("postgres", "view-store")),
    [],
  );
  // MongoDB asked for, PostgreSQL built.
  assert.deepEqual(
    judge("event-store mongodb", reaching("postgres", "event-store")).length,
    1,
  );
  assert.equal(
    judge("command scaffold", reaching("mongodb", "view-store")).length,
    1,
  );
});

test("a hung entrypoint fails, though a branch was refused", () => {
  const found = judged(
    (top) => {
      write(
        top,
        "index.js",
        'export const clients = await import(process.env.NODE_ENV == "local" ? "./local.js" : "./cloud.js");\nawait new Promise(() => {});\nexport default {};\n',
      );
      write(
        top,
        "cloud.js",
        'import net from "node:net";\ntry { new net.Socket().connect(1, "db.test"); } catch {}\nexport default 1;\n',
      );
    },
    { fixture: 0 },
  );
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^fixture: import fail: /);
});

// The fixture with a unit-test step that runs `test`.
const testing = (test) => (top) => {
  write(
    top,
    "package.json",
    JSON.stringify({
      ...JSON.parse(fixture["package.json"]),
      scripts: { "test:unit": "node test/unit/route.js" },
    }),
  );
  write(
    top,
    "build.yaml",
    "steps:\n  - entrypoint: npm\n    args: [run, test:unit]\n",
  );
  write(top, "test/unit/route.js", test);
};

test("the build's own unit-test step must pass, with the network denied", () => {
  assert.deepEqual(judged(testing(fixture["test/unit/route.js"])), []);
  for (const test of [
    'throw new Error("a broken generated test");\n',
    'import net from "node:net";\nnew net.Socket().connect(1, "db.test");\n',
  ]) {
    const found = judged(testing(test));
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0], /^fixture: npm run test:unit fail \(1\)/);
  }
});

test("an extensionless module in the build or a @blossm package fails", () => {
  const found = judged((top) => {
    const at = "node_modules/@blossm/beta";
    write(
      top,
      `${at}/package.json`,
      fixture[`${at}/package.json`].replace('"index.js"', '"index"'),
    );
    write(top, `${at}/index`, fixture[`${at}/index.js`]);
  });
  assert(
    found.includes(
      "fixture: unwalkable node_modules/@blossm/alpha/index.js: @blossm/beta",
    ),
    found.join("\n"),
  );
});

test("a package reached by relative path or alias is judged by its owner", () => {
  const undeclared = (spelled, imports) =>
    judged((top) => {
      const at = "node_modules/@blossm/alpha";
      write(
        top,
        `${at}/package.json`,
        JSON.stringify({
          name: "@blossm/alpha",
          version: "1.0.0",
          type: "module",
          main: "index.js",
          ...(imports && { imports }),
        }),
      );
      write(
        top,
        `${at}/index.js`,
        `import beta from "${spelled}";\nexport default beta;\n`,
      );
    });
  for (const [spelled, imports] of [
    ["../beta/index.js"],
    ["#beta", { "#beta": "@blossm/beta" }],
  ])
    assert.deepEqual(undeclared(spelled, imports), [
      "fixture: undeclared node_modules/@blossm/alpha: @blossm/beta",
    ]);
});

test("an installed package must be the package its path names", () => {
  const found = judged((top) =>
    write(
      top,
      "node_modules/@blossm/beta/package.json",
      fixture["node_modules/@blossm/beta/package.json"].replace(
        '"@blossm/beta"',
        '"@blossm/gamma"',
      ),
    ),
  );
  assert(
    found.includes(
      "fixture: misnamed node_modules/@blossm/beta holds @blossm/gamma",
    ),
    found.join("\n"),
  );
});

test("a registry entry is from the canonical registry or the run's own", () => {
  const entry = {
    name: "@blossm/redis",
    version: "1.0.0",
    resolved: "http://127.0.0.1:1/@blossm/redis/-/redis-1.0.0.tgz#a1",
  };
  assert.deepEqual(provenance("command", entry, { mode: "registry" }), [
    `command: @blossm/redis is not from the registry but ${entry.resolved}`,
  ]);
  assert.deepEqual(
    provenance("command", entry, {
      mode: "registry",
      origin: "http://127.0.0.1:1",
    }),
    [],
  );
});

test("a lock entry must name the archive it resolved to", () => {
  const entry = {
    name: "@blossm/redis",
    version: "1.0.0",
    resolved:
      "https://registry.npmjs.org/@blossm/mongodb-database/-/mongodb-database-1.0.0.tgz",
  };
  assert.deepEqual(provenance("command", entry, { mode: "registry" }), [
    `command: @blossm/redis 1.0.0 is locked to ${entry.resolved}`,
  ]);
  assert.deepEqual(
    provenance(
      "command",
      { ...entry, resolved: "file:/run/archives/other.tgz#a1" },
      {
        mode: "candidate",
        packed: [
          { name: "@blossm/mongodb-database", file: "/run/archives/other.tgz" },
        ],
      },
    ),
    [
      "command: @blossm/redis is locked to the archive of @blossm/mongodb-database",
    ],
  );
});

test("the frozen lane takes published versions from the registry and only the release plan's from archives", async () => {
  const installs = [];
  const report = await candidateGate({ installs });
  assert.deepEqual(report.failures, []);
  assert.equal(report.consumer.source, "candidate");
  for (const [label, build] of Object.entries(report.kinds)) {
    // The manifest is untouched, the build's own frozen command is run and
    // the lock it installs from is left as it was.
    assert.equal(build.lock.presentBeforeInstall, true, label);
    assert.equal(build.lock.frozenInstall, true, label);
    assert.equal(build.lock.manifestUnchanged, true, label);
    assert.equal(build.lock.unchanged, true, label);
    assert.equal(build.lock.resolvedOnly, true, label);
    assert.equal(build.lock.releaseEntriesPreserved, true, label);
    assert.equal(build.canonicalUnchanged, true, label);
    // @blossm/connection-token's workspace archive differs: the build takes
    // the published one.
    for (const { name, from } of build.locked)
      assert.equal(
        from,
        name == "@blossm/redis" ? "archive" : "registry",
        `${label} ${name}`,
      );
  }
  // Only @blossm/redis's resolved line points at its archive.
  for (const { args, lock } of installs) {
    assert.deepEqual(args, [
      "ci",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    ]);
    const local = lock.split("\n").filter((line) => line.includes("file:"));
    assert.equal(
      local.length,
      lock.includes('"node_modules/@blossm/redis"') ? 1 : 0,
    );
    for (const line of local)
      assert.equal(line, '      "resolved": "file:/bundle/@blossm/redis.tgz",');
  }
  assert(installs.some(({ lock }) => lock.includes("redis.tgz")));
});

test("the frozen lane fails a lock npm changes, and every source it cannot account for", async () => {
  const { failures: found } = await candidateGate({ mutate: true });
  assert(
    found.some((line) => line.endsWith(": lock unchanged is false")),
    found.join("\n"),
  );
  const unplanned = await check(
    "candidate",
    { version: "0.0.0-test" },
    standIns({ mode: "candidate" }),
  );
  assert(
    unplanned.failures.some((line) =>
      line.endsWith(
        "@blossm/redis@1.0.0 is neither published nor in the release plan",
      ),
    ),
    unplanned.failures.join("\n"),
  );
});

test("each locked @blossm entry is one source, or fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "classify-"));
  try {
    const lockfile = join(dir, "package-lock.json");
    writeFileSync(
      lockfile,
      registryLock([
        { name: "@blossm/same", integrity: "sha512-a" },
        { name: "@blossm/retried", integrity: "sha512-a" },
        { name: "@blossm/collides", integrity: "sha512-b" },
        { name: "@blossm/differs", integrity: "sha512-b" },
        { name: "@blossm/candidate", integrity: "sha512-c" },
        { name: "@blossm/unplanned", integrity: "sha512-c" },
        { name: "@blossm/repacked", integrity: "sha512-c" },
        { name: "@blossm/missing", integrity: "sha512-c" },
        { name: "express" },
      ]),
    );
    const published = ["same", "retried", "collides", "differs"];
    const { found, sources } = await classify("build", lockfile, {
      plan: ["retried", "collides", "candidate", "repacked", "missing"].map(
        (name) => `@blossm/${name}@1.0.0`,
      ),
      archives: ["candidate", "repacked", "retried"].map((name) => ({
        name: `@blossm/${name}`,
        version: "1.0.0",
        file: `/archives/${name}.tgz`,
        integrity: name == "repacked" ? "sha512-other" : "sha512-c",
      })),
      published: async (name) =>
        published.includes(name.split("/")[1]) ? "sha512-a" : null,
    });
    assert.deepEqual(Object.fromEntries(sources), {
      "@blossm/same@1.0.0": { from: "registry" },
      "@blossm/retried@1.0.0": { from: "registry" },
      "@blossm/candidate@1.0.0": {
        from: "archive",
        file: "/archives/candidate.tgz",
      },
    });
    assert.deepEqual(found, [
      "build: @blossm/collides@1.0.0 is in the release plan but already published with sha512-a, not the locked sha512-b",
      "build: @blossm/differs@1.0.0 is locked with sha512-b, not the published sha512-a",
      "build: @blossm/unplanned@1.0.0 is neither published nor in the release plan",
      "build: @blossm/repacked@1.0.0 is locked with sha512-c, not its archive's sha512-other",
      "build: @blossm/missing@1.0.0 has no archive in this run",
    ]);
    // The execution copy changes the candidate's resolved line alone.
    const { text: execution, changed } = transport(lockfile, sources);
    assert.equal(changed, 1);
    const canonical = readFileSync(lockfile, "utf8");
    assert(resolvedOnly(canonical, execution, 1));
    assert(!resolvedOnly(canonical, execution, 0));
    assert(!resolvedOnly(canonical, `${execution}x`, 1));
    assert.match(execution, /"resolved": "file:\/archives\/candidate\.tgz"/);
    // Read through another registry, every other entry is at its origin.
    const origin = "http://127.0.0.1:1";
    const moved = transport(lockfile, sources, origin);
    assert.equal(moved.changed, 9);
    assert(resolvedOnly(canonical, moved.text, 9, origin));
    assert(!resolvedOnly(canonical, moved.text, 9));
    assert.match(
      moved.text,
      /"resolved": "http:\/\/127\.0\.0\.1:1\/@blossm\/same\//,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the overlay installs every build over the workspace's archives and leaves the generated build as it was", async () => {
  const overlays = [];
  const report = await candidateGate({ overlays });
  assert.deepEqual(report.failures, []);
  assert.equal(
    Object.keys(report.overlay.kinds).length,
    Object.keys(report.kinds).length,
  );
  assert.match(report.overlay.proves, /not the committed locks/);
  for (const [label, build] of Object.entries(report.overlay.kinds)) {
    assert.equal(build.canonicalUnchanged, true, label);
    for (const { name, from } of build.locked)
      assert.equal(from, "archive", `${label} ${name}`);
  }
  assert(overlays.every((given) => given["@blossm/redis"]));
  // A lane that changed the generated build fails.
  const touched = await candidateGate({ touchCanonical: true });
  assert(
    touched.failures.some((line) =>
      /^overlay .*: the generated build was changed$/.test(line),
    ),
    touched.failures.join("\n"),
  );
});

test("each build's HTTP stand-in is installed from its lock as its image does, in both lanes", async () => {
  const standIns = [];
  const report = await candidateGate({ standIns });
  assert.deepEqual(report.failures, []);
  for (const build of Object.values(report.kinds))
    assert.deepEqual(build.httpDependencyLock, {
      frozenInstall: true,
      resolvedOnly: true,
      unchanged: true,
    });
  const builds = Object.keys(report.kinds).length;
  assert.equal(standIns.length, 2 * builds);
  assert.deepEqual(
    [...new Set(standIns.map(({ args }) => args.join(" ")))].sort(),
    [
      "ci --omit=dev --ignore-scripts --no-audit --no-fund",
      "install --omit=dev --ignore-scripts --no-audit --no-fund",
    ],
  );
  // A lock npm cannot install from fails the gate.
  await assert.rejects(candidateGate({ badHttp: true }), /Integrity check/);
});

test("a bundle whose archive this checkout does not pack again is refused", () =>
  assert.rejects(
    check(
      "candidate",
      {
        version: "0.0.0-test",
        bundle: {
          ...bundle,
          records: [{ ...bundle.records[0], integrity: "sha512-other" }],
        },
      },
      standIns({ mode: "candidate" }),
    ),
    /@blossm\/redis@1\.0\.0: the bundle's archive is not what this checkout packs/,
  ));

test("a bundled package outside the candidates is gated on its own archive", async () => {
  const outside = {
    name: "@blossm/outside",
    version: "1.0.0",
    file: "@blossm/outside.tgz",
    integrity: "sha512-outside",
  };
  const gated = (broken) =>
    check(
      "candidate",
      {
        version: "0.0.0-test",
        bundle: { ...bundle, records: [...bundle.records, outside] },
      },
      standIns({ ...broken, mode: "candidate" }),
    );
  const sound = await gated({});
  assert.deepEqual(sound.failures, [], sound.failures.join("\n"));
  assert.deepEqual(sound.bundled["@blossm/outside@1.0.0"].reached, {
    "@blossm/outside": "1.0.0",
  });
  // A program that needs its own environment to load is judged, not run.
  assert.deepEqual((await gated({ program: true })).failures, []);
  const lost = await gated({ brokenArchive: true });
  assert(
    lost.failures.some((line) =>
      line.startsWith("bundled @blossm/outside@1.0.0: unresolved "),
    ),
    lost.failures.join("\n"),
  );
});

test("a bundle record no gate covers fails", () => {
  assert.deepEqual(
    failures({
      bundle: ["@blossm/redis@1.0.0", "@blossm/lost@1.0.0"],
      archives: [{ name: "@blossm/redis", version: "1.0.0" }],
      bundled: {},
      kinds: {},
    }),
    ["bundle: no gate covers @blossm/lost@1.0.0"],
  );
});
