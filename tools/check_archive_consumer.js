// The archive-consumer gate: installs the @blossm CLI from its archives into
// a consumer outside this workspace and proves what an operator's install
// and every generated build get from them.
//
//   node tools/check_archive_consumer.js registry [--version <v>] [--report <file>]
//   node tools/check_archive_consumer.js candidate [--report <file>]
//
// Registry mode fetches the published @blossm/cli (by default the version
// this checkout's manifest names) and lets Yarn fetch everything else from
// the registry. Candidate mode packs this checkout's closure with npm and
// points every @blossm package at those archives.
//
// Each run has its own temporary root, an empty home, its own npm and Yarn
// caches and an environment built from nothing: no credential variable
// reaches it. Its PATH holds only Node, Yarn Classic and a recording
// `gcloud` that answers from the CLI's project stand-in and copies a
// submitted build instead of sending it. Nothing reaches a cloud provider.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import yaml from "yaml";
import { denyNetwork } from "./import_only.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const self = fileURLToPath(import.meta.url);
const cliDir = join(root, "packages/cli/blossm");
const standInUrl = pathToFileURL(
  join(cliDir, "test/project_setup_stand_in.js"),
);
const node = process.execPath;
const npmCli = join(dirname(node), "../lib/node_modules/npm/bin/npm-cli.js");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha512 = (file) =>
  `sha512-${createHash("sha512").update(readFileSync(file)).digest("base64")}`;

// The ten kinds as the CLI names them. Each is generated from the template
// `blossm <kind> init` scaffolds, under services/gate/. The starters
// `blossm init` writes come from templates of their own, and are generated
// too: these are where the satellite's are.
export const kinds = [
  "command",
  "fact",
  "projection",
  "job",
  "view-composite",
  "command-gateway",
  "fact-gateway",
  "view-gateway",
  "event-store",
  "view-store",
];
const starters = {
  command: "services/animals/domains/bird/commands/chirp",
  projection: "views/stores/dashboard/projection",
  "command-gateway": "services/animals/domains/bird/command_gateway",
  "view-gateway": "views/view_gateway",
  "event-store": "services/animals/domains/bird/event_store",
  "view-store": "views/stores/dashboard/view_store",
};

// How many outbound connections a build's start attempts as it is
// imported, each refused: its database, or the metadata server for a
// token. Any other count fails, zero included: a start that stops reaching
// for its database has lost something, and a new reach is to be looked at.
export const expectedRefusals = {
  "command-gateway scaffold": 3,
  "command-gateway starter": 3,
  "event-store scaffold": 1,
  "event-store starter": 1,
  "view-store scaffold": 1,
  "view-store starter": 1,
};

