import fs from "fs";

// The folder `blossm init` and every `blossm <procedure> init` write into:
// made if nothing is there, used if it is an empty folder, and refused
// otherwise, before anything is written. A link is refused whatever it points
// at, so nothing is written through one. Nothing already there is replaced.
export default (dir, shown) => {
  let found;
  try {
    found = fs.lstatSync(dir);
  } catch (error) {
    if (error.code != "ENOENT") throw error;
    return fs.mkdirSync(dir);
  }
  if (!found.isDirectory() || fs.readdirSync(dir).length)
    throw new Error(
      `${shown} is already there and is not an empty folder: init writes only into a new or empty folder, and wrote nothing.`,
    );
};
