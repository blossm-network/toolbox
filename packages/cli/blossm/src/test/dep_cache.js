import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const LOCKFILE = "package-lock.json";

const installed = (root, name) => {
  try {
    return JSON.parse(
      fs.readFileSync(
        path.join(root, "node_modules", name, "package.json"),
        "utf8",
      ),
    ).version;
  } catch {
    return undefined;
  }
};

// Whether the tree installed under `root` can run a manifest: every package
// the procedure runs with at the exact version named, as a generated
// manifest names only exact versions, and every package only its suites use
// at whichever version is there.
const satisfied = (manifest, root) =>
  Object.entries(manifest.dependencies ?? {}).every(
    ([name, version]) => installed(root, name) == version,
  ) &&
  Object.keys(manifest.devDependencies ?? {}).every((name) =>
    installed(root, name),
  );

// Gives the staged procedure in `dir` its node_modules, as a link.
//
// An installed tree in `roots` that already holds everything the procedure's
// manifest names is linked as it is: a workspace that installs its
// procedures' packages at its root, or the Blossm repository itself.
// Otherwise the procedure's lock is installed once into `cache`, under the
// hash of the lock's bytes, and every procedure with that same lock links
// the one install. Nothing is installed into the procedure's own source.
export default ({ dir, cache, roots = [], exec = execFileSync }) => {
  const link = (modules) =>
    fs.symlinkSync(modules, path.join(dir, "node_modules"), "dir");
  fs.rmSync(path.join(dir, "node_modules"), { recursive: true, force: true });

  const manifest = JSON.parse(
    fs.readFileSync(path.join(dir, "package.json"), "utf8"),
  );
  const root = roots.find((root) => satisfied(manifest, root));
  if (root) return link(path.join(root, "node_modules"));

  const key = crypto
    .createHash("sha256")
    .update(fs.readFileSync(path.join(dir, LOCKFILE)))
    .digest("hex");
  const made = path.join(cache, key);
  if (!fs.existsSync(path.join(made, "node_modules"))) {
    // Installed beside its place and moved there whole, so an install that
    // was cut short is never taken for a finished one.
    fs.mkdirSync(cache, { recursive: true });
    const next = fs.mkdtempSync(`${made}.`);
    try {
      for (const file of ["package.json", LOCKFILE])
        fs.copyFileSync(path.join(dir, file), path.join(next, file));
      exec("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], {
        cwd: next,
        stdio: ["ignore", process.stderr, process.stderr],
      });
      fs.rmSync(made, { recursive: true, force: true });
      fs.renameSync(next, made);
    } finally {
      fs.rmSync(next, { recursive: true, force: true });
    }
  }
  link(path.join(made, "node_modules"));
};
