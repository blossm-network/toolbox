import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// A scalar as Yarn writes it: bare, or quoted as JSON when it needs quotes,
// as an integrity of several hashes does.
const scalar = (raw) => (raw?.startsWith('"') ? JSON.parse(raw) : raw);

// An entry header's keys as Yarn 1.22.22's lockfile tokenizer reads them:
// separated by commas with or without spaces, each quoted as JSON, ending at
// the first quote not escaped, or bare, from a letter, slash, dot or hyphen
// up to a colon, space or comma, and not read as `true` or `false`. The
// header ends in a colon. Anything else is not an entry's header.
const keys = (header) => {
  const found = [];
  let rest = header;
  for (;;) {
    rest = rest.replace(/^ +/, "");
    if (rest[0] == '"') {
      let end = 1;
      while (
        end < rest.length &&
        !(rest[end] == '"' && !(rest[end - 1] == "\\" && rest[end - 2] != "\\"))
      )
        end++;
      try {
        found.push(JSON.parse(rest.slice(0, end + 1)));
      } catch {
        return null;
      }
      rest = rest.slice(end + 1);
    } else {
      const bare = rest.match(/^[a-zA-Z/.-][^: ,]*/)?.[0];
      if (!bare || /^(true|false)/.test(bare)) return null;
      found.push(bare);
      rest = rest.slice(bare.length);
    }
    rest = rest.replace(/^ +/, "");
    if (/^: *$/.test(rest)) return found;
    if (rest[0] != ",") return null;
    rest = rest.slice(1);
  }
};

// Every entry of a Yarn Classic lockfile: the selectors it answers, such as
// `@scope/name@^1`, the package they name, and what they resolved to. Yarn
// writes a local archive relative to the lockfile; it is given absolute.
// `block` is the entry's own text, from its header to its last field, with
// LF line endings, for comparing whole entries. An entry starts at every
// unindented line that is not a comment, as it does for Yarn, blank line
// before it or not; a line Yarn would read otherwise is refused.
export default (lockfile) => {
  const text = readFileSync(lockfile, "utf8").replaceAll("\r\n", "\n");
  const lines = text.split("\n");
  const refuse = (at) => {
    throw new Error(
      `${lockfile} line ${at + 1} is not a Yarn lock entry: ${lines[at]}`,
    );
  };
  const blocks = [];
  lines.forEach((line, at) => {
    // Yarn also ends a line at a lone carriage return.
    if (line.includes("\r")) refuse(at);
    if (line.startsWith("#")) return;
    if (line == "" || line.startsWith(" ")) {
      if (blocks.length) blocks.at(-1).lines.push(line);
      else if (line) refuse(at);
      return;
    }
    const selectors = keys(line);
    if (!selectors) refuse(at);
    blocks.push({ selectors, lines: [line] });
  });
  return blocks.map(({ selectors, lines }) => {
    const block = lines.join("\n").replace(/\n+$/, "");
    // An entry's own fields; its dependencies are indented further.
    const field = (key) =>
      scalar(block.match(new RegExp(`^  ${key} (.+)$`, "m"))?.[1]);
    // A map of what it asks for in turn, by name: its lines below the key,
    // indented further.
    const map = (key) =>
      Object.fromEntries(
        [
          ...(
            block.match(new RegExp(`^  ${key}:\n((?:    .+\n?)*)`, "m"))?.[1] ??
            ""
          ).matchAll(/^ {4}("[^"]+"|\S+) (.+)$/gm),
        ].map(([, name, spec]) => [scalar(name), scalar(spec)]),
      );
    const resolved = field("resolved");
    const local = resolved?.match(/^file:([^#]+)(#.*)?$/);
    return {
      block,
      selectors,
      name: selectors[0].slice(0, selectors[0].indexOf("@", 1)),
      version: field("version"),
      resolved: local
        ? `file:${resolve(dirname(lockfile), local[1])}${local[2] ?? ""}`
        : resolved,
      integrity: field("integrity") ?? null,
      dependencies: map("dependencies"),
      optionalDependencies: map("optionalDependencies"),
    };
  });
};
