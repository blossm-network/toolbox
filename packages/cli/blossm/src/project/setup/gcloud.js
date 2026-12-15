import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { changesFor, fixed, members } from "@blossm/gcp-project-contract";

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
// operator hold there. For the zone and the signing keys the procedures
// share, as the contract works them out from `shared`, it can create the
// zone, each key ring and each key, and give the build identity its one
// role on the zone. And for a network built around another's core, where
// whoever runs setup named the core's project, it can give the build
// identity its one role on the core's repository, as the contract works
// it out from `satellite`: the one command of another project, which
// names that project itself. It can do nothing else: it takes nothing from a
// policy, and changes or removes nothing that is there. The names, the
// members, the roles and the one condition are the contract's, worked out
// here from the project, the account, what config.yaml chooses for the
// instance and what the workspace says its procedures share.
//
// One policy is set whole, since Cloud DNS has no command that adds to
// one: the zone's. It is read afresh, and set as it was read, under the
// etag that read gave, with the build identity added to the one role, as
// the contract merges it. What is set is written to a file of its own in a
// folder made for it outside the workspace, which no one else can read,
// and both are removed whatever becomes of the command. A policy that
// has changed since it was read is refused by its etag, and is not set
// again by this run.
//
// A password is made here and nowhere else: 32 random bytes written as 64
// lower case hexadecimal characters into a buffer that is never a string.
// It is handed to two commands as their input, and is in no argument, no
// environment, no file and nothing said. It is cleared once the login has
// been given it, when either command fails, and when `forget` is called.
//
// Of two runs at once, one at most stores a version. A secret is marked as
// being given its password only as this run has itself just read it,
// empty, and under the etag that read gave, so that a mark made on a
// secret another run has marked since is refused. Only the run whose mark
// was made goes on to store a version, and it does so once.

