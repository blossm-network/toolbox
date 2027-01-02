// What a procedure's own source does, read without running it: which
// procedures it calls, which secrets and keys it uses, which events it
// emits, what its handlers are keyed by, and which tokens it can answer
// with. Read from the syntax tree of each entry file and of every file
// those import from beside them.
//
// A value is a string when the source states it, `undefined` when it is
// left out, and `null` when it is only known as the code runs. Nothing here
// decides what is wrong: `./index.js` holds these against the manifests.
import fs from "node:fs";
import path from "node:path";
import { parse } from "acorn";

// The files the generated service imports, by any kind of procedure.
export const SOURCE_FILES = [
  "main.js",
  "handlers.js",
  "deps.js",
  "normalize.js",
  "validate.js",
  "fill.js",
  "services.js",
];

// How a procedure reaches another: the kind it reaches, and which argument
// names it. `./functions.js` of each kind's entrypoint gives these.
const CALLS = {
  aggregateFn: ["event-store", 1],
  queryAggregatesFn: ["event-store", 0],
  countFn: ["event-store", 0],
  readFactFn: ["fact", 0],
  streamFactFn: ["fact", 0],
  commandFn: ["command", 0],
};

// What each operation of @blossm/gcp-kms does with a key, as `keys` in
// blossm.yaml names a use.
const KMS = {
  sign: "sign",
  signer: "sign",
  verify: "verify",
  publicKey: "verify",
  publicKeys: "verify",
  encrypt: "encrypt",
  decrypt: "decrypt",
};
const PACKAGES = ["@blossm/gcp-secret", "@blossm/gcp-kms"];

// What a command answers with beside its response.
const ANSWERS = ["tokens", "revoke"];

const walk = (node, visit, parent) => {
  if (!node || typeof node.type != "string") return;
  if (visit(node, parent) === false) return;
  for (const key in node) {
    const child = node[key];
    if (Array.isArray(child)) for (const item of child) walk(item, visit, node);
    else if (child && typeof child.type == "string") walk(child, visit, node);
  }
};

const keyOf = (property) =>
  property.type != "Property" || property.computed
    ? null
    : property.key.type == "Identifier"
      ? property.key.name
      : typeof property.key.value == "string"
        ? property.key.value
        : null;

// The members of an object literal by name. `open` when a spread or a
// computed key could add any other.
const members = (object) => {
  const out = { open: false, of: new Map() };
  for (const property of object.properties) {
    const key = keyOf(property);
    if (key == null) out.open = true;
    else out.of.set(key, property.value);
  }
  return out;
};

// The keys an object literal can have, with those of each object a spread
// may add: `{ a, ...(b && { c }) }` has a and c.
const keysOf = (node, keys = []) => {
  if (!node) return keys;
  if (node.type == "ObjectExpression")
    for (const property of node.properties)
      if (property.type == "SpreadElement") keysOf(property.argument, keys);
      else if (keyOf(property) != null) keys.push(keyOf(property));
  if (node.type == "LogicalExpression") keysOf(node.right, keys);
  if (node.type == "ConditionalExpression") {
    keysOf(node.consequent, keys);
    keysOf(node.alternate, keys);
  }
  if (node.type == "AwaitExpression") keysOf(node.argument, keys);
  return keys;
};

const readFile = (dir, file) => {
  const source = fs.readFileSync(path.join(dir, file), "utf8");
  const tree = parse(source, {
    ecmaVersion: "latest",
    sourceType: "module",
    locations: true,
    allowHashBang: true,
  });
  // What each name at the top of the file is: an import, or a constant.
  const imports = new Map();
  const constants = new Map();
  const relative = [];
  let exported;
  for (const node of tree.body) {
    if (node.type == "ImportDeclaration") {
      for (const specifier of node.specifiers)
        imports.set(specifier.local.name, {
          from: node.source.value,
          member:
            specifier.type == "ImportDefaultSpecifier"
              ? "default"
              : specifier.type == "ImportNamespaceSpecifier"
                ? "*"
                : specifier.imported.name,
        });
    } else if (node.type == "VariableDeclaration" && node.kind == "const") {
      for (const { id, init } of node.declarations)
        if (id.type == "Identifier" && init) constants.set(id.name, init);
    } else if (node.type == "ExportDefaultDeclaration")
      exported = node.declaration;
  }
  walk(tree, (node) => {
    if (
      /^(Import|Export)/.test(node.type) &&
      node.source?.type == "Literal" &&
      /^\.\.?\//.test(node.source.value)
    )
      relative.push(node.source.value);
  });
  if (exported?.type == "Identifier" && constants.has(exported.name))
    exported = constants.get(exported.name);
  return { file, tree, imports, constants, relative, exported };
};

