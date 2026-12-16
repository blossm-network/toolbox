import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The anchor GitHub gives a heading: its text as rendered, lower case, with
// punctuation dropped and spaces made dashes; a repeat gets -1, -2 and so on.
const slug = (heading) =>
  heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");

// A fence opens with three or more backticks or tildes and is closed only
// by a run of the same character at least as long, with nothing after it.
// It may be indented, as one nested under a list item is.
const fence = /^\s*(`{3,}|~{3,})(.*)$/;
// A marker is a whole line of its own: it opens or closes the region
// another guide quotes by the id.
const marker = /^<!-- owner-excerpt:(start|end) ([a-z0-9-]+) -->$/;
const atx = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const setext = /^ {0,3}(=+|-+)\s*$/;
// A line a Setext underline cannot make a heading of.
const block = /^\s*($|[#>|<]|[-*+]\s|\d+[.)]\s)/;

// A line without its inline code spans, each opened and closed by a run of
// backticks of the same length.
const uncoded = (line) => line.replace(/(`+)(?:(?!\1)[\s\S])*?\1(?!`)/g, "");

// Each line with whether it is inside fenced code, a fence line counting as
// inside.
const lined = (text) => {
  let open;
  return text.split("\n").map((line, index) => {
    const found = fence.exec(line.trimEnd());
    let code = !!open;
    if (!open && found) {
      open = found[1];
      code = true;
    } else if (
      open &&
      found &&
      found[1][0] == open[0] &&
      found[1].length >= open.length &&
      !found[2].trim()
    )
      open = undefined;
    return { line, number: index + 1, code };
  });
};

const anchors = (text) => {
  const seen = new Map();
  const result = new Set();
  const lines = lined(text);
  lines.forEach(({ line, code }, index) => {
    if (code) return;
    // A Setext heading's text is the whole paragraph above its underline.
    const paragraph = [];
    for (let at = index - 1; at >= 0; at--) {
      const { line: above, code: inCode } = lines[at];
      if (inCode || block.test(above) || setext.test(above)) break;
      paragraph.unshift(above.trim());
    }
    const heading =
      atx.exec(line)?.[1] ??
      (setext.test(line) && paragraph.length ? paragraph.join(" ") : undefined);
    if (heading === undefined) return;
    const base = slug(heading);
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    result.add(count ? `${base}-${count}` : base);
  });
  return result;
};

// Every local link and heading anchor in the tracked Markdown files
// resolves, inline or by reference, and every owner-excerpt region is
// opened and closed by its own whole-line markers, outside fenced code,
// with no region inside another and each id once in the repository.
export const checkDocs = (root, files) => {
  const errors = [];
  const cache = new Map();
  const anchorsOf = (file) => {
    if (!cache.has(file))
      cache.set(file, anchors(readFileSync(join(root, file), "utf8")));
    return cache.get(file);
  };
  const ids = new Map();
  for (const file of files.filter((file) => file.endsWith(".md"))) {
    const text = readFileSync(join(root, file), "utf8");
    const at = (number, what) => errors.push(`${file}:${number}: ${what}`);
    let region;
    for (const { line, number, code } of lined(text)) {
      const mark = marker.exec(line.trim());
      if (!mark) {
        if (!code && /<!--\s*owner-excerpt/.test(uncoded(line)))
          at(number, "malformed owner-excerpt marker");
        continue;
      }
      const [, side, id] = mark;
      if (code) at(number, `owner-excerpt ${id} is inside a fenced block`);
      else if (side == "start") {
        if (region) at(number, `owner-excerpt ${id} is inside ${region.id}`);
        if (ids.has(id))
          at(number, `owner-excerpt ${id} is also at ${ids.get(id)}`);
        else ids.set(id, `${file}:${number}`);
        region = { id, number };
      } else if (region?.id != id)
        at(number, `owner-excerpt ${id} closes nothing open`);
      else region = undefined;
    }
    if (region) at(region.number, `owner-excerpt ${region.id} is not closed`);

    const all = lined(text);
    const links = all.flatMap(({ line, number, code }, index) => {
      if (code) return [];
      const stripped = uncoded(line);
      // A reference definition's target may be on the line after its label.
      const label = /^ {0,3}\[[^\]]+\]:\s*$/.test(stripped) && all[index + 1];
      const definition = /^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(
        label && !label.code ? `${stripped} ${label.line.trim()}` : stripped,
      );
      return [
        ...[...stripped.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)],
        ...(definition ? [definition] : []),
      ].map(([, target]) => ({ target, number }));
    });
    // A definition counts only where it gives a destination.
    const definitions = all.flatMap(({ line, code }, index) => {
      if (code) return [];
      const stripped = uncoded(line);
      const label = /^ {0,3}\[[^\]]+\]:\s*$/.test(stripped) && all[index + 1];
      const found = /^ {0,3}\[([^\]]+)\]:\s*<?[^\s>]+/.exec(
        label && !label.code ? `${stripped} ${label.line.trim()}` : stripped,
      );
      return found ? [found[1]] : [];
    });
    // Every reference use, `[text][label]` or `[label][]`, names a label
    // this file defines.
    const key = (label) => label.trim().replace(/\s+/g, " ").toLowerCase();
    const prose = all.filter(({ code }) => !code);
    const defined = new Set(definitions.map(key));
    for (const { line, number } of prose)
      for (const [, text, label] of uncoded(line).matchAll(
        /\[([^\]]+)\]\[([^\]]*)\]/g,
      ))
        if (!defined.has(key(label || text)))
          at(number, `[${label || text}] is not defined`);

    for (const { target, number } of links) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      const [path, anchor] = target.split("#");
      const linked = path
        ? path.startsWith("/")
          ? path.slice(1)
          : join(dirname(file), decodeURIComponent(path))
        : file;
      if (path && !existsSync(join(root, linked))) {
        at(number, `${target} does not exist`);
        continue;
      }
      if (
        anchor !== undefined &&
        linked.endsWith(".md") &&
        !anchorsOf(linked).has(decodeURIComponent(anchor))
      )
        at(number, `${target} names no heading`);
    }
  }
  return errors;
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const files = execFileSync("git", ["-C", root, "ls-files", "-z"], {
    encoding: "utf8",
  }).split("\0");
  const errors = checkDocs(root, files);
  for (const error of errors) console.error(error);
  process.exitCode = errors.length ? 1 : 0;
}