// gcloud, run as the reads are: given a minute, and made to ask its
// questions, so that one it would ask stops it and is never answered with
// its default. No command is given `--quiet`. It is given no input, but
// for the two commands a password is handed to: `input` is all they read.
//
// A command that was handed input and did not take all of it has failed,
// whatever it then says of itself: a pipe that broke, or was never written
// to its end, is a password that did not arrive.
//
// `timeout` is how long one command is given where a minute is not enough.
// `secret` is for the two commands that carry a Redis instance's AUTH
// string, out of one and into the other: gcloud is told to keep no log file
// and to log nothing of what it sends, and what it prints is taken as bytes,
// which can be cleared, and never as text.
export const spawned = (
  args,
  exec = execFile,
  input,
  { timeout, secret } = {},
) =>
  new Promise((resolve, reject) => {
    let written = !input;
    let broken = false;
    const options = unattended();
    const { stdin } = exec(
      "gcloud",
      args,
      {
        ...options,
        ...(timeout && { timeout }),
        ...(secret && {
          encoding: "buffer",
          env: {
            ...options.env,
            CLOUDSDK_CORE_DISABLE_FILE_LOGGING: "1",
            CLOUDSDK_CORE_LOG_HTTP: "false",
          },
        }),
      },
      (error, stdout, stderr) => {
        const failed = error
          ? Object.assign(error, { stderr: `${stderr}` })
          : broken || !written
            ? new Error("The command's input was not written whole.")
            : undefined;
        if (!failed) return resolve(stdout);
        // What a command that failed had printed by then is never handed
        // on, so no one is left to clear it: it is cleared here.
        if (secret && Buffer.isBuffer(stdout)) stdout.fill(0);
        reject(failed);
      },
    );
    if (input) {
      stdin.on("error", () => (broken = true));
      stdin.on("finish", () => (written = true));
    }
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
const commands = [
  "gcloud",
  "claim",
  "password-version",
  "sql-password",
  "zone-policy",
  "checked",
  "redis-connection",
  "redis-auth",
];
// What Memorystore gives an instance for its AUTH string: one UUID, told
// byte by byte, so that it is never made a string.
const uuid = (bytes) =>
  bytes.length == 36 &&
  bytes.every((byte, at) =>
    [8, 13, 18, 23].includes(at)
      ? byte == 45
      : (byte >= 48 && byte <= 57) || (byte >= 97 && byte <= 102),
  );
// What stands in a plan for what only a run has: the etag a secret was
// read with, and the place of the file a policy is set from.
const stood = {
  claim: "<etag-as-read>",
  "zone-policy": "<mode-0600-temporary-policy>",
};

// `apply(id)` runs one action and answers `{}`, or `{ failed }` with why.
// `shown(id)` is its command as a line for a plan, with the places of the
// account and of the two identities stood in for: no address and no member
// of a policy is ever in it. `flow()` is how far this run has got with
// each store's password, by store, and holds no password: `claimed` once
// its mark is made, `version-added`, `sql-set`, or `unsure` once a command
// a password was handed to failed,
// after which nothing is known of where the password went. `forget()`
// clears every password still held. `random` stands in for the source of
// random bytes in tests. `number` is the project's number, which a secret
// may be named under. `shared` is the zone and the signing keys the
// workspace has its procedures share, which the contract takes only as
// names of their kind, and `satellite` what the network leans on in its
// core, only where setup was told the core's project.
export default ({
  project,
  region,
  account,
  number,
  choices,
  shared,
  satellite,
  networking,
  subnetRange,
  run = (args, input, options) => spawned(args, execFile, input, options),
  random = randomBytes,
}) => {
  const changes = changesFor(shared, satellite, networking);
  const real = {
    ...fixed({ project, region }),
    account,
    projectNumber: number,
    choices,
    subnetRange,
  };
  // A read an action makes for itself, there and then, of this project.
  const fresh = async (args) =>
    JSON.parse(
      await run([
        ...args,
        `--project=${project}`,
        "--format=json",
        `--account=${account}`,
      ]),
    );
  const symbolic = {
    ...real,
    build: "<build-identity>",
    push: "<push-identity>",
    account: "<selected-account>",
  };
  // `beside` is what only a run has for a command: an etag, or the place
  // of a file. `plan` is whether it is for a plan: an action that says how
  // a plan words it is worded so.
  const command = (id, facts, member, beside, plan) => {
    const action = Object.hasOwn(changes, `${id}`) ? changes[id] : undefined;
    if (typeof id != "string" || !commands.includes(action?.kind))
      throw new Error("That is not a change project setup makes.");
    return [
      ...(plan && action.planned
        ? action.planned()
        : action.argv(facts, member(action.who), beside)),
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
      changes[id]?.stood ?? stood[changes[id]?.kind],
      true,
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
    if (kind == "claim") {
      if (flow.stage) throw order();
      try {
        const etag = changes[id].etag(
          JSON.parse(
            await run([
              ...changes[id].read(real),
              `--project=${project}`,
              `--account=${account}`,
              "--format=json",
            ]),
          ),
          real,
        );
        if (etag === undefined)
          return { failed: "it is not as empty as it was read" };
        await run(command(id, real, () => undefined, etag));
        flow.stage = "claimed";
        return {};
      } catch (error) {
        return { failed: why(error) };
      }
    }
    if (kind == "zone-policy") {
      let folder;
      try {
        const merged = changes[id].merged(
          JSON.parse(
            await run([
              ...changes[id].read(real),
              `--project=${project}`,
              `--account=${account}`,
              "--format=json",
            ]),
          ),
          members[changes[id].who](real),
        );
        if (!merged)
          return { failed: "its policy was not read as one that can be set" };
        // Given by another since the row was read: there is nothing to set.
        if (merged.held) return {};
        folder = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-zone-policy-"));
        const file = path.join(folder, "policy.json");
        fs.writeFileSync(file, JSON.stringify(merged.policy), {
          flag: "wx",
          mode: 0o600,
        });
        await run(command(id, real, () => undefined, file));
        return {};
      } catch (error) {
        return { failed: why(error) };
      } finally {
        if (folder) fs.rmSync(folder, { recursive: true, force: true });
      }
    }
    // A command given something only a read made there and then can say:
    // the reads are made, and the command is run only with what they give.
    if (kind == "checked") {
      try {
        const answers = [];
        for (const args of changes[id].reads(real))
          answers.push(await fresh(args));
        const { beside, failed } = changes[id].given(answers, real);
        if (failed) return { failed };
        await run(command(id, real, () => undefined, beside));
        return {};
      } catch (error) {
        return { failed: why(error) };
      }
    }
    // Where Redis is and what verifies it, worked out from the instance as
    // it is read now and handed to the one command as its input.
    if (kind == "redis-connection") {
      let document;
      try {
        const answers = [];
        for (const args of changes[id].reads(real))
          answers.push(await fresh(args));
        const endpoint = changes[id].document(answers, real);
        if (!endpoint) return { failed: "the instance is not as it is to be" };
        document = Buffer.from(JSON.stringify(endpoint));
        await run(full, document, { secret: true });
        (flows[id] ??= {}).stage = "written";
        return {};
      } catch (error) {
        return { failed: why(error) };
      } finally {
        document?.fill(0);
      }
    }
    // The AUTH string, asked for once and only here, taken as bytes and
    // handed to the one command as its input: it is held to being one
    // UUID, less the one line ending gcloud prints after it.
    if (kind == "redis-auth") {
      let printed;
      try {
        printed = await run(
          [
            ...changes[id].fetch(real),
            `--project=${project}`,
            `--account=${account}`,
            "--format=get[private](authString)",
          ],
          undefined,
          { secret: true },
        );
        if (!Buffer.isBuffer(printed))
          return { failed: "its AUTH string was not given as bytes" };
        const end = printed.length - (printed.at(-1) == 10 ? 1 : 0);
        const auth = printed.subarray(
          0,
          end - (end && printed[end - 1] == 13 ? 1 : 0),
        );
        if (!uuid(auth))
          return { failed: "its AUTH string is not in the form expected" };
        await run(full, auth, { secret: true });
        (flows[id] ??= {}).stage = "written";
        return {};
      } catch (error) {
        return { failed: why(error) };
      } finally {
        if (Buffer.isBuffer(printed)) printed.fill(0);
      }
    }
    let input;
    if (kind == "password-version") {
      // Once, and only by the run whose mark was made: a password is
      // never made twice by one run, and never by two.
      if (flow.stage != "claimed") throw order();
      input = flow.password = hexadecimal(random(32));
    }
    if (kind == "sql-password") {
      if (flow.stage != "version-added") throw order();
      // What is typed at a prompt: the password, then a new line.
      input = Buffer.concat([flow.password, Buffer.from("\n")]);
    }
    try {
      await run(
        full,
        input,
        changes[id].timeout && { timeout: changes[id].timeout },
      );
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
