// The archive-consumer gate: installs the @blossm CLI from its archives into
// a consumer outside this workspace and proves what an operator's install
// and every generated build get from them.
//
//   node tools/check_archive_consumer.js registry [--version <v>] [--registry <url>] [--report <file>]
//   node tools/check_archive_consumer.js candidate [--bundle <dir>] [--report <file>]
//
// Registry mode fetches the published @blossm/cli (by default the version
// this checkout's manifest names) and lets npm fetch everything else from
// the registry. Candidate mode packs this checkout's closure with npm and
// installs the CLI from those archives, then installs every build twice:
// frozen from its committed lock, each @blossm entry from the registry or,
// for an unpublished version of the release bundle, from the bundle's own
// archive; and
// over the archives of the whole workspace, which proves the workspace's
// unversioned changes work together but not the committed locks.
//
// Each run has its own temporary root, an empty home, its own npm cache
// and an environment built from nothing: no credential variable
// reaches it. Its PATH holds only Node, npm and a recording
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
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as acorn from "acorn";
import yaml from "yaml";
import { denyNetwork } from "./import_only.js";
import { npmCli } from "./npm.js";
import { versionDist } from "./registry.js";
import lockEntries, {
  packageNameFromPath,
  readLock,
} from "../packages/cli/utils/merge_cli_template/src/package_lock.js";
import { releaseGap } from "../packages/cli/utils/merge_cli_template/src/build_release.js";
import buildInstall from "../packages/cli/utils/merge_cli_template/src/write_build/steps/npm_ci.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const self = fileURLToPath(import.meta.url);
const cliDir = join(root, "packages/cli/blossm");
const standInUrl = pathToFileURL(
  join(cliDir, "test/project_setup_stand_in.js"),
);
const node = process.execPath;
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha512 = (file) =>
  `sha512-${createHash("sha512").update(readFileSync(file)).digest("base64")}`;

// The ten kinds as the CLI names them. Each is generated from the template
// `blossm <kind> init` scaffolds; every procedure the core's and the
// satellite's `blossm init` writes is generated from its own starter; and both
// stores are generated on MongoDB as well as PostgreSQL.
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
// The whole matrix, as exact sets: a contract or init that loses or swaps a
// member fails here, and the gate is changed with it on purpose. The Redis
// consumers and gateways are still read from the installed contract.
export const expectedMatrix = {
  scaffolds: [...kinds].sort(),
  // By role and path: each procedure `blossm init` writes, with its kind.
  starters: [
    "core/services/animals/domains/bird/command_gateway command-gateway",
    "core/services/animals/domains/bird/commands/chirp command",
    "core/services/animals/domains/bird/event_store event-store",
    "core/views/stores/dashboard/view_store view-store",
    "core/views/view_gateway view-gateway",
    "satellite/services/animals/domains/bird/command_gateway command-gateway",
    "satellite/services/animals/domains/bird/commands/chirp command",
    "satellite/services/animals/domains/bird/event_store event-store",
    "satellite/services/base/domains/challenge/command_gateway command-gateway",
    "satellite/services/base/domains/session/command_gateway command-gateway",
    "satellite/views/stores/dashboard/projection projection",
    "satellite/views/stores/dashboard/view_store view-store",
    "satellite/views/view_gateway view-gateway",
  ],
  mongodb: ["event-store", "view-store"],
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
  "event-store mongodb": 1,
  "view-store mongodb": 1,
};

// The backend packages each store build must reach, and no build any
// other: a store left on PostgreSQL where MongoDB was asked for fails.
const eventStoreParts = [
  "database",
  "event-store",
  ...[
    "count",
    "create-transaction",
    "event-stream",
    "find-events",
    "find-one-snapshot",
    "find-snapshots",
    "idempotency-conflict-check",
    "latest-block",
    "publish-pending",
    "reserve-root-counts",
    "root-stream",
    "save-block",
    "save-events",
    "save-snapshot",
  ].map((part) => `event-store-${part}`),
];
export const expectedBackends = {
  "event-store postgres": [...eventStoreParts, "event-store-storage"],
  "event-store mongodb": eventStoreParts,
  "view-store postgres": ["database", "view-store"],
  "view-store mongodb": ["database", "view-store"],
};
export const backendOf = (label) =>
  label.split(" ")[1] == "mongodb" ? "mongodb" : "postgres";

// A build's label is its kind and how it was made, then for a starter
// where init wrote it; the count is recorded by the first two.
const recorded = (label) => label.split(" ").slice(0, 2).join(" ");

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

// Every node of a syntax tree, depth first.
function* nodes(node) {
  if (!node || typeof node.type != "string") return;
  yield node;
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child.type == "string") yield* nodes(child);
}
const literal = (node) =>
  node?.type == "Literal" && typeof node.value == "string"
    ? node.value
    : node?.type == "TemplateLiteral" && node.expressions.length == 0
      ? node.quasis[0].value.cooked
      : null;
// `new URL("<literal>", import.meta.url)`, by its literal.
const metaUrl = (node) =>
  node?.type == "MemberExpression" &&
  node.object.type == "MetaProperty" &&
  node.object.meta.name == "import" &&
  node.property.name == "url";
const urlLiteral = (node) =>
  node?.type == "NewExpression" &&
  node.callee.type == "Identifier" &&
  node.callee.name == "URL" &&
  metaUrl(node.arguments[1])
    ? literal(node.arguments[0])
    : null;

