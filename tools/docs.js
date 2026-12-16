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

const fence = /^\s*(```|~~~)/;
const marker = /^<!-- owner-excerpt: ([a-z0-9-]+) -->$/;

// Lines outside fenced code, numbered from 1.
const prose = (text) => {
  let open = false;
  return text.split("\n").flatMap((line, index) => {
    if (fence.test(line)) {
      open = !open;
      return [];
    }
    return open ? [] : [{ line, number: index + 1 }];
  });
};

const anchors = (text) => {
  const seen = new Map();
  const result = new Set();
  for (const { line } of prose(text)) {
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!heading) continue;
    const base = slug(heading[1]);
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    result.add(count ? `${base}-${count}` : base);
  }
  return result;
};

// Every local link and heading anchor in the tracked Markdown files resolves,
// and every owner-excerpt marker is unique in its file and stands directly
// before a fenced block, so another guide can quote that block by its id.
export const checkDocs = (root, files) => {
  const errors = [];
  const cache = new Map();
  const anchorsOf = (file) => {
    if (!cache.has(file))
      cache.set(file, anchors(readFileSync(join(root, file), "utf8")));
    return cache.get(file);
  };
  for (const file of files.filter((file) => file.endsWith(".md"))) {
    const text = readFileSync(join(root, file), "utf8");
    const lines = text.split("\n");
    const ids = new Set();
    lines.forEach((line, index) => {
      const mark = marker.exec(line.trim());
      if (!mark) {
        if (line.trim().startsWith("<!-- owner-excerpt"))
          errors.push(`${file}:${index + 1}: malformed owner-excerpt marker`);
        return;
      }
      if (ids.has(mark[1]))
        errors.push(`${file}:${index + 1}: owner-excerpt ${mark[1]} repeated`);
      ids.add(mark[1]);
      if (!fence.test(lines[index + 1] || ""))
        errors.push(
          `${file}:${index + 1}: owner-excerpt ${mark[1]} is not followed by a fenced block`,
        );
    });
    for (const { line, number } of prose(text)) {
      const stripped = line.replace(/`[^`]*`/g, "");
      for (const [, target] of stripped.matchAll(
        /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g,
      )) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        const [path, anchor] = target.split("#");
        const linked = path
          ? path.startsWith("/")
            ? path.slice(1)
            : join(dirname(file), decodeURIComponent(path))
          : file;
        if (path && !existsSync(join(root, linked))) {
          errors.push(`${file}:${number}: ${target} does not exist`);
          continue;
        }
        if (
          anchor !== undefined &&
          linked.endsWith(".md") &&
          !anchorsOf(linked).has(decodeURIComponent(anchor))
        )
          errors.push(`${file}:${number}: ${target} names no heading`);
      }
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