// The entry files there are, and every file beside them they import, each
// parsed. A file that does not parse, or an import that is not there, is a
// problem and not a reason to stop.
const readSources = (dir, entries) => {
  const sources = new Map();
  const problems = [];
  const queue = entries.filter((file) => fs.existsSync(path.join(dir, file)));
  while (queue.length) {
    const file = queue.shift();
    if (sources.has(file)) continue;
    let source;
    try {
      source = readFile(dir, file);
    } catch (error) {
      problems.push({ file, message: `does not parse: ${error.message}` });
      continue;
    }
    sources.set(file, source);
    for (const specifier of source.relative) {
      const next = path.normalize(path.join(path.dirname(file), specifier));
      // What is outside the procedure is not built into it.
      if (next.startsWith("..") || !/\.[cm]?js$/.test(next)) continue;
      if (fs.existsSync(path.join(dir, next))) queue.push(next);
      else
        problems.push({
          file,
          message: `imports ${specifier}, which is not there`,
        });
    }
  }
  return { sources, problems };
};

// `config` is the procedure's blossm.yaml, `network` the workspace's own.
export const extractEffects = (
  dir,
  config = {},
  { network, entries = SOURCE_FILES } = {},
) => {
  const { sources, problems } = readSources(dir, entries);
  const own = {
    DOMAIN: config.domain,
    SERVICE: config.service,
    NETWORK: network,
  };

  const value = (node, source, depth = 0) => {
    if (!node || depth > 8) return null;
    switch (node.type) {
      case "Literal":
        return typeof node.value == "string" ? node.value : null;
      case "TemplateLiteral":
        return node.expressions.length ? null : node.quasis[0].value.cooked;
      case "Identifier":
        return source.constants.has(node.name)
          ? value(source.constants.get(node.name), source, depth + 1)
          : null;
      case "MemberExpression":
        return !node.computed &&
          node.object.type == "MemberExpression" &&
          node.object.object.name == "process" &&
          node.object.property.name == "env" &&
          Object.hasOwn(own, node.property.name)
          ? (own[node.property.name] ?? null)
          : null;
      // `state.service || "core"`: what is written is what it falls back to.
      case "LogicalExpression":
        return node.operator == "&&"
          ? null
          : (value(node.left, source, depth + 1) ??
              value(node.right, source, depth + 1));
      default:
        return null;
    }
  };

  // The named members of a call's argument, each as a value.
  const named = (argument, names, source) => {
    if (!argument) return {};
    if (argument.type != "ObjectExpression")
      return Object.fromEntries(names.map((name) => [name, null]));
    const { open, of } = members(argument);
    return Object.fromEntries(
      names.map((name) => [
        name,
        of.has(name) ? value(of.get(name), source) : open ? null : undefined,
      ]),
    );
  };

  // What a callee is of @blossm/gcp-secret or @blossm/gcp-kms, through a
  // local name, a member of one, or a member of what a file beside exports:
  // `deps.signer` where deps.js has `signer: gcpKms.signer`.
  const vendor = (callee, source, depth = 0) => {
    if (!callee || depth > 4) return null;
    if (callee.type == "Identifier") {
      const imported = source.imports.get(callee.name);
      if (imported && PACKAGES.includes(imported.from))
        return { from: imported.from, member: imported.member };
      if (source.constants.has(callee.name))
        return vendor(source.constants.get(callee.name), source, depth + 1);
      return null;
    }
    // A function that only hands its arguments on.
    if (/FunctionExpression$/.test(callee.type)) {
      const body =
        callee.body.type == "BlockStatement"
          ? callee.body.body.length == 1 &&
            callee.body.body[0].type == "ReturnStatement"
            ? callee.body.body[0].argument
            : null
          : callee.body;
      return body?.type == "CallExpression"
        ? vendor(body.callee, source, depth + 1)
        : null;
    }
    if (
      callee.type != "MemberExpression" ||
      callee.computed ||
      callee.object.type != "Identifier"
    )
      return null;
    const imported = source.imports.get(callee.object.name);
    if (!imported) return null;
    if (PACKAGES.includes(imported.from))
      return { from: imported.from, member: callee.property.name };
    if (imported.member != "default" || !imported.from.startsWith("."))
      return null;
    const beside = sources.get(
      path.normalize(path.join(path.dirname(source.file), imported.from)),
    );
    if (beside?.exported?.type != "ObjectExpression") return null;
    const member = members(beside.exported).of.get(callee.property.name);
    return member ? vendor(member, beside, depth + 1) : null;
  };

  const effects = {
    files: [...sources.keys()],
    problems,
    calls: [],
    secrets: [],
    keys: [],
    emits: [],
    // Per answer: whether any source names it, and the `type` of each entry
    // it can hold, or null when one is only known as the code runs.
    answers: Object.fromEntries(
      ANSWERS.map((name) => [name, { named: false, types: new Set() }]),
    ),
    handlers: null,
  };

  for (const source of sources.values()) {
    const at = (node) => ({ file: source.file, line: node.loc.start.line });
    const carried = new Set();
    walk(source.tree, (node) => {
      if (
        (node.type == "Identifier" && ANSWERS.includes(node.name)) ||
        (node.type == "Literal" && ANSWERS.includes(node.value))
      )
        effects.answers[
          node.type == "Identifier" ? node.name : node.value
        ].named = true;

      if (node.type == "CallExpression") {
        const name =
          node.callee.type == "Identifier"
            ? node.callee.name
            : node.callee.type == "MemberExpression" && !node.callee.computed
              ? node.callee.property.name
              : undefined;
        if (Object.hasOwn(CALLS, name)) {
          const [procedure, index] = CALLS[name];
          // An event written out in a call to another command is handed on.
          if (name == "commandFn")
            walk(node, (inner) => {
              if (inner.type == "ObjectExpression") carried.add(inner);
            });
          effects.calls.push({
            fn: name,
            procedure,
            ...named(
              node.arguments[index],
              ["name", "domain", "service", "network"],
              source,
            ),
            ...at(node),
          });
        }
        const used = vendor(node.callee, source);
        if (used?.from == "@blossm/gcp-secret" && used.member == "get")
          effects.secrets.push({
            name: value(node.arguments[0], source),
            ...at(node),
          });
        if (used?.from == "@blossm/gcp-kms" && Object.hasOwn(KMS, used.member))
          effects.keys.push({
            use: KMS[used.member],
            ...named(node.arguments[0], ["ring", "key"], source),
            ...at(node),
          });
      }

      if (node.type != "ObjectExpression") return;
      const { of } = members(node);
      for (const name of ANSWERS) {
        if (!of.has(name)) continue;
        const answer = effects.answers[name];
        const list = of.get(name);
        const types =
          list.type == "ArrayExpression"
            ? list.elements.map((element) =>
                element?.type == "ObjectExpression"
                  ? value(members(element).of.get("type"), source)
                  : null,
              )
            : [null];
        if (!answer.types || types.includes(null)) answer.types = null;
        else for (const type of types) answer.types.add(type);
      }
      // An emitted event names an action and carries a root or a payload.
      if (of.has("action") && (of.has("root") || of.has("payload")))
        effects.emits.push({
          action: value(of.get("action"), source),
          domain: of.has("domain")
            ? value(of.get("domain"), source)
            : undefined,
          service: of.has("service")
            ? value(of.get("service"), source)
            : undefined,
          payload:
            of.get("payload")?.type == "ObjectExpression"
              ? keysOf(of.get("payload"))
              : null,
          carried: carried.has(node),
          ...at(node),
        });
    });
  }

  // handlers.js: an event store's by action, a projection's by service and
  // then domain. Null where a key is only known as the code runs.
  const handlers = sources.get("handlers.js")?.exported;
  if (handlers?.type == "ObjectExpression") {
    const top = members(handlers);
    effects.handlers = top.open
      ? null
      : Object.fromEntries(
          [...top.of].map(([key, inner]) => {
            const nested =
              inner.type == "ObjectExpression" ? members(inner) : null;
            return [key, nested && !nested.open ? [...nested.of.keys()] : null];
          }),
        );
  }
  return effects;
};
