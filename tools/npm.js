// npm's own entrypoint: the `npm` first on PATH, through any link, run with
// this Node. Where an installation keeps npm differs (nvm, Homebrew), so it
// is never found from where Node is.
import { existsSync, realpathSync } from "node:fs";
import { delimiter, join } from "node:path";

export const npmCli = (path = process.env.PATH ?? "") => {
  const found = path
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, "npm"))
    .find((file) => existsSync(file));
  if (!found) throw new Error("npm is not on PATH.");
  return realpathSync(found);
};
