import fs from "fs";

// The folder `blossm init` and every `blossm <procedure> init` write into:
// made if it is not there, used if it is an empty folder, and refused
// otherwise, before anything is written. Nothing already there is replaced.
export default (dir, shown) => {
  if (!fs.existsSync(dir)) return fs.mkdirSync(dir);
  if (!fs.statSync(dir).isDirectory() || fs.readdirSync(dir).length)
    throw new Error(
      `${shown} is already there and is not an empty folder: init writes only into a new or empty folder, and wrote nothing.`,
    );
};
