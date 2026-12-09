import { execFile } from "node:child_process";

// How `blossm project` asks Google Cloud anything. Every command it may run
// is listed here, and each one reads: nothing in this file can change a
// project, and nothing reads what a secret holds. A command for a project
// config.yaml does not name is refused before it is run.

// The reads, by the words each begins with. `named` says the project is the
// command's own argument, and `global` that it has none.
export const reads = {
  "projects describe": { named: true },
  "projects get-iam-policy": { named: true },
  "billing projects describe": { named: true },
  "services list": {},
  "artifacts repositories describe": {},
  "artifacts repositories get-iam-policy": {},
  "storage buckets describe": {},
  "storage buckets get-iam-policy": {},
  "iam service-accounts describe": {},
  "iam service-accounts get-iam-policy": {},
  "kms keyrings describe": {},
  "kms keyrings get-iam-policy": {},
  "kms keys describe": {},
  "sql instances describe": {},
  "sql databases describe": {},
  "secrets describe": {},
  "secrets versions describe": {},
  "secrets get-iam-policy": {},
  "dns managed-zones describe": {},
  "dns managed-zones get-iam-policy": {},
  "compute networks vpc-access connectors describe": {},
  "compute networks subnets describe": {},
  "compute url-maps describe": {},
  "compute security-policies describe": {},
  "certificate-manager maps describe": {},
  "resource-manager org-policies describe": {},
  "quotas info list": {},
  "domains list-user-verified": { global: true },
};

const LOGIN = "the login has expired or is missing: run `gcloud auth login`";

// Why a read gave no answer. What gcloud printed is looked at for the kind
// of failure and never repeated: it can hold the address of the account
// signed in. Only a plain "not there" counts as absence. A refusal can read
// the same as one, so a refusal is never taken for one.
export const outcome = (error) => {
  const stderr = typeof error?.stderr == "string" ? error.stderr : "";
  if (error?.code === "ENOENT")
    return { unknown: "gcloud is not installed, or is not on the PATH" };
  if (
    /PERMISSION_DENIED|permission|forbidden|not authorized|access denied|\b403\b|SERVICE_DISABLED|is disabled|has not been used/i.test(
      stderr,
    )
  )
    return { unknown: "permission denied, or the API is not enabled" };
  if (
    /reauthenticat|gcloud auth login|credentialed accounts|active account/i.test(
      stderr,
    )
  )
    return { unknown: LOGIN };
  if (/NOT_FOUND|not found|does not exist|\b404\b/i.test(stderr))
    return { missing: true };
  return { unknown: "the read failed for another reason" };
};

const gcloud = (args) =>
  new Promise((resolve, reject) =>
    execFile(
      "gcloud",
      args,
      { maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) =>
        error ? reject(Object.assign(error, { stderr })) : resolve(stdout),
    ),
  );

// A reader for the projects named. `read(args, project)` answers
// `{ value }` with what the command printed as JSON, `{ missing: true }` when
// the thing is plainly not there, or `{ unknown }` with why nothing could be
// told. The same read is run once. `issued` holds every command run, as its
// arguments, and `shown` gives one as a line for a person to run.
export default ({ projects, account, run = gcloud }) => {
  const issued = [];
  const answers = new Map();
  const command = (args, project) => {
    const words = args.join(" ");
    const key = Object.keys(reads).find(
      (key) => words == key || words.startsWith(`${key} `),
    );
    if (!key) throw new Error(`\`gcloud ${words}\` is not a read.`);
    if (!projects.includes(project))
      throw new Error(`config.yaml does not name the project ${project}.`);
    const { named, global } = reads[key];
    if (
      (named && args[key.split(" ").length] !== project) ||
      args.some(
        (arg) =>
          /^--(billing-)?project\b/.test(arg) &&
          arg != `--billing-project=${project}`,
      )
    )
      throw new Error(`\`gcloud ${words}\` is of another project.`);
    return [
      ...args,
      ...(named || global ? [] : [`--project=${project}`]),
      "--format=json",
    ];
  };
  const shown = (args, project = projects[0]) =>
    `gcloud ${command(args, project).join(" ")}`;
  const read = (args, project = projects[0]) => {
    const full = command(args, project);
    const key = full.join(" ");
    if (!answers.has(key)) {
      issued.push(full);
      answers.set(
        key,
        run([...full, ...(account ? [`--account=${account}`] : [])]).then(
          (stdout) => {
            try {
              return { value: JSON.parse(stdout) };
            } catch {
              return { unknown: "the answer was incomplete" };
            }
          },
          outcome,
        ),
      );
    }
    return answers.get(key);
  };
  return { read, shown, issued };
};