// The package a bare specifier names.
export const packageOf = (specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
const builtin = (specifier) =>
  specifier.startsWith("node:") ||
  builtinModules.includes(packageOf(specifier));
const bare = (specifier) =>
  !/^(\.|\/|#|[a-z]+:)/.test(specifier) && !builtin(specifier);

// The specifiers a module names: each literal, and both targets of an
// import that chooses between two literals, as a store chooses its local or
// cloud clients. Both are judged, whichever one a run would load.
// ponytail: regular expressions, not a parser; an import inside a comment
// is caught as named. A parser if that ever hides a missing file.
const ternary =
  /\bimport\s*\(\s*[^?,()]*\?\s*["']([^"'\n]+)["']\s*:\s*["']([^"'\n]+)["']\s*\)/g;
const specifierPatterns = [
  /\bimport\s*(?:[\w*${}\s,]+?\s*from\s*)?["']([^"'\n]+)["']/g,
  /\bexport\s*(?:\*(?:\s*as\s+\w+)?|\{[^}]*\})\s*from\s*["']([^"'\n]+)["']/g,
  /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
  ternary,
  /\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/g,
];
export const specifiers = (source) => [
  ...new Set(
    specifierPatterns.flatMap((pattern) =>
      [...source.matchAll(pattern)].flatMap((match) =>
        match.slice(1).filter(Boolean),
      ),
    ),
  ),
];
// A procedure's optional files, each named by a literal
// `new URL("./<file>", import.meta.url)`: judged where present, since an
// absent one is a hook the procedure does not use.
export const optionalFiles = (source) => [
  ...new Set(
    [
      ...source.matchAll(
        /\bnew URL\(\s*["']([^"'\n]+\.js)["']\s*,\s*import\.meta\.url\s*\)/g,
      ),
    ].map(([, file]) => file),
  ),
];

// The imports whose target no literal names, which nothing here can judge:
// each fails the gate until it is written as one of the forms above. The
// two that load an optional file are judged through the literal URL that
// names it: the shared loader, given it by every caller, and a test that
// names its own.
const optionalLoader = (file, source, argument) =>
  (basename(file) == "optional_import.js" && argument == "url") ||
  (argument == "filename.href" &&
    /\bconst filename = new URL\(\s*["'][^"'\n]+["']\s*,\s*import\.meta\.url\s*\)/.test(
      source,
    ));
export const computed = (source, file = "") => {
  const chosen = new Set(
    [...source.matchAll(ternary)].map(({ index }) => index),
  );
  return [...source.matchAll(/\bimport\s*\(\s*(?!["'])([^)]*)\)/g)]
    .filter(({ index }) => !chosen.has(index))
    .filter(([, argument]) => !optionalLoader(file, source, argument.trim()))
    .map(({ index }) =>
      source.slice(index, source.indexOf("\n", index)).trim(),
    );
};

// The manifest that owns a file: the nearest one with a name, or the build
// itself, whose generated manifest has none.
const ownerOf = (file, top) => {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest) && (dir == top || readJson(manifest).name))
      return { dir, manifest: readJson(manifest) };
    assert.notEqual(dir, dirname(dir), `${file} has no owning manifest`);
  }
};
const declared = (manifest) => ({
  ...manifest.dependencies,
  ...manifest.optionalDependencies,
  ...manifest.peerDependencies,
});

// Run in the build's own environment with --experimental-import-meta-resolve:
// what the build runs, its entrypoint and every file of the directories its
// Mocha scripts run, and every @blossm module they reach, read for what it
// names; each specifier resolved from the file that names it. Third-party
// packages are resolved but not walked.
const resolveGraph = (top) => {
  const manifest = readJson(join(top, "package.json"));
  const generated = [
    join(top, manifest.main),
    ...Object.values(manifest.scripts)
      .flatMap((script) => [...script.matchAll(/mocha --recursive (\S+)/g)])
      .map(([, dir]) => join(top, dir))
      .filter(existsSync)
      .flatMap((dir) =>
        readdirSync(dir, { recursive: true })
          .filter((file) => /\.(m|c)?js$/.test(file))
          .map((file) => join(dir, file)),
      ),
  ];
  const queue = [...generated];
  const seen = new Set(queue);
  const edges = [];
  while (queue.length) {
    const file = queue.shift();
    const source = readFileSync(file, "utf8");
    for (const call of computed(source, file))
      edges.push({ file, computed: call });
    for (const optional of optionalFiles(source)) {
      const resolved = fileURLToPath(new URL(optional, pathToFileURL(file)));
      if (!existsSync(resolved)) continue;
      edges.push({ file, specifier: optional, resolved, error: null });
      if (!seen.has(resolved)) {
        seen.add(resolved);
        queue.push(resolved);
      }
    }
    for (const specifier of specifiers(source)) {
      if (builtin(specifier)) continue;
      let resolved = null;
      let error = null;
      try {
        resolved = fileURLToPath(
          import.meta.resolve(specifier, pathToFileURL(file).href),
        );
      } catch (e) {
        error = e.code || e.message;
      }
      if (resolved && !existsSync(resolved)) {
        error = "ERR_MODULE_NOT_FOUND";
        resolved = null;
      }
      edges.push({ file, specifier, resolved, error });
      const inPackage = resolved?.split(`${sep}node_modules${sep}`).at(-1);
      const walked =
        resolved &&
        /\.(m|c)?js$/.test(resolved) &&
        (inPackage == resolved || inPackage.startsWith(`@blossm${sep}`));
      if (walked && !seen.has(resolved)) {
        seen.add(resolved);
        queue.push(resolved);
      }
    }
  }
  // What the build holds but never runs: a template file another kind
  // imports. Its unresolved imports are named, and fail nothing.
  const unused = readdirSync(top, { recursive: true })
    .filter(
      (file) =>
        /\.(m|c)?js$/.test(file) && !file.split(sep).includes("node_modules"),
    )
    .map((file) => join(top, file))
    .filter((file) => !seen.has(file))
    .flatMap((file) =>
      specifiers(readFileSync(file, "utf8"))
        .filter((specifier) => !builtin(specifier))
        .filter((specifier) => {
          try {
            return !existsSync(
              fileURLToPath(
                import.meta.resolve(specifier, pathToFileURL(file).href),
              ),
            );
          } catch {
            return true;
          }
        })
        .map((specifier) => `${relative(top, file)}: ${specifier}`),
    );
  return { roots: generated.length, edges, unused };
};

// What is wrong with a build, from its resolved graph: what does not
// resolve, what is imported without being declared by the module's own
// manifest, and any @blossm package that is not an ordinary file in the
// build's own node_modules.
export const judgeGraph = (top, { edges }) => {
  const modules = join(top, "node_modules") + sep;
  const unresolved = [];
  const undeclared = [];
  const outside = [];
  const unjudged = [];
  const reached = new Map();
  for (const { file, specifier, resolved, error, computed } of edges) {
    const at = relative(top, file);
    if (computed) {
      unjudged.push(`${at}: ${computed}`);
      continue;
    }
    if (!resolved) {
      unresolved.push(`${at}: ${specifier} (${error})`);
      continue;
    }
    if (!bare(specifier)) continue;
    const name = packageOf(specifier);
    const owner = ownerOf(file, top);
    // The generated manifest's declarations are the generator's to prove,
    // by its own tests; here only installed packages are held to theirs.
    if (
      owner.manifest.name &&
      name != owner.manifest.name &&
      !(name in declared(owner.manifest))
    )
      undeclared.push(`${relative(top, owner.dir)}: ${name}`);
    if (!name.startsWith("@blossm/")) continue;
    const dir = ownerOf(resolved, top).dir;
    if (!resolved.startsWith(modules) || realpathSync(resolved) != resolved)
      outside.push(`${name} from ${at}`);
    else reached.set(name, readJson(join(dir, "package.json")).version);
  }
  return {
    unresolved: [...new Set(unresolved)].sort(),
    undeclared: [...new Set(undeclared)].sort(),
    outside: [...new Set(outside)].sort(),
    unjudged: [...new Set(unjudged)].sort(),
    reached: Object.fromEntries([...reached].sort()),
  };
};

// A generated service starts as it is imported, and a start may reach for
// its database or the metadata server: each attempt is refused and counted.
// The import proves its whole module graph loads; an error that is not a
// refused connection fails it. A start left waiting on a refused connection
// ends with its top-level await unsettled, which is no failure of the
// graph.
const importBuild = `${denyNetwork}
const isRefusal = (error) =>
  refusals.has(error) ||
  refusals.has(error?.cause) ||
  (error?.errors ?? []).some((each) => refusals.has(each));
const refused = (error) => {
  if (!isRefusal(error)) {
    console.error(error);
    process.exit(1);
  }
};
process.on("uncaughtException", refused);
process.on("unhandledRejection", refused);
process.on("exit", (code) => {
  if (code != 13 || !connections) return;
  console.log(JSON.stringify({ refused: connections }));
  process.exitCode = 0;
});
try {
  const entry = await import(process.argv[1]);
  assert(Object.keys(entry).length > 0, "The entrypoint exports nothing.");
} catch (error) {
  refused(error);
}
await new Promise(setImmediate);
console.log(JSON.stringify({ refused: connections }));
process.exit(0);
`;

// The whole of a build's inspection in its own process: resolution needs
// the flag, and the import needs a process that can be left listening.
export const inspectBuild = (given, env, local) => {
  const top = realpathSync(given);
  const resolved = spawnSync(
    node,
    ["--experimental-import-meta-resolve", self, "resolve", top],
    { env, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  assert.equal(resolved.status, 0, resolved.stderr);
  const graph = JSON.parse(resolved.stdout);
  const imported = spawnSync(
    node,
    [
      "--input-type=module",
      "-e",
      importBuild,
      pathToFileURL(join(top, readJson(join(top, "package.json")).main)).href,
    ],
    {
      cwd: top,
      env: { ...env, ...local, NODE_ENV: "local", PORT: "0" },
      encoding: "utf8",
      timeout: 60000,
    },
  );
  return {
    roots: graph.roots,
    unused: graph.unused,
    ...judgeGraph(top, graph),
    imported:
      imported.status === 0
        ? "pass"
        : `fail: ${imported.stderr.trim().split("\n").slice(0, 3).join(" ")}`,
    refused:
      imported.status === 0
        ? JSON.parse(imported.stdout.trim().split("\n").at(-1)).refused
        : null,
  };
};

const run = (command, args, options) => {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    ...options,
  });
  assert.ifError(result.error);
  return result;
};
const ok = (result, what) => {
  assert.equal(
    result.status,
    0,
    `${what} failed (${result.status}):\n${result.stdout}\n${result.stderr}`,
  );
  return result;
};

// The temporary root, its PATH and its environment.
const sandbox = () => {
  const top = mkdtempSync(join(realpathSync(tmpdir()), "blossm-archives-"));
  const at = Object.fromEntries(
    ["home", "bin", "archives", "consumer", "builds", "tmp", "workspaces"].map(
      (name) => [name, join(top, name)],
    ),
  );
  for (const dir of Object.values(at)) mkdirSync(dir);
  const env = {
    PATH: at.bin,
    HOME: at.home,
    TMPDIR: at.tmp,
    npm_config_cache: join(top, "npm-cache"),
    npm_config_userconfig: join(at.home, ".npmrc"),
    npm_config_update_notifier: "false",
    npm_config_fund: "false",
    npm_config_audit: "false",
    YARN_CACHE_FOLDER: join(top, "yarn-cache"),
    YARN_ENABLE_TELEMETRY: "0",
    STAND_IN_STATE: join(top, "project.json"),
    STAND_IN_ASKED: join(top, "asked"),
    STAND_IN_WRONG: join(top, "wrong"),
  };
  writeFileSync(env.STAND_IN_ASKED, "");
  writeFileSync(env.STAND_IN_WRONG, "");
  return { top, at, env };
};

const npm = ({ env }, args, cwd) =>
  ok(run(node, [npmCli, ...args], { cwd, env }), `npm ${args.join(" ")}`);

// Node, Yarn Classic at the version the workspace names, and `gcloud`.
const tools = (box) => {
  const { at } = box;
  symlinkSync(node, join(at.bin, "node"));
  const version = readJson(join(root, "package.json")).packageManager.replace(
    /^yarn@/,
    "",
  );
  const [packed] = JSON.parse(
    npm(box, ["pack", `yarn@${version}`, "--json"], at.archives).stdout,
  );
  const yarnDir = join(box.top, "yarn");
  mkdirSync(yarnDir);
  ok(
    run("tar", ["-xzf", join(at.archives, packed.filename), "-C", yarnDir]),
    "unpacking Yarn",
  );
  writeFileSync(
    join(at.bin, "yarn"),
    `#!/bin/sh\nexec "${node}" "${join(yarnDir, "package/bin/yarn.js")}" "$@"\n`,
    { mode: 0o755 },
  );
  // As the CLI's own command-line tests stand in for gcloud: the project
  // stand-in as a program, keeping the project in a file and writing down
  // what it is asked. A submitted build is copied to BUILD_CAPTURE and
  // reported as sent.
  writeFileSync(
    join(at.bin, "gcloud"),
    `#!${node}
(async () => {
  const fs = require("node:fs");
  const args = process.argv.slice(2);
  fs.appendFileSync(process.env.STAND_IN_ASKED, args.join(" ") + "\\n");
  if (args.slice(0, 3).join(" ") == "beta builds submit") {
    if (!process.env.BUILD_CAPTURE) throw new Error("No capture named.");
    fs.cpSync(".", process.env.BUILD_CAPTURE, { recursive: true });
    return;
  }
  const { gcloud } = await import(${JSON.stringify(standInUrl.href)});
  for await (const typed of process.stdin) void typed;
  const kept = process.env.STAND_IN_STATE;
  const state = JSON.parse(fs.readFileSync(kept, "utf8"));
  try {
    process.stdout.write(await gcloud(state, { ordered: false }).run(args));
    fs.writeFileSync(kept, JSON.stringify(state));
  } catch (error) {
    fs.writeFileSync(kept, JSON.stringify(state));
    if (/asked wrongly/.test(error.message))
      fs.appendFileSync(process.env.STAND_IN_WRONG, args.join(" ") + "\\n");
    process.stderr.write(\`ERROR: \${error.stderr ?? error.message}\\n\`);
    process.exitCode = 1;
  }
})();
`,
    { mode: 0o755 },
  );
  return version;
};

const yarn = ({ env }, args, cwd) =>
  ok(run(join(env.PATH, "yarn"), args, { cwd, env }), `yarn ${args.join(" ")}`);

// Every file of the checkout's source, as path, size and modification
// time: read from the filesystem, since a CI source snapshot has no Git.
const sourceFiles = (dir = root) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return [".git", ".nx", "node_modules"].includes(entry.name)
        ? []
        : sourceFiles(path);
    const { size, mtimeMs } = statSync(path);
    return [`${relative(root, path)} ${size} ${mtimeMs}`];
  });

// Every named package of the workspace, by name.
export const workspacePackages = () =>
  new Map(
    sourceFiles(join(root, "packages"))
      .map((line) => line.split(" ")[0])
      .filter((file) => basename(file) == "package.json")
      .map((file) => ({
        dir: join(root, dirname(file)),
        manifest: readJson(join(root, file)),
      }))
      .filter(({ manifest }) => manifest.name)
      .map((found) => [found.manifest.name, found]),
  );

// Candidate mode's closure: the CLI's runtime dependencies and every
// generated base manifest's, followed through the workspace manifests.
const closure = () => {
  const local = workspacePackages();
  const bases = globSync("**/deploy/src/base_config.json", {
    cwd: join(cliDir, "src"),
  }).map((file) => readJson(join(cliDir, "src", file)));
  const names = new Set(["@blossm/cli"]);
  const queue = [
    "@blossm/cli",
    ...bases.flatMap((base) =>
      Object.keys({ ...base.dependencies, ...base.devDependencies }),
    ),
  ];
  while (queue.length) {
    const name = queue.shift();
    if (!name.startsWith("@blossm/")) continue;
    names.add(name);
    const found = local.get(name);
    assert(found, `${name} has no workspace source`);
    for (const dependency of Object.keys({
      ...found.manifest.dependencies,
      ...found.manifest.optionalDependencies,
    }))
      if (!names.has(dependency)) queue.push(dependency);
  }
  return [...names].sort().map((name) => ({ name, ...local.get(name) }));
};

// Packs the closure into the archives directory, refusing a pack that
// changes the checkout.
const packCandidates = (box) => {
  const before = sourceFiles().sort().join("\n");
  const packages = closure();
  const packed = JSON.parse(
    npm(
      box,
      [
        "pack",
        ...packages.map(({ dir }) => dir),
        "--json",
        "--pack-destination",
        box.at.archives,
      ],
      box.at.archives,
    ).stdout,
  );
  assert.equal(
    sourceFiles().sort().join("\n"),
    before,
    "Packing changed the checkout.",
  );
  return packed.map(({ name, version, filename, entryCount, integrity }) => {
    const file = join(box.at.archives, filename);
    assert.equal(sha512(file), integrity, `${name}: packed integrity`);
    return { name, version, file, files: entryCount, integrity };
  });
};

// Yarn's resolutions, pointing each candidate at its archive.
const resolutions = (archives) =>
  Object.fromEntries(
    archives.map(({ name, file }) => [`**/${name}`, `file:${file}`]),
  );

// Every @blossm entry of a Yarn lockfile, with what it resolved to.
export const lockedBlossm = (lockfile) =>
  readFileSync(lockfile, "utf8")
    .split(/\n\n/)
    .filter((block) => /^"?@blossm\//m.test(block))
    .map((block) => {
      const resolved = block.match(/^\s+resolved "([^"]+)"/m)?.[1];
      // Yarn writes a local archive relative to the lockfile.
      const local = resolved?.match(/^file:([^#]+)(#.*)?$/);
      return {
        name: packageOf(block.match(/^"?(@blossm\/[^@"\s]+)/m)[1]),
        version: block.match(/^\s+version "([^"]+)"/m)?.[1],
        resolved: local
          ? `file:${resolve(dirname(lockfile), local[1])}${local[2] ?? ""}`
          : resolved,
        integrity: block.match(/^\s+integrity (\S+)/m)?.[1] ?? null,
      };
    });

// The consumer an operator would have: the CLI installed outside any
// workspace with install scripts off, from its archive or, in registry
// mode, through Yarn's own registry path by its exact version.
const installConsumer = (box, cli, overrides) => {
  const consumer = box.at.consumer;
  writeFileSync(
    join(consumer, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: { "@blossm/cli": cli },
      ...(overrides && { resolutions: overrides }),
    }),
  );
  yarn(box, ["install", "--ignore-scripts", "--non-interactive"], consumer);
  const installed = join(consumer, "node_modules/@blossm/cli");
  const bin = join(consumer, "node_modules/.bin/blossm");
  for (const file of [installed, join(installed, "package.json")])
    assert.equal(realpathSync(file), file, `${file} is not an ordinary file`);
  assert.equal(
    realpathSync(bin),
    join(installed, "bin/blossm"),
    "The blossm binary resolves outside the installed CLI.",
  );
  for (const name of readdirSync(join(consumer, "node_modules/@blossm"))) {
    const dir = join(consumer, "node_modules/@blossm", name);
    assert.equal(realpathSync(dir), dir, `@blossm/${name} is a link`);
  }
  return { installed, bin };
};

