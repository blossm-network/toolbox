import { baseline } from "@blossm/gcp-project-contract";

import {
  BILLING,
  LEAK,
  N,
  P,
  R,
  denied,
  failure,
  parent,
} from "./project_check_stand_in.js";

// A project as `blossm project setup` reads and changes it, for tests. gcloud
// is stood in for by `run`: it is handed each command's arguments, answers a
// read from what the project holds, and makes a change to what it holds. It
// knows the five reads and the two changes setup makes, and fails anything
// else. Every name is made up, and nothing here reaches Google Cloud.
export const OPERATOR = "setup-operator@example.test";
export const member = `user:${OPERATOR}`;
export { BILLING, LEAK, N, P, R };

// The APIs a project that was just made has on already.
const fresh = [
  "logging.googleapis.com",
  "storage.googleapis.com",
  "serviceusage.googleapis.com",
  "cloudresourcemanager.googleapis.com",
];

// The project as its owner hands it over: made, under its parent, paid for,
// with the three roles granted, and nothing of Blossm's in it yet.
export const made = () => ({
  project: { projectId: P, projectNumber: N, lifecycleState: "ACTIVE", parent },
  billing: {
    billingEnabled: true,
    billingAccountName: `billingAccounts/${BILLING}`,
  },
  apis: [...fresh],
  // By `<location>/<name>`.
  repositories: {},
  // What the operator holds outright, and every other binding.
  roles: [...baseline.roles],
  bindings: [
    { role: "roles/owner", members: ["user:project-owner@example.test"] },
  ],
  // What goes wrong, by the words a command begins with: an error to fail
  // with, or what to do in place of answering, given the project and a way
  // to make the change all the same.
  faults: {},
});

export const DESCRIBE = `projects describe ${P} --billing-project=${P}`;
export const BILLED = `billing projects describe ${P}`;
export const SERVICES = `services list --enabled --project=${P}`;
export const REPOSITORY = `artifacts repositories describe blossm --location=${R} --project=${P}`;
export const POLICY = `projects get-iam-policy ${P} --billing-project=${P}`;
// In the order they are made.
export const reads = [SERVICES, DESCRIBE, BILLED, POLICY, REPOSITORY];
export const ENABLE = "services enable";
export const CREATE = "artifacts repositories create";

const absent = failure("NOT_FOUND: Requested entity was not found");
export const exists = failure("ALREADY_EXISTS: the repository already exists");
// gcloud stopped for giving no answer in time.
export const silent = () =>
  Object.assign(new Error("killed"), { killed: true, stderr: LEAK });

// The faults a project kept in a file can name, as the faults they are.
const named = { denied, nonsense: () => JSON.stringify({ leak: LEAK }) };
export const faulty = (faults) =>
  Object.fromEntries(
    Object.entries(faults).map(([words, name]) => [words, named[name]]),
  );

const flag = (args, name) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

const answer = (state, args, line) => {
  const found = (value) => {
    if (value === undefined) throw absent;
    return JSON.stringify(value);
  };
  if (line == DESCRIBE) return found(state.project);
  if (line == BILLED) return found(state.project && state.billing);
  if (line == SERVICES)
    return found(state.apis.map((name) => ({ config: { name } })));
  if (line == POLICY)
    return found({
      bindings: [
        ...state.roles.map((role) => ({ role, members: [member] })),
        ...state.bindings,
      ],
      etag: "etag",
    });
  if (
    line.startsWith("artifacts repositories describe ") &&
    flag(args, "project") == P
  )
    return found(state.repositories[`${flag(args, "location")}/${args[3]}`]);
  throw new Error(`The stand-in has no answer for: gcloud ${line}`);
};

// The two changes, each as what it does to the project.
const change = (state, args, line) => {
  if (flag(args, "project") != P) return;
  if (line.startsWith(`${ENABLE} `))
    return () => {
      const names = args.slice(2).filter((arg) => !arg.startsWith("--"));
      state.apis = [...new Set([...state.apis, ...names])];
    };
  if (line.startsWith(`${CREATE} `))
    return () => {
      const key = `${flag(args, "location")}/${args[3]}`;
      if (state.repositories[key]) throw exists;
      state.repositories[key] = {
        format: flag(args, "repository-format").toUpperCase(),
      };
    };
};

// `ran` holds every command as it was given, and `changes` those that were
// not reads, each as one line without its account.
export const gcloud = (state) => {
  const ran = [];
  const run = async (args) => {
    ran.push(args);
    const asked = args
      .filter((arg) => !/^--(format|account)=/.test(arg))
      .join(" ");
    // The project's own two reads are known here as they are made when
    // charged to the project, however this one was charged.
    const line =
      [DESCRIBE, POLICY].find(
        (own) => own == `${asked} --billing-project=${P}`,
      ) ?? asked;
    const make = change(state, args, line);
    const fault = Object.entries(state.faults).find(
      ([words]) => line == words || line.startsWith(`${words} `),
    )?.[1];
    if (fault instanceof Error) throw fault;
    if (fault) return fault(state, make) ?? "";
    if (!make) return answer(state, args, line);
    make();
    return "";
  };
  const changes = () =>
    ran
      .filter(
        (args) => !/ (describe|list|get-iam-policy)( |$)/.test(args.join(" ")),
      )
      .map((args) =>
        args.filter((arg) => !arg.startsWith("--account=")).join(" "),
      );
  return { run, ran, changes };
};
