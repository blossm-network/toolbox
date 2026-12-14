import { execFile } from "node:child_process";

import { baseline } from "@blossm/gcp-project-contract";

import { outcome, unattended } from "../gcloud.js";

// How `blossm project setup` changes a project. It is handed the name of an
// action of the project contract's and runs that action's command, as the
// contract words it, for the one project and as the one account it was made
// for. It takes no command and no argument from whoever calls it, so there
// is nothing it can be asked to do that the contract does not say: it can
// enable the baseline APIs and create the registry, and nothing else.

// gcloud, run as the reads are: given no input and a minute, and made to
// ask its questions, so that one it would ask stops it and is never
// answered with its default. No command is given `--quiet`.
export const spawned = (args, exec = execFile) =>
  new Promise((resolve, reject) =>
    exec("gcloud", args, unattended(), (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stderr })) : resolve(stdout),
    ).stdin.end(),
  );

// Why a change was not made, by its kind. What gcloud printed is never
// repeated.
const why = (error) => {
  const { unknown } = outcome(error);
  return !unknown || /another reason/.test(unknown)
    ? "gcloud did not do it"
    : unknown;
};

// `apply(id)` runs one action and answers `{}`, or `{ failed }` with why.
// `shown(id)` is its command as a line for a plan, with the account's place
// stood in for.
export default ({ project, region, account, run = spawned }) => {
  const command = (id, who) => {
    const action = Object.hasOwn(baseline.actions, `${id}`)
      ? baseline.actions[id]
      : undefined;
    if (typeof id != "string" || !action?.argv)
      throw new Error("That is not a change project setup makes.");
    return [
      ...action.argv({ region }),
      `--project=${project}`,
      `--account=${who}`,
      "--format=none",
    ];
  };
  const shown = (id) => `gcloud ${command(id, "<selected-account>").join(" ")}`;
  const apply = async (id) => {
    const full = command(id, account);
    try {
      await run(full);
      return {};
    } catch (error) {
      return { failed: why(error) };
    }
  };
  return { apply, shown };
};