// `blossm` as the operator runs it, from inside the sandbox.
const blossm = (box, bin, cwd, args, extra = {}) =>
  run(node, [bin, ...args], { cwd, env: { ...box.env, ...extra } });

const initProfiles = async (box, consumer) => {
  const stand = {
    ...(await import(new URL("project_check_stand_in.js", standInUrl).href)),
    ...(await import(standInUrl.href)),
  };
  // The core's registry where the stand-in keeps it; the init fixture names
  // the same project in the network's own region.
  const coreRegistry = `${stand.CORE_R}-docker.pkg.dev/${stand.CORE}/blossm`;
  const fixtureRegistry = `${stand.R}-docker.pkg.dev/${stand.CORE}/blossm`;
  const profiles = {
    core: ["--network", "example.test", "--kind", "core"],
    satellite: [
      ...["--network", "satellite.test", "--kind", "satellite"],
      ...["--core-network", "core.test", "--core-registry", coreRegistry],
    ],
  };
  const results = {};
  for (const [kind, flags] of Object.entries(profiles)) {
    const result = blossm(box, consumer.bin, box.at.workspaces, [
      ...["init", kind, ...flags],
      ...["--project", stand.P, "--region", stand.R],
      ...["--environment-prefix", "development."],
    ]);
    ok(result, `blossm init ${kind}`);
    const dir = join(box.at.workspaces, kind);
    // The current profile, as the installed CLI's own init fixture has it.
    assert.equal(
      readFileSync(join(dir, "config.yaml"), "utf8"),
      readFileSync(
        join(consumer.installed, "test/fixtures/init", kind, "config.yaml"),
        "utf8",
      ).replaceAll(fixtureRegistry, coreRegistry),
      `${kind}: config.yaml is not the current profile`,
    );
    const procedures = readdirSync(dir, { recursive: true }).filter(
      (file) => basename(file) == "blossm.yaml",
    );
    for (const file of procedures)
      assert.match(
        readFileSync(join(dir, file), "utf8"),
        /\nruntimeServiceAccounts:\n {2}development: [a-z0-9-]+@example-network-development\.iam\.gserviceaccount\.com\n$/,
        `${kind}: ${file} names no runtime identity of its own`,
      );
    results[kind] = { procedures: procedures.length };
  }
  return { stand, profiles: results };
};

