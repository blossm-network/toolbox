import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Every entry of a Yarn Classic lockfile: the selectors it answers, such as
// `@scope/name@^1`, the package they name, and what they resolved to. Yarn
// writes a local archive relative to the lockfile; it is given absolute.
export default (lockfile) =>
  readFileSync(lockfile, "utf8")
    .split(/\n\n/)
    .flatMap((block) => {
      const head = block.match(/^([^\s#].*):$/m)?.[1];
      if (!head) return [];
      const selectors = head
        .split(", ")
        .map((selector) => selector.replace(/^"(.*)"$/, "$1"));
      const resolved = block.match(/^\s+resolved "([^"]+)"/m)?.[1];
      const local = resolved?.match(/^file:([^#]+)(#.*)?$/);
      return [
        {
          selectors,
          name: selectors[0].slice(0, selectors[0].indexOf("@", 1)),
          version: block.match(/^\s+version "([^"]+)"/m)?.[1],
          resolved: local
            ? `file:${resolve(dirname(lockfile), local[1])}${local[2] ?? ""}`
            : resolved,
          integrity: block.match(/^\s+integrity (\S+)/m)?.[1] ?? null,
        },
      ];
    });
