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
  contractSays,
  expectedMatrix,
  failures,
  inspectBuild,
  judgeProjectRun,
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
    matrix((m) => m.starters.splice(m.starters.indexOf("command-gateway"), 1))
      .length,
    1,
  );
  assert.equal(matrix((m) => (m.mongodb = ["event-store"])).length, 1);
});

const published = "sha512-published";
const registryCli = {
  name: "@blossm/cli",
  version: "1.0.0",
  resolved: "https://registry.yarnpkg.com/@blossm/cli/-/cli-1.0.0.tgz#a1",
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
      packed: ["/run/archives/blossm-cli-1.0.0.tgz"],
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
      'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst name = "./x.cjs";\nexport default require(name);\n',
      "require(name)",
    ],
  ])
    assert.deepEqual(
      judged((top) => {
        write(top, "index.js", source);
        write(top, "x.cjs", "module.exports = 1;\n");
      }),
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
    "fixture: unjudged index.js: optionalImport(new URL(name, import.meta.url))",
  ]);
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
import { promises, Resolver } from "node:dns";
for (const look of [
  () => dns.lookup("db.test", () => {}),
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
  assert.deepEqual(judged(lookups, { fixture: 4 }), []);
  assert.deepEqual(judged(lookups), [
    "fixture: its start reached for the network 4 times, not the 0 recorded",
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
