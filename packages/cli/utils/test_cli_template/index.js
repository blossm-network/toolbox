import roboSay from "@blossm/robo-say";
import deps from "./deps.js";
import path from "path";
import fs from "fs-extra";
import chalk from "chalk";

const { red } = chalk;

// Every run installs afresh, into the build alone, from its lock alone.
// Modules copied in with the source may not be what blossm.yaml, the
// manifest or the lock now name, and Yarn's integrity file can make an
// install over them do nothing.
const installDependencies = async (workingDir) => {
  fs.removeSync(path.resolve(workingDir, "node_modules"));
  deps.execFileSync(
    "yarn",
    ["install", "--frozen-lockfile", "--non-interactive"],
    {
      stdio: [process.stdin, process.stdout, process.stderr],
      cwd: workingDir,
    },
  );
};

export default async ({ workingDir }) => {
  try {
    await installDependencies(workingDir);
  } catch (err) {
    console.error(err);

    console.error(
      roboSay(
        "I couldn't install the dependencies needed to run tests. Reach out to bugs@blossm.network please, it's in everyone's best interest.",
        red.bold("internal error"),
      ),
    );
    throw err;
  }

  if (fs.existsSync(path.resolve(workingDir, "base_test/unit"))) {
    deps.execFileSync("yarn", ["test:base-unit"], {
      stdio: [process.stdin, process.stdout, process.stderr],
      cwd: workingDir,
    });
  }

  if (fs.existsSync(path.resolve(workingDir, "test/unit"))) {
    deps.execFileSync("yarn", ["test:unit"], {
      stdio: [process.stdin, process.stdout, process.stderr],
      cwd: workingDir,
    });
  }
};
