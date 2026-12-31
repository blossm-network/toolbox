import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const packageNameFromPath = (loc) => {
  const marker = "node_modules/";
  const at = loc.lastIndexOf(marker);
  if (at < 0) return loc;
  return loc.slice(at + marker.length);
};

// Reads and validates an npm lockfileVersion 3 package-lock.json.
export const readLock = (lockfile) => {
  let data;
  try {
    data = JSON.parse(readFileSync(lockfile, "utf8"));
  } catch (error) {
    throw new Error(`${lockfile} is not valid JSON: ${error.message}`, {
      cause: error,
    });
  }
  if (
    !data ||
    typeof data != "object" ||
    Array.isArray(data) ||
    data.lockfileVersion !== 3 ||
    !data.packages ||
    typeof data.packages != "object" ||
    Array.isArray(data.packages)
  )
    throw new Error(`${lockfile} is not an npm lockfileVersion 3 file.`);
  return data;
};

// Every non-root package entry of an npm package-lock.json (lockfileVersion 3).
// Local archive paths are resolved relative to the lockfile's directory so
// callers can compare exact archive paths regardless of working directory.
export default (lockfile) => {
  const { packages } = readLock(lockfile);
  const baseDir = dirname(lockfile);
  const entries = [];
  for (const [loc, entry] of Object.entries(packages)) {
    if (loc === "") continue;
    if (!entry || typeof entry != "object" || Array.isArray(entry))
      throw new Error(`${lockfile} has an invalid package entry at ${loc}.`);
    const resolved = entry.resolved ?? null;
    const local =
      typeof resolved == "string"
        ? resolved.match(/^file:([^#]+)(#.*)?$/)
        : null;
    entries.push({
      path: loc,
      name: entry.name ?? packageNameFromPath(loc),
      version: entry.version ?? null,
      resolved: local
        ? `file:${resolve(baseDir, local[1])}${local[2] ?? ""}`
        : resolved,
      integrity: entry.integrity ?? null,
      dev: Boolean(entry.dev),
      optional: Boolean(entry.optional),
      devOptional: Boolean(entry.devOptional),
      peer: Boolean(entry.peer),
      inBundle: Boolean(entry.inBundle),
      link: Boolean(entry.link),
      dependencies: entry.dependencies ?? {},
      optionalDependencies: entry.optionalDependencies ?? {},
      raw: entry,
    });
  }
  return entries;
};