// Project check and setup --plan for each profile, against the stand-in
// project as its owner hands it over; neither may change it.
const checkAndPlan = (box, consumer, stand, results) => {
  writeFileSync(
    box.env.STAND_IN_STATE,
    JSON.stringify(stand.attachable(stand.made())),
  );
  const named = [
    ...["-e", "development", "--account", stand.OPERATOR],
    ...["--parent", stand.PARENT, "--billing-account", stand.BILLING],
  ];
  for (const kind of Object.keys(results)) {
    const cwd = join(box.at.workspaces, kind);
    const target = ["--for", starters["event-store"]];
    const before = readFileSync(box.env.STAND_IN_STATE, "utf8");
    const check = blossm(box, consumer.bin, cwd, [
      "project",
      "check",
      ...target,
      ...named,
    ]);
    const plan = blossm(box, consumer.bin, cwd, [
      ...["project", "setup", ...target, ...named],
      ...["--project", stand.P, "--plan"],
    ]);
    for (const [what, result] of [
      ["check", check],
      ["setup --plan", plan],
    ]) {
      // A project as its owner hands it over is not ready, and says so.
      assert.equal(
        result.status,
        1,
        `${kind}: project ${what} exited ${result.status}:\n${result.stdout}\n${result.stderr}`,
      );
      assert.equal(
        readFileSync(box.env.STAND_IN_WRONG, "utf8"),
        "",
        `${kind}: project ${what} asked the stand-in what it does not know`,
      );
    }
    assert.equal(
      readFileSync(box.env.STAND_IN_STATE, "utf8"),
      before,
      `${kind}: a read changed the project`,
    );
    Object.assign(results[kind], {
      check: check.status,
      plan: plan.status,
    });
  }
};

