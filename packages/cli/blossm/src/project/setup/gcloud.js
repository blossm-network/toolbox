import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";

import { changes, fixed, members } from "@blossm/gcp-project-contract";

import { outcome, unattended } from "../gcloud.js";

// How `blossm project setup` changes a project. It is handed the name of an
// action of the project contract's and runs that action's command, as the
// contract words it, for the one project and as the one account it was made
// for. It takes no command and no argument from whoever calls it, so there
// is nothing it can be asked to do that the contract does not say: it can
// enable the baseline APIs, create the registry, the two fixed identities,
// the three buckets and the secrets key ring, ask for the Cloud SQL
// instance, create a store's database and its empty password secret, mark
// that secret, give it one version and its login the same password, and
// add to a policy a role the contract has the build identity or the
// operator hold there. It can do nothing else: it sets no policy whole,
// takes nothing from one, and changes or removes nothing that is there.
// The names, the members, the roles and the one condition are the
// contract's, worked out here from the project, the account and what
// config.yaml chooses for the instance.
//
// A password is made here and nowhere else: 32 random bytes written as 64
// lower case hexadecimal characters into a buffer that is never a string.
// It is handed to two commands as their input, and is in no argument, no
// environment, no file and nothing said. It is cleared once the login has
// been given it, when either command fails, and when `forget` is called.

// gcloud, run as the reads are: given a minute, and made to ask its
// questions, so that one it would ask stops it and is never answered with
// its default. No command is given `--quiet`. It is given no input, but
// for the two commands a password is handed to: `input` is all they read.
export const spawned = (args, exec = execFile, input) =>
  new Promise((resolve, reject) => {
    const { stdin } = exec(
      "gcloud",
      args,
      unattended(),
      (error, stdout, stderr) =>
        error ? reject(Object.assign(error, { stderr })) : resolve(stdout),
    );
    // A command that stops before it reads is told of by its own failure.
    if (input) stdin.on("error", () => {});
    stdin.end(input);
  });

// Why a change was not made, by its kind. What gcloud printed is never
// repeated.
const why = (error) => {
  const { unknown } = outcome(error);
  return !unknown || /another reason/.test(unknown)
    ? "gcloud did not do it"
    : unknown;
};

// Bytes as lower case hexadecimal characters, in a buffer of their own.
// The bytes are cleared.
const digits = Buffer.from("0123456789abcdef");
const hexadecimal = (bytes) => {
  const characters = Buffer.alloc(bytes.length * 2);
  bytes.forEach((byte, at) => {
    characters[at * 2] = digits[byte >> 4];
    characters[at * 2 + 1] = digits[byte & 15];
  });
  bytes.fill(0);
  return characters;
};
// The kinds of action that are a command.
const commands = ["gcloud", "password-version", "sql-password"];

// `apply(id)` runs one action and answers `{}`, or `{ failed }` with why.
// `shown(id)` is its command as a line for a plan, with the places of the
// account and of the two identities stood in for: no address and no member
// of a policy is ever in it. `flow()` is how far this run has got with
// each store's password, by store, and holds no password: `version-added`,
// `sql-set`, or `unsure` once a command a password was handed to failed,
// after which nothing is known of where the password went. `forget()`
// clears every password still held. `random` stands in for the source of
// random bytes in tests.
export default ({
  project,
  region,
  account,
  choices,
  run = (args, input) => spawned(args, execFile, input),
  random = randomBytes,
}) => {
  const real = { ...fixed({ project, region }), account, choices };
  const symbolic = {
    ...real,
    build: "<build-identity>",
    push: "<push-identity>",
    account: "<selected-account>",
  };
  const command = (id, facts, member) => {
    const action = Object.hasOwn(changes, `${id}`) ? changes[id] : undefined;
    if (typeof id != "string" || !commands.includes(action?.kind))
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
      // As a shell takes an argument with a space in it, or with quotes.
      .map((arg) =>
        arg.includes("'")
          ? `"${arg}"`
          : arg.replace(/^(--[a-z-]+=)(.* .*)$/, "$1'$2'"),
      )
      .join(" ")}`;
  // By store: how far this run has got, and the password while it is held.
  const flows = {};
  const cleared = (flow) => {
    flow.password?.fill(0);
    delete flow.password;
  };
  const apply = async (id) => {
    const full = command(id, real, (who) => members[who]?.(real));
    const { kind, store, after } = changes[id];
    const flow = store && (flows[store] ??= {});
    const order = () =>
      new Error("That change is not made before the ones it follows.");
    // The mark that a login has its password is made only by the run that
    // gave it.
    if (after && flow.stage != after) throw order();
    let input;
    if (kind == "password-version") {
      // Once: a password is never made twice by one run.
      if (flow.stage) throw order();
      input = flow.password = hexadecimal(random(32));
    }
    if (kind == "sql-password") {
      if (flow.stage != "version-added") throw order();
      // What is typed at a prompt: the password, then a new line.
      input = Buffer.concat([flow.password, Buffer.from("\n")]);
    }
    try {
      await run(full, input);
      if (kind == "password-version") flow.stage = "version-added";
      if (kind == "sql-password") flow.stage = "sql-set";
      return {};
    } catch (error) {
      if (input) flow.stage = "unsure";
      return { failed: why(error) };
    } finally {
      if (kind == "sql-password") input.fill(0);
      if (input && flow.stage != "version-added") cleared(flow);
    }
  };
  const flow = () =>
    Object.fromEntries(
      Object.entries(flows)
        .filter(([, { stage }]) => stage)
        .map(([store, { stage }]) => [store, stage]),
    );
  const forget = () => Object.values(flows).forEach(cleared);
  return { apply, shown, flow, forget };
};
