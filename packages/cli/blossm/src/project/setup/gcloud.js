import { execFile } from "node:child_process";

import { changes, fixed, members } from "@blossm/gcp-project-contract";

import { outcome, unattended } from "../gcloud.js";

// How `blossm project setup` changes a project. It is handed the name of an
// action of the project contract's and runs that action's command, as the
// contract words it, for the one project and as the one account it was made
// for. It takes no command and no argument from whoever calls it, so there
// is nothing it can be asked to do that the contract does not say: it can
// enable the baseline APIs, create the registry, the two fixed identities,
// the three buckets and the secrets key ring, and add to a policy a role
// the contract has the build identity or the operator hold there. It can
// do nothing else: it sets no policy whole and takes nothing from one. The
// names, the members and the roles are the contract's, worked out here from
// the project and the account alone.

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
// `shown(id)` is its command as a line for a plan, with the places of the
// account and of the two identities stood in for: no address and no member
// of a policy is ever in it.
export default ({ project, region, account, run = spawned }) => {
  const real = { ...fixed({ project, region }), account };
  const symbolic = {
    ...real,
    build: "<build-identity>",
    push: "<push-identity>",
    account: "<selected-account>",
  };
  const command = (id, facts, member) => {
    const action = Object.hasOwn(changes, `${id}`) ? changes[id] : undefined;
    if (typeof id != "string" || action?.kind != "gcloud")
      throw new Error("That is not a change project setup makes.");
    return [
      ...action.argv(facts, member(action.who)),
      // Unless the project is the command's own argument.
      ...(action.named ? [] : [`--project=${project}`]),
      `--account=${facts.account}`,
      "--format=none",
    ];
  };
  const shown = (id) =>
    `gcloud ${command(
      id,
      symbolic,
      (who) => ({ build: symbolic.build, operator: symbolic.account })[who],
    )
      // As a shell takes an argument with a space in it.
      .map((arg) => arg.replace(/^(--[a-z-]+=)(.* .*)$/, "$1'$2'"))
      .join(" ")}`;
  const apply = async (id) => {
    const full = command(id, real, (who) => members[who]?.(real));
    try {
      await run(full);
      return {};
    } catch (error) {
      return { failed: why(error) };
    }
  };
  return { apply, shown };
};