// Fills in what init leaves for the operator in the satellite, and
// scaffolds every kind: the builds to generate.
const prepareSatellite = (box, consumer, stand) => {
  const dir = join(box.at.workspaces, "satellite");
  const file = join(dir, "config.yaml");
  const filled = readFileSync(file, "utf8")
    .replace(/(\n {6}computeUrlIds:\n {8}development:)\n/, `$1 ${stand.N}\n`)
    .replace(/(\n {8}root:)\n/, "$1 some-root\n");
  assert.equal(
    filled.length - readFileSync(file, "utf8").length,
    ` ${stand.N} some-root`.length,
    "The satellite's two placeholders were not filled.",
  );
  writeFileSync(file, filled);
  // The scaffolds in a workspace of their own, under the same config.yaml:
  // beside the starters, two event stores would answer for one domain.
  const gate = join(box.at.workspaces, "scaffolds/services/gate");
  mkdirSync(gate, { recursive: true });
  cpSync(file, join(box.at.workspaces, "scaffolds/config.yaml"));
  const builds = [];
  for (const kind of kinds) {
    const name = kind.replace("-", "_");
    ok(
      blossm(box, consumer.bin, gate, [kind, "init", name]),
      `blossm ${kind} init`,
    );
    builds.push({ label: `${kind} scaffold`, kind, at: join(gate, name) });
  }
  for (const [kind, at] of Object.entries(starters))
    builds.push({ label: `${kind} starter`, kind, at: join(dir, at) });
  return builds;
};

