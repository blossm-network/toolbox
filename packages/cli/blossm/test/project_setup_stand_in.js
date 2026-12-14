import { apis, baseline } from "@blossm/gcp-project-contract";

import {
  BILLED,
  BILLING,
  DESCRIBE,
  LEAK,
  N,
  P,
  POLICY,
  R,
  SERVICES,
  bootstrap,
  denied,
  exhausted,
  failure,
  parent,
  shared,
  usageOff,
} from "./project_check_stand_in.js";

// A project as `blossm project setup` reads and changes it, for tests. gcloud
// is stood in for by `run`: it is handed each command's arguments, answers a
// read from what the project holds, and makes a change to what it holds. It
// knows the five reads and the two changes setup makes, and fails anything
// else. Every name is made up, and nothing here reaches Google Cloud.
//
// It holds setup to how a project is read. The first four reads come one at
// a time and in their order, each time the project is looked at afresh. The
// project's own two are charged to the project when, and only when, it has
// both Service Usage and Cloud Resource Manager on. And what needs an API
// fails until the project has it on: the list of its APIs without Service
// Usage, with the words taken for that; the registry, read or made, without
// Artifact Registry. Enabling APIs is taken to work with none on: that is an
// assumption, like the words.
export const OPERATOR = "setup-operator@example.test";
export const member = `user:${OPERATOR}`;
export { BILLING, LEAK, N, P, R };

// The APIs of a project that can be charged for its own reads, and has no
// Artifact Registry yet.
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

// The same project with no API on at all.
export const bare = () => ({ ...made(), apis: [] });

export { BILLED, DESCRIBE, POLICY, SERVICES, exhausted, shared, usageOff };
export const REPOSITORY = `artifacts repositories describe blossm --location=${R} --project=${P}`;
// In the order they are made, of a project charged for its own reads.
export const reads = [...bootstrap, REPOSITORY];
const REGISTRY = "artifactregistry.googleapis.com";
const registryOff = failure(
  `PERMISSION_DENIED: Artifact Registry API has not been used in project ${P} before or it is disabled. reason: SERVICE_DISABLED service: ${REGISTRY}`,
);
// A read refused so many times for asking too often, and then answered.
export const limited = (times) => (state, make, usual) => {
  if (times-- > 0) throw exhausted;
  return usual();
};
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
  if (line == SERVICES) {
    // By its number, as Google documents the refusal.
    if (!state.apis.includes(apis.quota[0]))
      throw usageOff(state.project?.projectNumber);
    return found(state.apis.map((name) => ({ config: { name } })));
  }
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
  ) {
    if (!state.apis.includes(REGISTRY)) throw registryOff;
    return found(state.repositories[`${flag(args, "location")}/${args[3]}`]);
  }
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
      if (!state.apis.includes(REGISTRY)) throw registryOff;
      if (state.repositories[key]) throw exists;
      state.repositories[key] = {
        format: flag(args, "repository-format").toUpperCase(),
      };
    };
};

// `ran` holds every command as it was given, and `changes` those that were
// not reads, each as one line without its account. A fault is found by a
// read's line as it is made when charged to the project, however it was
// charged. `ordered` is left off only where each command is a stand-in of
// its own, which cannot know what came before it.
export const gcloud = (state, { ordered = true } = {}) => {
  const ran = [];
  const wrong = (why) => new Error(`The stand-in was asked wrongly: ${why}`);
  let busy = false;
  // How many of the first four reads this look at the project has made, and
  // whether the last was refused for asking too often.
  let next = 0;
  let again = false;
  // Whether this look at the project was told what it has on: only then
  // can it be held to charging the project.
  let told = false;
  const run = async (args) => {
    ran.push(args);
    const asked = args
      .filter((arg) => !/^--(format|account)=/.test(arg))
      .join(" ");
    const at = bootstrap.findIndex(
      (known) => known == asked || shared(known) == asked,
    );
    const line = at == -1 ? asked : bootstrap[at];
    if (at != -1) {
      if (busy) throw wrong("two of the first reads at once");
      busy = true;
      await new Promise((resolve) => setImmediate(resolve));
      busy = false;
    }
    if (ordered) {
      if (at == 0 && next == bootstrap.length) next = 0;
      const repeated = again && at == next - 1;
      if (!repeated && (at == -1 ? next % bootstrap.length : at != next))
        throw wrong(`${asked} out of its order`);
      if (at != -1 && !repeated) next++;
    }
    again = false;
    if ([DESCRIBE, POLICY].includes(line)) {
      const charges = apis.quota.every((name) => state.apis.includes(name));
      if (asked == line && !charges) throw denied;
      if (asked != line && charges && told)
        throw wrong(`${asked} not charged to the project`);
    }
    const make = change(state, args, line);
    const usual = () => {
      if (!make) return answer(state, args, line);
      make();
      return "";
    };
    const fault = Object.entries(state.faults).find(
      ([words]) => line == words || line.startsWith(`${words} `),
    )?.[1];
    if (at == 0) told = false;
    try {
      if (fault instanceof Error) throw fault;
      const said = fault ? (fault(state, make, usual) ?? "") : usual();
      if (at == 0) told = ordered;
      return said;
    } catch (error) {
      again = /RESOURCE_EXHAUSTED/.test(error?.stderr);
      throw error;
    }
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
