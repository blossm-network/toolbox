import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// A scalar as Yarn writes it: bare, or quoted as JSON when it needs quotes,
// as an integrity of several hashes does.
const scalar = (raw) => (raw?.startsWith('"') ? JSON.parse(raw) : raw);

// Every entry of a Yarn Classic lockfile: the selectors it answers, such as
// `@scope/name@^1`, the package they name, and what they resolved to. Yarn
// writes a local archive relative to the lockfile; it is given absolute.
// `block` is the entry's own text as written, from its selector line to its
// last field, for comparing whole entries.
export default (lockfile) =>
  readFileSync(lockfile, "utf8")
    .split(/\n\n/)
    .flatMap((block) => {
      const line = block.match(/^([^\s#].*):$/m);
      if (!line) return [];
      const head = line[1];
      const selectors = head.split(", ").map(scalar);
      // An entry's own fields; its dependencies are indented further.
      const field = (key) =>
        scalar(block.match(new RegExp(`^  ${key} (.+)$`, "m"))?.[1]);
      // A map of what it asks for in turn, by name: its lines below the key,
      // indented further.
      const map = (key) =>
        Object.fromEntries(
          [
            ...(
              block.match(
                new RegExp(`^  ${key}:\n((?:    .+\n?)*)`, "m"),
              )?.[1] ?? ""
            ).matchAll(/^ {4}("[^"]+"|\S+) (.+)$/gm),
          ].map(([, name, spec]) => [scalar(name), scalar(spec)]),
        );
      const resolved = field("resolved");
      const local = resolved?.match(/^file:([^#]+)(#.*)?$/);
      return [
        {
          block: block.slice(line.index).replace(/\n+$/, ""),
          selectors,
          name: selectors[0].slice(0, selectors[0].indexOf("@", 1)),
          version: field("version"),
          resolved: local
            ? `file:${resolve(dirname(lockfile), local[1])}${local[2] ?? ""}`
            : resolved,
          integrity: field("integrity") ?? null,
          dependencies: map("dependencies"),
          optionalDependencies: map("optionalDependencies"),
        },
      ];
    });