// Generates each kind through the deploy dry run, installs it as its build
// does and inspects it.
const generate = (box, consumer, builds, overrides) => {
  const contract = join(
    box.at.consumer,
    "node_modules/@blossm/gcp-project-contract/index.js",
  );
  return import(pathToFileURL(contract).href).then(
    ({ serviceNetwork, gateways }) => {
      const results = {};
      for (const { label, kind, at } of builds) {
        const capture = join(box.top, "capture", label);
        const result = blossm(
          box,
          consumer.bin,
          at,
          [kind, "deploy", "--dry-run"],
          { BUILD_CAPTURE: capture },
        );
        ok(result, `blossm ${kind} deploy --dry-run (${label})`);
        assert(existsSync(join(capture, "build.yaml")), `${label}: no build`);
        const files = readdirSync(capture, { recursive: true }).filter((file) =>
          statSync(join(capture, file)).isFile(),
        ).length;
        // In a directory with no node_modules above it, as a build has.
        const top = join(box.at.builds, label.replace(" ", "-"));
        cpSync(capture, top, { recursive: true });
        for (let dir = dirname(top); dir != dirname(dir); dir = dirname(dir))
          assert(
            !existsSync(join(dir, "node_modules")),
            `${dir} holds node_modules`,
          );
        if (overrides) {
          const manifest = join(top, "package.json");
          writeFileSync(
            manifest,
            JSON.stringify({
              ...readJson(manifest),
              resolutions: overrides,
            }),
          );
        }
        // The build's own first step: Yarn, with exactly its arguments.
        const [install] = yaml
          .parse(readFileSync(join(top, "build.yaml"), "utf8"))
          .steps.filter(({ entrypoint }) => entrypoint == "yarn");
        assert.equal(install?.args[0], "install", `${label}: no Yarn install`);
        const { args } = install;
        yarn(box, args, top);
        // The environment the build's own compose file runs it with.
        const local = yaml.parse(
          readFileSync(join(top, "docker-compose.yaml"), "utf8"),
        ).services.main.environment;
        const report = inspectBuild(top, box.env, local);
        const locked = lockedBlossm(join(top, "yarn.lock"));
        const needs = [
          ...(serviceNetwork.redis.consumers.includes(kind)
            ? [
                "@blossm/node-external-token",
                "@blossm/connection-token",
                "@blossm/redis",
              ]
            : []),
          ...(gateways.includes(kind) ? ["@blossm/permissions-lookup"] : []),
        ];
        results[label] = {
          files,
          ...report,
          locked,
          needs: Object.fromEntries(
            needs.map((name) => [name, report.reached[name] ?? "MISSING"]),
          ),
        };
      }
      const matrix = {
        kinds: new Set(builds.map(({ kind }) => kind)).size,
        builds: builds.length,
        consumers: serviceNetwork.redis.consumers,
        gateways,
      };
      return { results, matrix };
    },
  );
};