// What a module imports, read from its syntax: comments are not imports.
// `specifiers` are its literal targets; `branches` both targets of an
// import that chooses between two literals, as a store chooses its local or
// cloud clients, each judged and imported whichever a run would load;
// `optional` the files it names as `new URL("./<file>.js",
// import.meta.url)`, judged where present, since an absent one is a hook
// the procedure does not use. Any other import whose target no literal
// names is `computed`, and fails the gate. Two load an optional file and
// are judged through its literal URL instead: the shared `optional_import.js`
// loader, imported by default and only ever called directly with such a
// URL, and a test that imports `filename.href` where `filename` is the
// module's one `const` of that name and holds one. Any other use of the
// loader, of its `url` or of `filename` (an alias, a re-export, a
// reassignment, a shadowing binding) is `computed` too. `syntax` is the
// error a module that does not parse gives.
export const analyze = (source, file = "") => {
  let tree;
  try {
    tree = acorn.parse(source, {
      ecmaVersion: "latest",
      sourceType: "module",
      allowHashBang: true,
      locations: true,
    });
  } catch (error) {
    return {
      specifiers: [],
      branches: [],
      optional: [],
      computed: [],
      syntax: error.message,
    };
  }
  const all = [...nodes(tree)];
  const text = (node) => source.slice(node.start, node.end);
  const specifiers = new Set();
  const branches = new Set();
  const optional = new Set();
  const computed = [];
  // Identifiers that name nothing: a property read by name, an object key.
  const names = new Set(
    all.flatMap(
      (node) =>
        (node.type == "MemberExpression" &&
          !node.computed && [node.property]) ||
        (node.type == "Property" &&
          !node.computed &&
          !node.shorthand && [node.key]) ||
        [],
    ),
  );
  const allowed = new Set();
  // Every reference to `name` must be one `allowed` holds.
  const guarded = (name) => {
    for (const node of all)
      if (
        node.type == "Identifier" &&
        node.name == name &&
        !names.has(node) &&
        !allowed.has(node)
      )
        computed.push(`${name} used indirectly at line ${node.loc.start.line}`);
  };
  const loaderSource = (value) =>
    typeof value == "string" && /(^|\/)optional_import\.js$/.test(value);
  const loaders = new Set();
  for (const node of all)
    if (
      [
        "ImportDeclaration",
        "ExportAllDeclaration",
        "ExportNamedDeclaration",
      ].includes(node.type) &&
      loaderSource(node.source?.value)
    ) {
      const [only, ...more] = node.specifiers ?? [];
      if (
        node.type == "ImportDeclaration" &&
        only?.type == "ImportDefaultSpecifier" &&
        !more.length
      ) {
        loaders.add(only.local.name);
        allowed.add(only.local);
      } else computed.push(text(node));
    } else if (
      node.type == "CallExpression" &&
      node.callee.type == "Identifier" &&
      urlLiteral(node.arguments[0]) != null &&
      node.arguments.length == 1
    )
      allowed.add(node.callee);
  // In the loader itself, `url` is its one parameter, checked for and
  // imported.
  const loaderFile = basename(file) == "optional_import.js";
  if (loaderFile)
    for (const node of all)
      if (node.type == "ExportDefaultDeclaration") {
        const [param, ...more] = node.declaration.params ?? [];
        if (param?.name == "url" && !more.length) allowed.add(param);
      } else if (
        node.type == "CallExpression" &&
        node.callee.name == "access" &&
        node.arguments[0]?.name == "url"
      )
        allowed.add(node.arguments[0]);
  const filenames = all.filter(
    (node) =>
      node.type == "VariableDeclaration" &&
      node.declarations.some(({ id }) => id.name == "filename"),
  );
  const filenameIsUrl =
    filenames.length == 1 &&
    filenames[0].kind == "const" &&
    urlLiteral(
      filenames[0].declarations.find(({ id }) => id.name == "filename").init,
    ) != null;
  if (filenameIsUrl) {
    allowed.add(
      filenames[0].declarations.find(({ id }) => id.name == "filename").id,
    );
    // Checked for by `existsSync(filename)`, as the scaffold tests do.
    for (const node of all)
      if (
        node.type == "CallExpression" &&
        (node.callee.name == "existsSync" ||
          node.callee.property?.name == "existsSync") &&
        node.arguments.length == 1 &&
        node.arguments[0].name == "filename"
      )
        allowed.add(node.arguments[0]);
  }
  for (const node of all) {
    if (
      ["ImportDeclaration", "ExportAllDeclaration"].includes(node.type) ||
      (node.type == "ExportNamedDeclaration" && node.source)
    )
      specifiers.add(node.source.value);
    else if (node.type == "ImportExpression") {
      const target = literal(node.source);
      const { test, consequent, alternate } = node.source;
      if (target != null) specifiers.add(target);
      else if (
        node.source.type == "ConditionalExpression" &&
        test &&
        literal(consequent) != null &&
        literal(alternate) != null
      )
        for (const branch of [literal(consequent), literal(alternate)]) {
          specifiers.add(branch);
          branches.add(branch);
        }
      else if (loaderFile && node.source.name == "url")
        allowed.add(node.source);
      else if (filenameIsUrl && text(node.source) == "filename.href")
        allowed.add(node.source.object);
      else computed.push(text(node));
    } else if (
      (node.type == "CallExpression" &&
        node.callee.type == "Identifier" &&
        node.callee.name == "require") ||
      (node.type == "Identifier" && node.name == "createRequire")
    )
      // ponytail: no generated or @blossm module loads with CommonJS, so
      // none may; resolve require edges with CommonJS conditions if one
      // ever must.
      computed.push(text(node));
    else if (urlLiteral(node)?.endsWith(".js")) optional.add(urlLiteral(node));
  }
  for (const name of loaders) guarded(name);
  if (loaderFile) guarded("url");
  if (filenameIsUrl) guarded("filename");
  return {
    specifiers: [...specifiers],
    branches: [...branches],
    optional: [...optional],
    computed,
    syntax: null,
  };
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
  const branches = new Set();
  while (queue.length) {
    const file = queue.shift();
    const found = analyze(readFileSync(file, "utf8"), file);
    if (found.syntax) edges.push({ file, syntax: found.syntax });
    for (const call of found.computed) edges.push({ file, computed: call });
    // Every branch the walk reaches, in the build or an installed @blossm
    // package, is imported and must settle; one that does not resolve is
    // already an unresolved edge.
    for (const branch of found.branches)
      try {
        branches.add(
          fileURLToPath(import.meta.resolve(branch, pathToFileURL(file).href)),
        );
      } catch {
        // Reported as an unresolved edge below.
      }
    for (const optional of found.optional) {
      const resolved = fileURLToPath(new URL(optional, pathToFileURL(file)));
      if (!existsSync(resolved)) continue;
      edges.push({ file, specifier: optional, resolved, error: null });
      if (!seen.has(resolved)) {
        seen.add(resolved);
        queue.push(resolved);
      }
    }
    for (const specifier of found.specifiers) {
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
      const inPackage = resolved?.split(`${sep}node_modules${sep}`).at(-1);
      const ours =
        resolved &&
        (inPackage == resolved || inPackage.startsWith(`@blossm${sep}`));
      // ponytail: no generated or @blossm module is extensionless, so none
      // may be; walk such a module if one ever must be.
      edges.push({
        file,
        specifier,
        resolved,
        error,
        extensionless: ours && !extname(resolved),
      });
      const walked = ours && /\.(m|c)?js$/.test(resolved);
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
      analyze(readFileSync(file, "utf8"), file)
        .specifiers.filter((specifier) => !builtin(specifier))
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
  return {
    roots: generated.length,
    edges,
    unused,
    branches: [...branches].filter(existsSync),
  };
};

// What is wrong with a build, from its resolved graph: what does not
// resolve, what is imported without being declared by the module's own
// manifest, and any @blossm package that is not an ordinary file in the
// build's own node_modules.
// What judging a graph lists, each a way it fails.
const judged = [
  "unresolved",
  "undeclared",
  "outside",
  "unjudged",
  "unparsed",
  "unwalkable",
  "misnamed",
];
export const judgeGraph = (top, { edges }) => {
  const modules = join(top, "node_modules") + sep;
  const unresolved = [];
  const undeclared = [];
  const outside = [];
  const unjudged = [];
  const reached = new Map();
  const unparsed = [];
  const unwalkable = [];
  const misnamed = [];
  for (const {
    file,
    specifier,
    resolved,
    error,
    computed,
    syntax,
    extensionless,
  } of edges) {
    const at = relative(top, file);
    if (syntax) {
      unparsed.push(`${at}: ${syntax}`);
      continue;
    }
    if (computed) {
      unjudged.push(`${at}: ${computed}`);
      continue;
    }
    if (!resolved) {
      unresolved.push(`${at}: ${specifier} (${error})`);
      continue;
    }
    if (extensionless) {
      unwalkable.push(`${at}: ${specifier}`);
      continue;
    }
    // Judged by the package the target belongs to, however the specifier
    // is spelled: a bare name, a relative path into another package or a
    // `#` alias.
    const owner = ownerOf(file, top);
    const target = ownerOf(resolved, top);
    if (target.dir == owner.dir) continue;
    const name = target.manifest.name;
    if (bare(specifier) && packageOf(specifier) != name)
      misnamed.push(`${at}: ${specifier} is ${name ?? "the build"}`);
    // The generated manifest's declarations are the generator's to prove,
    // by its own tests; here only installed packages are held to theirs.
    if (
      owner.manifest.name &&
      name != owner.manifest.name &&
      !(name in declared(owner.manifest))
    )
      undeclared.push(`${relative(top, owner.dir)}: ${name}`);
    if (!name?.startsWith("@blossm/")) continue;
    if (!resolved.startsWith(modules) || realpathSync(resolved) != resolved)
      outside.push(`${name} from ${at}`);
    // An installed package is the package its path names.
    else if (relative(modules, target.dir).split(sep).join("/") != name)
      misnamed.push(`${relative(top, target.dir)} holds ${name}`);
    else reached.set(name, target.manifest.version);
  }
  return {
    unresolved: [...new Set(unresolved)].sort(),
    undeclared: [...new Set(undeclared)].sort(),
    outside: [...new Set(outside)].sort(),
    unjudged: [...new Set(unjudged)].sort(),
    unparsed: [...new Set(unparsed)].sort(),
    unwalkable: [...new Set(unwalkable)].sort(),
    misnamed: [...new Set(misnamed)].sort(),
    reached: Object.fromEntries([...reached].sort()),
  };
};

// A generated service starts as it is imported, and a start may reach for
// its database or the metadata server: each attempt is refused and counted.
// The import proves its whole module graph loads; an error that is not a
// refused connection fails it, as does an aggregate holding anything else.
// The entrypoint is imported in a process of its own, where a start left
// waiting on a refused connection ends with its top-level await unsettled,
// which is no failure of the graph. Each branch a choosing import could take
// is imported in another, all at once, where every one must settle, loaded
// or refused: there no refusal excuses a wait.
const importBuild = `${denyNetwork}
const isRefusal = (error) =>
  refusals.has(error) ||
  (error?.cause !== undefined && isRefusal(error.cause)) ||
  (Array.isArray(error?.errors) &&
    error.errors.length > 0 &&
    error.errors.every(isRefusal));
const refused = (error) => {
  if (!isRefusal(error)) {
    console.error(error);
    process.exit(1);
  }
};
process.on("uncaughtException", refused);
process.on("unhandledRejection", refused);
const [role, ...targets] = process.argv.slice(1);
const unsettled = new Set(targets);
process.on("exit", (code) => {
  if (code != 13) return;
  if (role == "entry" && connections) {
    console.log(JSON.stringify({ refused: connections }));
    process.exitCode = 0;
  } else {
    console.error(\`Never settled: \${[...unsettled].join(", ")}\`);
    process.exitCode = 1;
  }
});
await Promise.all(
  targets.map((target) =>
    import(target)
      .then((module) => {
        if (role == "entry")
          assert(Object.keys(module).length > 0, "The entrypoint exports nothing.");
      }, refused)
      .finally(() => unsettled.delete(target)),
  ),
);
await new Promise(setImmediate);
console.log(JSON.stringify({ refused: connections }));
process.exit(0);
`;

// The build's own unit-test steps, each an npm script build.yaml runs, run
// as the build runs them, with the network denied.
const unitTests = (top, env) => {
  const file = join(top, "build.yaml");
  if (!existsSync(file)) return {};
  const deny = mkdtempSync(join(realpathSync(tmpdir()), "blossm-deny-"));
  try {
    writeFileSync(join(deny, "deny.mjs"), denyNetwork);
    return Object.fromEntries(
      yaml
        .parse(readFileSync(file, "utf8"))
        .steps.filter(
          ({ entrypoint, args }) =>
            entrypoint == "npm" &&
            args?.[0] == "run" &&
            /^test:(base-)?unit$/.test(args?.[1]),
        )
        .map(({ args }) => {
          const result = spawnSync("npm", args, {
            cwd: top,
            env: {
              ...env,
              NODE_OPTIONS: `--import ${pathToFileURL(join(deny, "deny.mjs")).href}`,
            },
            encoding: "utf8",
            maxBuffer: 1 << 28,
            timeout: 120000,
          });
          return [
            args.join(" "),
            result.status === 0
              ? "pass"
              : `fail (${result.status ?? result.error?.code}): ${`${result.stdout}\n${result.stderr}`
                  .split("\n")
                  .filter((line) => /Error|failing|✗|\d+\)/.test(line))
                  .slice(0, 3)
                  .join(" ")
                  .trim()}`,
          ];
        }),
    );
  } finally {
    rmSync(deny, { recursive: true, force: true });
  }
};

// The import graph of what `top` runs, resolved in a process of its own,
// since resolution needs the flag.
const graphOf = (top, env) => {
  const resolved = spawnSync(
    node,
    ["--experimental-import-meta-resolve", self, "resolve", top],
    { env, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  assert.equal(resolved.status, 0, resolved.stderr);
  return JSON.parse(resolved.stdout);
};

// The whole of a build's inspection in processes of its own: resolution
// needs the flag, and an import needs a process that can be left listening.
export const inspectBuild = (given, env, local) => {
  const top = realpathSync(given);
  const graph = graphOf(top, env);
  const importing = (role, targets) =>
    spawnSync(
      node,
      [
        "--input-type=module",
        "-e",
        importBuild,
        role,
        ...targets.map((target) => pathToFileURL(target).href),
      ],
      {
        cwd: top,
        env: { ...env, ...local, NODE_ENV: "local", PORT: "0" },
        encoding: "utf8",
        timeout: 60000,
      },
    );
  const entry = importing("entry", [
    join(top, readJson(join(top, "package.json")).main),
  ]);
  const branches = importing("branches", graph.branches);
  const failed = [entry, branches].find(({ status }) => status !== 0);
  return {
    roots: graph.roots,
    unused: graph.unused,
    ...judgeGraph(top, graph),
    imported: failed
      ? `fail: ${failed.stderr.trim().split("\n").slice(0, 3).join(" ")}`
      : "pass",
    // What the start reached for; a branch's own refusals are allowed.
    refused: failed
      ? null
      : JSON.parse(entry.stdout.trim().split("\n").at(-1)).refused,
    tests: unitTests(top, env),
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
// `origin` is the registry the run reads, where not the canonical one.
const sandbox = (origin) => {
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
    npm_config_script_shell: "/bin/sh",
    STAND_IN_STATE: join(top, "project.json"),
    STAND_IN_ASKED: join(top, "asked"),
    STAND_IN_WRONG: join(top, "wrong"),
    ...(origin && { npm_config_registry: origin }),
  };
  writeFileSync(env.STAND_IN_ASKED, "");
  writeFileSync(env.STAND_IN_WRONG, "");
  return { top, at, env };
};

const npm = ({ env }, args, cwd) =>
  ok(run(node, [npmCli(), ...args], { cwd, env }), `npm ${args.join(" ")}`);

// Node, npm at the version the workspace names, and `gcloud`.
const tools = (box) => {
  const { at } = box;
  symlinkSync(node, join(at.bin, "node"));
  const version = readJson(join(root, "package.json")).packageManager.replace(
    /^npm@/,
    "",
  );
  writeFileSync(
    join(at.bin, "npm"),
    `#!/bin/sh\nexec "${node}" "${npmCli()}" "$@"\n`,
    { mode: 0o755 },
  );
  assert.equal(
    ok(
      run(join(at.bin, "npm"), ["--version"], { env: box.env }),
      "npm --version",
    ).stdout.trim(),
    version,
    `Expected npm ${version} in PATH`,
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

const runNpm = ({ env }, args, cwd) =>
  ok(run(join(env.PATH, "npm"), args, { cwd, env }), `npm ${args.join(" ")}`);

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
    const manifest = JSON.parse(
      ok(run("tar", ["-xzOf", file, "package/package.json"]), `reading ${file}`)
        .stdout,
    );
    assert.deepEqual(
      [manifest.name, manifest.version],
      [name, version],
      `${file}: its manifest`,
    );
    return { name, version, file, files: entryCount, integrity };
  });
};

// npm overrides, pointing each candidate at its archive.
const overridesOf = (archives) =>
  Object.fromEntries(
    archives.map(({ name, file }) => [name, `file:${file}`]),
  );

// Applies npm overrides and rewrites any matching direct dependency spec to
// the same archive file so npm 11 does not reject an override conflict.
const applyOverrides = (manifest, overrides) => {
  const next = { ...manifest, overrides };
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
  ]) {
    if (!manifest[field]) continue;
    next[field] = Object.fromEntries(
      Object.entries(manifest[field]).map(([name, spec]) => [
        name,
        overrides[name] ?? spec,
      ]),
    );
  }
  return next;
};

// Every @blossm entry of an npm package-lock.json, with what it resolved to.
export const lockedBlossm = (lockfile) =>
  lockEntries(lockfile)
    .filter(({ name }) => name.startsWith("@blossm/"))
    .map(({ name, version, resolved, integrity }) => ({
      name,
      version,
      resolved,
      integrity,
    }));

// The consumer an operator would have: the CLI installed outside any
// workspace with install scripts off, from its archive or, in registry
// mode, through npm's own registry path by its exact version.
// A bundled package outside the candidates, as its bundled archive alone
// installs it beside this run's archives (`overrides`): the import graph of
// a module that imports it is judged as a build's is. Nothing in it is run:
// such a package can be a program, as the HTTP stand-in is, that needs its
// own environment to load.
const inspectArchive = (box, { name, version, file }, overrides, io) => {
  const top = join(box.top, "bundled", `${name}@${version}`.replace("/", "-"));
  mkdirSync(top, { recursive: true });
  writeFileSync(
    join(top, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      main: "index.js",
      scripts: {},
      dependencies: { [name]: `file:${file}` },
      overrides,
    }),
  );
  writeFileSync(join(top, "index.js"), `import ${JSON.stringify(name)};\n`);
  io.npm(
    box,
    ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
    top,
  );
  const installed = join(top, "node_modules", name, "package.json");
  const inspected = judgeGraph(realpathSync(top), graphOf(top, box.env));
  return {
    version: existsSync(installed) ? readJson(installed).version : null,
    reached: inspected.reached,
    ...Object.fromEntries(judged.map((key) => [key, inspected[key]])),
  };
};

const installConsumer = (box, cli, overrides) => {
  const consumer = box.at.consumer;
  writeFileSync(
    join(consumer, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: { "@blossm/cli": cli },
      ...(overrides && { overrides }),
    }),
  );
  runNpm(
    box,
    ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
    consumer,
  );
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

const initProfiles = async (box, consumer, io) => {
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
    const result = io.blossm(box, consumer.bin, box.at.workspaces, [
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

// What a project check or setup --plan against a project as its owner
// hands it over must show: it is not ready, says so with its verdict below
// its rows, and read the project, asking the stand-in nothing it does not
// know. A command that crashes before reading shows none of that.
const verdicts = {
  check: /^NOT READY$/m,
  "setup --plan": /^Nothing is changed while these are not READY: /m,
};
export const judgeProjectRun = (what, result, { project, asked, wrong }) => {
  const found = [];
  if (result.status != 1) found.push(`project ${what} exited ${result.status}`);
  if (!verdicts[what].test(result.stdout))
    found.push(`project ${what} gave no verdict`);
  if (!/^(READY|MISSING|DRIFT|UNKNOWN|EXTERNAL) {2}\S/m.test(result.stdout))
    found.push(`project ${what} gave no rows`);
  if (!asked.some((line) => line.includes(`--project=${project}`)))
    found.push(`project ${what} read nothing of the project`);
  if (wrong.length)
    found.push(`project ${what} asked the stand-in what it does not know`);
  return found;
};

// Project check and setup --plan for each profile, against the stand-in
// project as its owner hands it over; neither may change it.
const checkAndPlan = (box, consumer, stand, results, io) => {
  writeFileSync(
    box.env.STAND_IN_STATE,
    JSON.stringify(stand.attachable(stand.made())),
  );
  const named = [
    ...["-e", "development", "--account", stand.OPERATOR],
    ...["--parent", stand.PARENT, "--billing-account", stand.BILLING],
  ];
  const lines = (file) =>
    readFileSync(file, "utf8").split("\n").filter(Boolean);
  const found = [];
  for (const kind of Object.keys(results)) {
    const cwd = join(box.at.workspaces, kind);
    const target = ["--for", "services/animals/domains/bird/event_store"];
    const before = readFileSync(box.env.STAND_IN_STATE, "utf8");
    for (const [what, args] of [
      ["check", ["project", "check", ...target, ...named]],
      [
        "setup --plan",
        [
          "project",
          "setup",
          ...target,
          ...named,
          "--project",
          stand.P,
          "--plan",
        ],
      ],
    ]) {
      const asked = lines(box.env.STAND_IN_ASKED).length;
      const wrong = lines(box.env.STAND_IN_WRONG).length;
      const result = io.blossm(box, consumer.bin, cwd, args);
      found.push(
        ...judgeProjectRun(what, result, {
          project: stand.P,
          asked: lines(box.env.STAND_IN_ASKED).slice(asked),
          wrong: lines(box.env.STAND_IN_WRONG).slice(wrong),
        }).map((line) => `${kind}: ${line}`),
      );
      results[kind][what] = {
        status: result.status,
        said: result.stdout.trim().split("\n").at(-1),
      };
    }
    if (readFileSync(box.env.STAND_IN_STATE, "utf8") != before)
      found.push(`${kind}: a read changed the project`);
  }
  return found;
};

// A config.yaml with both stores on MongoDB.
const onMongodb = (config) => {
  const mongodb = yaml.parse(config);
  mongodb.defaults = {
    ...mongodb.defaults,
    eventStore: "mongodb",
    viewStore: "mongodb",
  };
  for (const store of ["eventStore", "viewStore"])
    mongodb.vendors[store] = {
      mongodb: {
        users: { development: "blossm" },
        hosts: { development: "mongo.example.test" },
        protocol: "mongodb+srv",
      },
    };
  return yaml.stringify(mongodb);
};

// Fills in what init leaves for the operator in the satellite, and gives
// the builds to generate: every procedure init wrote for either role,
// keyed by role and path; every kind
// scaffolded into a workspace of its own under the same config.yaml, since
// beside the starters two event stores would answer for one domain; and
// both stores scaffolded again under a config.yaml that keeps them on
// MongoDB.
const prepareBuilds = (box, consumer, stand, io) => {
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
  const builds = ["core", "satellite"].flatMap((role) => {
    const workspace = join(box.at.workspaces, role);
    return readdirSync(workspace, { recursive: true })
      .filter((at) => basename(at) == "blossm.yaml")
      .map((at) => dirname(at))
      .sort()
      .map((at) => {
        const { procedure } = yaml.parse(
          readFileSync(join(workspace, at, "blossm.yaml"), "utf8"),
        );
        return {
          label: `${procedure} starter ${role}/${at}`,
          kind: procedure,
          how: "starter",
          where: `${role}/${at}`,
          at: join(workspace, at),
        };
      });
  });
  const mongodb = onMongodb(filled);
  for (const [workspace, config, scaffolded, suffix] of [
    ["scaffolds", filled, kinds, "scaffold"],
    ["mongodb", mongodb, ["event-store", "view-store"], "mongodb"],
  ]) {
    const gate = join(box.at.workspaces, workspace, "services/gate");
    mkdirSync(gate, { recursive: true });
    writeFileSync(join(box.at.workspaces, workspace, "config.yaml"), config);
    for (const kind of scaffolded) {
      const name = kind.replace("-", "_");
      ok(
        io.blossm(box, consumer.bin, gate, [kind, "init", name]),
        `blossm ${kind} init`,
      );
      builds.push({
        label: `${kind} ${suffix}`,
        kind,
        how: suffix,
        at: join(gate, name),
      });
    }
  }
  return builds;
};

// Generates each kind through the deploy dry run, installs it as its build
// does and inspects it.
// What the installed contract says, read in the sandbox with the network
// denied, as every installed module is run.
export const contractSays = (box) => {
  const contract = pathToFileURL(
    join(box.at.consumer, "node_modules/@blossm/gcp-project-contract/index.js"),
  ).href;
  const said = ok(
    run(
      node,
      [
        "--input-type=module",
        "-e",
        `${denyNetwork}
const { serviceNetwork, gateways } = await import(process.argv[1]);
assert.equal(connections, 0);
console.log(JSON.stringify({ consumers: serviceNetwork.redis.consumers, gateways }));`,
        contract,
      ],
      { cwd: box.at.consumer, env: box.env },
    ),
    "reading the installed project contract",
  );
  return JSON.parse(said.stdout);
};

// Each locked @blossm entry of a committed lock, as one source: a version
// the registry publishes, with the integrity it publishes, or an
// unpublished version the release plan names, supplied by this run's
// archive with the integrity the lock names. `published` answers the
// registry's integrity, or null where it authoritatively has no such
// version. Says what each entry is supplied from and what fails.
export const classify = async (
  label,
  lockfile,
  { plan, archives, published },
) => {
  const found = [];
  const sources = new Map();
  for (const { name, version, integrity } of lockEntries(lockfile)) {
    if (!name.startsWith("@blossm/")) continue;
    const key = `${name}@${version}`;
    const live = await published(name, version);
    const archive = archives.find(
      (packed) => packed.name == name && packed.version == version,
    );
    if (live != null) {
      if (live == integrity) sources.set(key, { from: "registry" });
      else
        found.push(
          plan.includes(key)
            ? `${label}: ${key} is in the release plan but already published with ${live}, not the locked ${integrity}`
            : `${label}: ${key} is locked with ${integrity}, not the published ${live}`,
        );
    } else if (!plan.includes(key))
      found.push(
        `${label}: ${key} is neither published nor in the release plan`,
      );
    else if (!archive)
      found.push(`${label}: ${key} has no archive in this run`);
    else if (archive.integrity != integrity)
      found.push(
        `${label}: ${key} is locked with ${integrity}, not its archive's ${archive.integrity}`,
      );
    else sources.set(key, { from: "archive", file: archive.file });
  }
  return { found, sources };
};

// The copy of a lock a run installs from: each entry supplied from an
// archive resolved to that archive and, where the run reads another
// registry than the canonical one, each canonical registry URL at that
// registry's `origin`; nothing else changed. Says the copy and how many
// `resolved` lines it changed.
const canonicalOrigin = "https://registry.npmjs.org/";
export const transport = (lockfile, sources, origin) => {
  const data = readLock(lockfile);
  let changed = 0;
  for (const [location, entry] of Object.entries(data.packages ?? {})) {
    if (!location || !entry || typeof entry != "object") continue;
    const name = entry.name ?? packageNameFromPath(location);
    const source =
      name && entry.version ? sources.get(`${name}@${entry.version}`) : null;
    const to =
      source?.from == "archive"
        ? `file:${source.file}`
        : origin && entry.resolved?.startsWith(canonicalOrigin)
          ? `${origin}/${entry.resolved.slice(canonicalOrigin.length)}`
          : null;
    if (!to) continue;
    entry.resolved = to;
    changed++;
  }
  return { text: `${JSON.stringify(data, null, 2)}\n`, changed };
};

// Whether two copies of a lock differ only in `resolved` lines, and in
// exactly `count` of them, each now an archive or at `origin`.
export const resolvedOnly = (canonical, execution, count, origin) => {
  const [was, is] = [canonical, execution].map((text) => text.split("\n"));
  const changed = is
    .map((line, at) => [was[at], line])
    .filter(([before, after]) => before != after);
  return (
    was.length == is.length &&
    changed.length == count &&
    changed.every(
      ([before, after]) =>
        before.startsWith('      "resolved": ') &&
        (after.startsWith('      "resolved": "file:') ||
          (origin && after.startsWith(`      "resolved": "${origin}/`))),
    )
  );
};

// The CLI release's lock for a build, from the CLI the consumer installed.
const releaseLockOf = (consumer, kind, label) => {
  const dir = join(consumer.installed, "src/build_release");
  const selected = readJson(join(dir, "release.json")).locks[kind];
  return join(
    dir,
    typeof selected == "string" ? selected : selected[backendOf(label)],
  );
};

// The arguments the HTTP stand-in's image runs npm with.
const standInInstall = (top) => {
  const run = readFileSync(join(top, "http_dependency/Dockerfile"), "utf8")
    .split("\n")
    .find((line) => line.startsWith("RUN npm "));
  return run ? run.split(" ").slice(2) : [];
};

// What a build's committed files are, read as bytes.
const canonicalFiles = (dir) =>
  ["package.json", "package-lock.json", "http_dependency/package-lock.json"]
    .map((file) =>
      existsSync(join(dir, file))
        ? `${file} ${sha512(join(dir, file))}`
        : `${file} none`,
    )
    .join("\n");

// The ways a build is installed. Each lane installs its own copy of the
// build: `prepare` changes that copy and says how npm is run, and what it
// says of the lock after.
const lanes = {
  // The build's own frozen step on its committed manifest and an execution
  // copy of its lock that only points the bundle's entries at archives, and
  // the canonical registry at `origin` where the run reads another.
  frozen: ({ consumer, run, origin }) => ({
    name: "kinds",
    prepare: async ({ top, label, kind, args }) => {
      const lockfile = join(top, "package-lock.json");
      const http = join(top, "http_dependency/package-lock.json");
      const lock = {
        presentBeforeInstall: existsSync(lockfile),
        frozenInstall:
          JSON.stringify(args) == JSON.stringify(buildInstall.args),
      };
      if (!lock.presentBeforeInstall || !existsSync(http))
        return {
          args,
          lock,
          found: [`${label}: a lock is missing before install`],
          from: () => "registry",
        };
      const [own, nested] = [
        await classify(label, lockfile, run),
        await classify(`${label} http_dependency`, http, run),
      ];
      // The committed lock, before its execution copy replaces it.
      lock.releaseEntriesPreserved = !releaseGap(
        lockfile,
        releaseLockOf(consumer, kind, label),
      );
      const canonical = readFileSync(lockfile, "utf8");
      const manifest = readFileSync(join(top, "package.json"), "utf8");
      const { text: execution, changed } = transport(
        lockfile,
        own.sources,
        origin,
      );
      writeFileSync(lockfile, execution);
      // The HTTP stand-in's image installs from its own lock the same way.
      const standIn = standInInstall(top);
      const httpCanonical = readFileSync(http, "utf8");
      const { text: httpExecution, changed: httpChanged } = transport(
        http,
        nested.sources,
        origin,
      );
      writeFileSync(http, httpExecution);
      const httpDependencyLock = {
        frozenInstall:
          standIn[0] == "ci" && standIn.includes("--ignore-scripts"),
        resolvedOnly: resolvedOnly(
          httpCanonical,
          httpExecution,
          httpChanged,
          origin,
        ),
      };
      const sources = [...own.sources.values()];
      lock.entries = lockEntries(lockfile).length;
      lock.candidate = sources.filter(({ from }) => from == "archive").length;
      lock.registry = sources.length - lock.candidate;
      lock.resolvedOnly = resolvedOnly(canonical, execution, changed, origin);
      return {
        args,
        http: standIn,
        lock,
        httpDependencyLock,
        found: [...own.found, ...nested.found],
        from: ({ name, version }) =>
          own.sources.get(`${name}@${version}`)?.from,
        after: () => {
          lock.unchanged = readFileSync(lockfile, "utf8") == execution;
          httpDependencyLock.unchanged =
            readFileSync(http, "utf8") == httpExecution;
          lock.manifestUnchanged =
            readFileSync(join(top, "package.json"), "utf8") == manifest;
        },
      };
    },
  }),
  // Every @blossm package from this run's archives, through npm
  // overrides and `npm install`, on a copy whose lock may
  // change: the workspace's unversioned changes, not the committed locks.
  overlay: ({ candidates }) => ({
    name: "overlay",
    prepare: async ({ top, args }) => {
      const overrides = overridesOf(candidates);
      for (const manifest of [
        join(top, "package.json"),
        join(top, "http_dependency/package.json"),
      ])
        writeFileSync(
          manifest,
          JSON.stringify(applyOverrides(readJson(manifest), overrides)),
        );
      const unfrozen = (given) =>
        given.map((arg, at) => (at == 0 && arg == "ci" ? "install" : arg));
      return {
        args: unfrozen(args),
        http: unfrozen(standInInstall(top)),
        from: () => "archive",
      };
    },
  }),
};

// Generates each kind through the deploy dry run, installs it in each lane
// and inspects it. The generated build itself is never changed.
const generate = async (box, consumer, builds, chosen, io) => {
  const { consumers, gateways } = contractSays(box);
  const results = Object.fromEntries(chosen.map(({ name }) => [name, {}]));
  for (const { label, kind, at } of builds) {
    const name = label.replaceAll(/[ /]/g, "-");
    const capture = join(box.top, "capture", name);
    const result = io.blossm(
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
    const canonical = canonicalFiles(capture);
    for (const lane of chosen) {
      // In a directory with no node_modules above it, as a build has.
      const top = join(box.at.builds, lane.name, name);
      cpSync(capture, top, { recursive: true });
      for (let dir = dirname(top); dir != dirname(dir); dir = dirname(dir))
        assert(
          !existsSync(join(dir, "node_modules")),
          `${dir} holds node_modules`,
        );
      // The build's own first step: npm ci, with its arguments.
      const [install] = yaml
        .parse(readFileSync(join(top, "build.yaml"), "utf8"))
        .steps.filter(({ entrypoint }) => entrypoint == "npm");
      assert.equal(install?.args[0], "ci", `${label}: no npm ci`);
      const prepared = await lane.prepare({
        top,
        label,
        kind,
        args: install.args,
      });
      io.npm(box, prepared.args, top);
      if (prepared.http)
        io.npm(box, prepared.http, join(top, "http_dependency"));
      prepared.after?.();
      // The environment the build's own compose file runs it with.
      const local = yaml.parse(
        readFileSync(join(top, "docker-compose.yaml"), "utf8"),
      ).services.main.environment;
      const report = inspectBuild(top, box.env, local);
      const needs = [
        ...(consumers.includes(kind)
          ? [
              "@blossm/node-external-token",
              "@blossm/connection-token",
              "@blossm/redis",
            ]
          : []),
        ...(gateways.includes(kind) ? ["@blossm/permissions-lookup"] : []),
      ];
      results[lane.name][label] = {
        files,
        ...report,
        locked: lockedBlossm(join(top, "package-lock.json")).map((entry) => ({
          ...entry,
          from: prepared.from(entry),
        })),
        lock: prepared.lock,
        httpDependencyLock: prepared.httpDependencyLock,
        found: prepared.found ?? [],
        needs: Object.fromEntries(
          needs.map((name) => [name, report.reached[name] ?? "MISSING"]),
        ),
      };
    }
    // Neither lane changes the generated build.
    for (const lane of chosen)
      results[lane.name][label].canonicalUnchanged =
        canonicalFiles(capture) == canonical;
  }
  const of = (how) =>
    builds
      .filter((build) => build.how == how)
      .map(({ kind, where }) => (where ? `${where} ${kind}` : kind))
      .sort();
  const matrix = {
    scaffolds: of("scaffold"),
    starters: of("starter"),
    mongodb: of("mongodb"),
    consumers: [...consumers].sort(),
    gateways: [...gateways].sort(),
  };
  return { results, matrix };
};

// Where a locked @blossm package came from, against where it is to come
// from: an archive this run packed, or the registry, and in registry mode
// the version the release's workspace manifest names. An entry says where
// its lane takes it from; otherwise the mode does.
const registryOrigin = /^https:\/\/registry\.npmjs\.org\//;
const fromRegistry = (resolved, origin) =>
  registryOrigin.test(resolved) ||
  Boolean(origin && resolved.startsWith(`${origin}/`));
export const provenance = (label, { name, version, resolved, from }, run) => {
  if (
    (from ?? (run.mode == "candidate" ? "archive" : "registry")) == "archive"
  ) {
    const file = resolved?.startsWith("file:")
      ? resolved.slice("file:".length).replace(/#.*$/, "")
      : null;
    const archive = run.packed.find((packed) => packed.file == file);
    if (!archive)
      return [
        `${label}: ${name} is not from this run's archives but from ${file ? "another source" : "the registry"}`,
      ];
    if (archive.name != name)
      return [`${label}: ${name} is locked to the archive of ${archive.name}`];
  } else {
    if (!fromRegistry(resolved ?? "", run.origin))
      return [
        `${label}: ${name} is not from the registry but ${resolved ?? "nowhere"}`,
      ];
    // The registry's own archive of this package at this version.
    if (
      !new URL(resolved).pathname.endsWith(
        `/${name}/-/${name.split("/").at(-1)}-${version}.tgz`,
      )
    )
      return [`${label}: ${name} ${version} is locked to ${resolved}`];
    if (!run.versions) return [];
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
  for (const { name, integrity, published } of report.archives ?? [])
    if (published !== undefined && integrity != published)
      found.push(
        `${name}: archive integrity ${integrity}, not the published ${published}`,
      );
  // In registry mode the CLI the consumer installed is the published
  // archive, with the integrity it publishes; its origin is held with
  // every other lock's.
  if (report.mode == "registry") {
    const { published } = report;
    const cli = report.consumer?.locked.find(
      ({ name }) => name == "@blossm/cli",
    );
    if (!cli) found.push("consumer: @blossm/cli is not locked");
    else if (cli.integrity != published)
      found.push(
        `consumer: @blossm/cli locked with ${cli.integrity}, not the published ${published}`,
      );
  }
  if (report.matrix) {
    for (const [what, wanted] of Object.entries(expectedMatrix)) {
      const had = report.matrix[what] ?? [];
      if (JSON.stringify(had) != JSON.stringify(wanted))
        found.push(
          `matrix: ${what} are ${had.join(", ") || "none"}, not ${wanted.join(", ")}`,
        );
    }
  }
  for (const line of report.project ?? []) found.push(`project: ${line}`);
  // Every bundle record is gated: as a candidate this checkout packs to its
  // bytes again, or installed from its own archive and inspected.
  for (const key of report.bundle ?? [])
    if (
      !(report.archives ?? []).some(
        ({ name, version }) => `${name}@${version}` == key,
      ) &&
      !report.bundled?.[key]
    )
      found.push(`bundle: no gate covers ${key}`);
  for (const [key, inspected] of Object.entries(report.bundled ?? {})) {
    const name = key.slice(0, key.lastIndexOf("@"));
    if (inspected.version != key.slice(name.length + 1))
      found.push(`bundled ${key}: installed ${inspected.version}`);
    if (!inspected.reached?.[name])
      found.push(`bundled ${key}: ${name} not reached`);
    for (const what of judged)
      for (const item of inspected[what] ?? [])
        found.push(`bundled ${key}: ${what} ${item}`);
  }
  for (const entry of report.consumer?.locked ?? [])
    found.push(...provenance("consumer", entry, report));
  for (const [lane, builds] of [
    ["", report.kinds],
    ["overlay ", report.overlay?.kinds ?? {}],
  ])
    for (const [label, build] of Object.entries(builds)) {
      const start = found.length;
      found.push(...(build.found ?? []));
      if (build.canonicalUnchanged === false)
        found.push(`${label}: the generated build was changed`);
      for (const what of ["lock", "httpDependencyLock"])
        for (const [key, value] of Object.entries(build[what] ?? {}))
          if (value === false) found.push(`${label}: ${what} ${key} is false`);
      for (const key of judged)
        for (const item of build[key]) found.push(`${label}: ${key} ${item}`);
      for (const [step, result] of Object.entries(build.tests ?? {}))
        if (result != "pass") found.push(`${label}: npm ${step} ${result}`);
      if (build.imported != "pass")
        found.push(`${label}: import ${build.imported}`);
      else if (build.refused != (expected[recorded(label)] ?? 0))
        found.push(
          `${label}: its start reached for the network ${build.refused} times, not the ${expected[recorded(label)] ?? 0} recorded`,
        );
      const backend = backendOf(label);
      const wanted = (
        expectedBackends[`${label.split(" ")[0]} ${backend}`] ?? []
      )
        .map((part) => `@blossm/${backend}-${part}`)
        .sort();
      const had = Object.keys(build.reached ?? {})
        .filter((name) => /^@blossm\/(mongodb|postgres)-/.test(name))
        .sort();
      if (JSON.stringify(had) != JSON.stringify(wanted))
        found.push(
          `${label}: reaches backend packages ${had.join(", ") || "none"}, not ${wanted.join(", ") || "none"}`,
        );
      for (const [name, version] of Object.entries(build.needs))
        if (version == "MISSING") found.push(`${label}: ${name} not reached`);
      for (const entry of build.locked)
        found.push(...provenance(label, entry, report));
      for (let at = start; at < found.length; at++)
        found[at] = `${lane}${found[at]}`;
    }
  // One version of a package has one integrity across the locks of one
  // source: the frozen builds take the committed integrity, the consumer
  // and the overlay this run's archives.
  for (const family of report.overlay
    ? [
        Object.values(report.kinds).map(({ locked }) => locked),
        [
          report.consumer?.locked ?? [],
          ...Object.values(report.overlay.kinds).map(({ locked }) => locked),
        ],
      ]
    : [
        [
          report.consumer?.locked ?? [],
          ...Object.values(report.kinds).map(({ locked }) => locked),
        ],
      ]) {
    const seen = new Map();
    for (const locked of family)
      for (const { name, version, integrity } of locked) {
        const key = `${name}@${version}`;
        if (seen.has(key) && seen.get(key) != integrity)
          found.push(`${key}: locked with two integrities`);
        seen.set(key, integrity);
      }
  }
  return found;
};

// The published CLI's archive, as npm fetches it, beside the integrity
// the registry publishes for it.
const packPublished = (box, version) => {
  const [cliPack] = JSON.parse(
    npm(box, ["pack", `@blossm/cli@${version}`, "--json"], box.at.archives)
      .stdout,
  );
  assert.equal(cliPack.version, version);
  const published = JSON.parse(
    npm(
      box,
      ["view", `@blossm/cli@${version}`, "dist", "--json"],
      box.at.archives,
    ).stdout,
  ).integrity;
  return {
    name: cliPack.name,
    version: cliPack.version,
    files: cliPack.entryCount,
    integrity: sha512(join(box.at.archives, cliPack.filename)),
    published,
  };
};

// The integrity the registry publishes for a package at a version, or null
// where it answers that there is no such version. Any other answer fails.
const registryIntegrity = async (
  name,
  version,
  origin = "https://registry.npmjs.org",
) => (await versionDist(origin, name, version))?.integrity ?? null;

// What a run does to the world, each replaced by a stand-in in the gate's
// own tests; everything between them is the gate as it runs.
const io = {
  tools,
  registryIntegrity,
  packCandidates,
  packPublished,
  installConsumer,
  blossm,
  npm: runNpm,
};

// One run of the gate, as its report: what it found and every way it
// failed, under `failures`.
// `bundle` is a release bundle's directory and records: its versions are
// the release plan, and its archives those packages' candidates. `origin`
// is a registry read in place of the canonical one, such as a stand-in.
export const check = async (mode, { version, bundle, origin }, given = io) => {
  const plan = (bundle?.records ?? []).map(
    ({ name, version }) => `${name}@${version}`,
  );
  const started = Date.now();
  const box = sandbox(origin);
  try {
    const npmVersion = given.tools(box);
    const workspace = workspacePackages();
    let cliSpec, overrides, archives, packed, versions, published, candidates;
    const bundled = {};
    if (mode == "registry") {
      // npm fetches the archive to compare with the registry's integrity;
      // the consumer then gets the CLI through npm's own registry path.
      const archive = given.packPublished(box, version);
      published = archive.published;
      archives = [archive];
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
      candidates = given.packCandidates(box);
      // A bundled package is installed from the bundle's bytes, which this
      // checkout must pack to again.
      for (const record of bundle?.records ?? []) {
        const candidate = candidates.find(
          ({ name, version }) =>
            name == record.name && version == record.version,
        );
        if (!candidate) continue;
        assert.equal(
          candidate.integrity,
          record.integrity,
          `${record.name}@${record.version}: the bundle's archive is not what this checkout packs`,
        );
        candidate.file = join(bundle.dir, record.file);
      }
      cliSpec = `file:${candidates.find(({ name }) => name == "@blossm/cli").file}`;
      overrides = overridesOf(candidates);
      // Every other bundled package is gated on its own bundled archive.
      const outside = (bundle?.records ?? [])
        .filter(
          (record) =>
            !candidates.some(
              ({ name, version }) =>
                name == record.name && version == record.version,
            ),
        )
        .map((record) => ({ ...record, file: join(bundle.dir, record.file) }));
      const all = overridesOf([...candidates, ...outside]);
      for (const record of outside)
        bundled[`${record.name}@${record.version}`] = inspectArchive(
          box,
          record,
          all,
          given,
        );
      packed = candidates.map(({ name, file }) => ({ name, file }));
      archives = candidates.map(({ name, version, files, integrity }) => ({
        name,
        version,
        files,
        integrity,
      }));
    }
    const consumer = given.installConsumer(box, cliSpec, overrides);
    const consumerLocked = lockedBlossm(
      join(box.at.consumer, "package-lock.json"),
    );
    const cli = readJson(join(consumer.installed, "package.json"));
    const { stand, profiles } = await initProfiles(box, consumer, given);
    const project = checkAndPlan(box, consumer, stand, profiles, given);
    const builds = prepareBuilds(box, consumer, stand, given);
    // Each registry answer once.
    const answers = new Map();
    const registry = (name, version) => {
      const key = `${name}@${version}`;
      if (!answers.has(key))
        answers.set(key, given.registryIntegrity(name, version, origin));
      return answers.get(key);
    };
    const { results, matrix } = await generate(
      box,
      consumer,
      builds,
      // Published, every locked @blossm package is the registry's; a
      // candidate run installs the bundle's archives in their place.
      mode == "registry"
        ? [
            lanes.frozen({
              consumer,
              run: { plan: [], archives: [], published: registry },
              origin,
            }),
          ]
        : [
            lanes.frozen({
              consumer,
              run: { plan, archives: candidates, published: registry },
            }),
            lanes.overlay({ candidates }),
          ],
      given,
    );
    const shown = (builds) =>
      Object.fromEntries(
        Object.entries(builds).map(([kind, build]) => [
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
            unparsed: build.unparsed,
            unwalkable: build.unwalkable,
            misnamed: build.misnamed,
            imported: build.imported,
            refused: build.refused,
            tests: build.tests,
            ...(build.lock && { lock: build.lock }),
            ...(build.httpDependencyLock && {
              httpDependencyLock: build.httpDependencyLock,
            }),
            canonicalUnchanged: build.canonicalUnchanged,
            locked: build.locked.map(({ name, version, resolved }) => ({
              name,
              version,
              from: resolved?.startsWith("file:") ? "archive" : "registry",
            })),
          },
        ]),
      );
    const asked = readFileSync(box.env.STAND_IN_ASKED, "utf8")
      .trim()
      .split("\n");
    const report = {
      mode,
      cli: cli.version,
      node: process.version,
      npm: npmVersion,
      archives,
      consumer: {
        source: mode,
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
      ...(Object.keys(bundled).length && { bundled }),
      kinds: shown(results.kinds),
      ...(results.overlay && {
        overlay: {
          proves:
            "the workspace's archives install and run together; not the committed locks",
          kinds: shown(results.overlay),
        },
      }),
    };
    report.failures = failures({
      mode,
      origin,
      bundle: plan,
      bundled,
      archives,
      published,
      project,
      matrix,
      packed,
      versions,
      consumer: { locked: consumerLocked },
      kinds: results.kinds,
      ...(results.overlay && { overlay: { kinds: results.overlay } }),
    });
    // Known limit: a file of the build that nothing the build runs
    // reaches is not judged; its unresolved literal imports are listed.
    report.unusedUnresolved = Object.fromEntries(
      Object.entries(results.kinds)
        .filter(([, build]) => build.unused.length)
        .map(([kind, build]) => [kind, build.unused]),
    );
    report.seconds = Math.round((Date.now() - started) / 1000);
    return report;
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
  else if (mode == "registry" || mode == "candidate") {
    const report = await check(mode, {
      version:
        option("version") ?? readJson(join(cliDir, "package.json")).version,
      // The release bundle the version hook packed; none unless given.
      bundle: option("bundle") && {
        dir: resolve(option("bundle")),
        ...readJson(join(resolve(option("bundle")), "bundle.json")),
      },
      // A registry read in place of the canonical one, such as a stand-in.
      origin: option("registry"),
    });
    const text = `${JSON.stringify(report, null, 2)}\n`;
    if (option("report")) writeFileSync(resolve(option("report")), text);
    process.stdout.write(text);
    if (report.failures.length) {
      process.stderr.write(
        `The archives failed the consumer gate:\n${report.failures.join("\n")}\n`,
      );
      process.exitCode = 1;
    }
  } else {
    process.stderr.write(
      "Usage: check_archive_consumer.js registry [--version <v>] [--registry <url>] [--report <file>] | candidate [--bundle <dir>] [--report <file>]\n",
    );
    process.exitCode = 64;
  }
}