// Where a locked @blossm package came from, against what the run allows:
// in candidate mode, only the archives this run packed; in registry mode,
// only the version the release's workspace manifest names.
export const provenance = (label, { name, version, resolved }, run) => {
  if (run.mode == "candidate") {
    const file = resolved?.startsWith("file:")
      ? resolved.slice("file:".length).replace(/#.*$/, "")
      : null;
    if (!run.packed.includes(file))
      return [
        `${label}: ${name} is not from this run's archives but from ${file ? "another source" : "the registry"}`,
      ];
  } else if (run.versions) {
    if (!run.versions[name])
      return [`${label}: ${name} has no workspace source`];
    if (run.versions[name] != version)
      return [
        `${label}: ${name} ${version} is not the release's ${run.versions[name]}`,
      ];
  }
  return [];
};

// Every way a run fails. `report` holds the mode, each build's inspection
// by label, the consumer's lock, the archives with their integrity, what
// provenance is held to and the size of the matrix.
export const failures = (report, expected = expectedRefusals) => {
  const found = [];
  for (const { name, integrity } of report.archives ?? [])
    if (integrity != "match")
      found.push(`${name}: archive integrity ${integrity}`);
  if (report.matrix) {
    const { matrix } = report;
    for (const [what, size, wanted] of [
      ["kinds", matrix.kinds, 10],
      ["builds", matrix.builds, 16],
      ["Redis consumers", matrix.consumers.length, 6],
      ["gateways", matrix.gateways.length, 3],
    ])
      if (size != wanted) found.push(`matrix: ${size} ${what}, not ${wanted}`);
    for (const kind of [...matrix.consumers, ...matrix.gateways])
      if (!kinds.includes(kind))
        found.push(`matrix: ${kind} is not a kind generated`);
  }
  for (const entry of report.consumer?.locked ?? [])
    found.push(...provenance("consumer", entry, report));
  for (const [label, build] of Object.entries(report.kinds)) {
    for (const key of ["unresolved", "undeclared", "outside", "unjudged"])
      for (const item of build[key]) found.push(`${label}: ${key} ${item}`);
    if (build.imported != "pass")
      found.push(`${label}: import ${build.imported}`);
    else if (build.refused != (expected[label] ?? 0))
      found.push(
        `${label}: its start reached for the network ${build.refused} times, not the ${expected[label] ?? 0} recorded`,
      );
    for (const [name, version] of Object.entries(build.needs))
      if (version == "MISSING") found.push(`${label}: ${name} not reached`);
    for (const entry of build.locked)
      found.push(...provenance(label, entry, report));
  }
  // One version of a package has one integrity across every lock.
  const seen = new Map();
  for (const locked of [
    report.consumer?.locked ?? [],
    ...Object.values(report.kinds).map(({ locked }) => locked),
  ])
    for (const { name, version, integrity } of locked) {
      const key = `${name}@${version}`;
      if (seen.has(key) && seen.get(key) != integrity)
        found.push(`${key}: locked with two integrities`);
      seen.set(key, integrity);
    }
  return found;
};

const check = async (mode, { version, report: reportFile }) => {
  const started = Date.now();
  const box = sandbox();
  try {
    const yarnVersion = tools(box);
    const workspace = workspacePackages();
    let cliSpec, overrides, archives, packed, versions, published;
    if (mode == "registry") {
      // npm fetches the archive to compare with the registry's integrity;
      // the consumer then gets the CLI through Yarn's own registry path.
      const [cliPack] = JSON.parse(
        npm(box, ["pack", `@blossm/cli@${version}`, "--json"], box.at.archives)
          .stdout,
      );
      assert.equal(cliPack.version, version);
      published = JSON.parse(
        npm(
          box,
          ["view", `@blossm/cli@${version}`, "dist", "--json"],
          box.at.archives,
        ).stdout,
      ).integrity;
      archives = [
        {
          name: cliPack.name,
          version: cliPack.version,
          files: cliPack.entryCount,
          integrity:
            sha512(join(box.at.archives, cliPack.filename)) == published
              ? "match"
              : "MISMATCH",
        },
      ];
      cliSpec = version;
      // The release is the workspace as versioned: every locked @blossm
      // package must be the version its manifest names. Another version
      // of the CLI is checked without that map.
      versions =
        version == workspace.get("@blossm/cli").manifest.version
          ? Object.fromEntries(
              [...workspace].map(([name, { manifest }]) => [
                name,
                manifest.version,
              ]),
            )
          : null;
    } else {
      const candidates = packCandidates(box);
      cliSpec = `file:${candidates.find(({ name }) => name == "@blossm/cli").file}`;
      overrides = resolutions(candidates);
      packed = candidates.map(({ file }) => file);
      archives = candidates.map(({ name, version, files }) => ({
        name,
        version,
        files,
        integrity: "match",
      }));
    }
    const consumer = installConsumer(box, cliSpec, overrides);
    const consumerLocked = lockedBlossm(join(box.at.consumer, "yarn.lock"));
    if (mode == "registry") {
      const cliLocked = consumerLocked.find(
        ({ name }) => name == "@blossm/cli",
      );
      if (cliLocked?.integrity != published) archives[0].integrity = "MISMATCH";
    }
    const cli = readJson(join(consumer.installed, "package.json"));
    const { stand, profiles } = await initProfiles(box, consumer);
    checkAndPlan(box, consumer, stand, profiles);
    const builds = prepareSatellite(box, consumer, stand);
    const { results: kindsReport, matrix } = await generate(
      box,
      consumer,
      builds,
      overrides,
    );
    const asked = readFileSync(box.env.STAND_IN_ASKED, "utf8")
      .trim()
      .split("\n");
    const report = {
      mode,
      cli: cli.version,
      node: process.version,
      yarn: yarnVersion,
      archives,
      consumer: {
        blossm: Object.fromEntries(
          consumerLocked.map(({ name, version }) => [name, version]),
        ),
      },
      matrix,
      versionMap:
        mode == "registry" ? (versions ? "checked" : "skipped") : null,
      profiles,
      gcloud: {
        asked: asked.length,
        submitted: asked.filter((line) => line.startsWith("beta builds submit"))
          .length,
      },
      kinds: Object.fromEntries(
        Object.entries(kindsReport).map(([kind, build]) => [
          kind,
          {
            files: build.files,
            roots: build.roots,
            blossm: build.reached,
            needs: build.needs,
            unresolved: build.unresolved,
            undeclared: build.undeclared,
            outside: build.outside,
            unjudged: build.unjudged,
            imported: build.imported,
            refused: build.refused,
            locked: build.locked.map(({ name, version, resolved }) => ({
              name,
              version,
              from: resolved?.startsWith("file:") ? "archive" : "registry",
            })),
          },
        ]),
      ),
    };
    const found = failures({
      mode,
      archives,
      matrix,
      packed,
      versions,
      consumer: { locked: consumerLocked },
      kinds: kindsReport,
    });
    report.failures = found;
    // Known limit: a file of the build that nothing the build runs
    // reaches is not judged; its unresolved literal imports are listed.
    report.unusedUnresolved = Object.fromEntries(
      Object.entries(kindsReport)
        .filter(([, build]) => build.unused.length)
        .map(([kind, build]) => [kind, build.unused]),
    );
    report.seconds = Math.round((Date.now() - started) / 1000);
    const text = `${JSON.stringify(report, null, 2)}\n`;
    if (reportFile) writeFileSync(resolve(reportFile), text);
    process.stdout.write(text);
    if (found.length) {
      process.stderr.write(
        `The archives failed the consumer gate:\n${found.join("\n")}\n`,
      );
      process.exitCode = 1;
    }
  } finally {
    rmSync(box.top, { recursive: true, force: true });
  }
};

if (process.argv[1] && resolve(process.argv[1]) == self) {
  const [mode, ...rest] = process.argv.slice(2);
  const option = (name) => {
    const at = rest.indexOf(`--${name}`);
    return at == -1 ? undefined : rest[at + 1];
  };
  if (mode == "resolve")
    process.stdout.write(JSON.stringify(resolveGraph(rest[0])));
  else if (mode == "registry" || mode == "candidate")
    await check(mode, {
      version:
        option("version") ?? readJson(join(cliDir, "package.json")).version,
      report: option("report"),
    });
  else {
    process.stderr.write(
      "Usage: check_archive_consumer.js registry [--version <v>] [--report <file>] | candidate [--report <file>]\n",
    );
    process.exitCode = 64;
  }
}
