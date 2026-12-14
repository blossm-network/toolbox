import { apis, baseline, standing } from "@blossm/gcp-project-contract";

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
// knows the reads and the changes setup makes, and fails anything else: a
// command it does not know, one given a flag it does not take, and one that
// adds to a policy without saying that no condition is meant. Every name is
// made up, and nothing here reaches Google Cloud.
//
// It holds setup to how a project is read. The first four reads come one at
// a time and in their order, each time the project is looked at afresh. The
// project's own two are charged to the project when, and only when, it has
// both Service Usage and Cloud Resource Manager on. And what needs an API
// fails until the project has it on: the list of its APIs without Service
// Usage, with the words taken for that; the registry, read or made, without
// Artifact Registry; an identity without IAM, a bucket without Cloud
// Storage, a key ring without Cloud KMS. Enabling APIs is taken to work
// with none on: that is an assumption, like the words.
//
// And it holds setup to making its changes one at a time: a command that
// arrives while a change is still being made fails.
//
// What it says of a thing that is not there, the shape of each answer and
// what making a thing twice does are assumptions too, each marked below:
// no real gcloud has been asked.
export const OPERATOR = "setup-operator@example.test";
export const member = `user:${OPERATOR}`;
// The two identities every project has, as a policy names the first.
export const BUILD = `blossm-build@${P}.iam.gserviceaccount.com`;
export const PUSH = `cloud-run-pubsub-invoker@${P}.iam.gserviceaccount.com`;
export const builder = `serviceAccount:${BUILD}`;
export const SOURCE = `${P}_cloudbuild`;
export const SECRETS = `${P}-secrets`;
export const ROLES = `${P}-roles`;
const RING = "global/secrets-bucket";
const BLOSSM = `${R}/blossm`;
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
// with the roles setup is run with granted, and nothing of Blossm's in it
// yet.
export const made = () => ({
  project: { projectId: P, projectNumber: N, lifecycleState: "ACTIVE", parent },
  billing: {
    billingEnabled: true,
    billingAccountName: `billingAccounts/${BILLING}`,
  },
  apis: [...fresh],
  // By `<location>/<name>`, each with the bindings of its own policy.
  repositories: {},
  // By address, by name and by `<location>/<name>`, each likewise.
  accounts: {},
  buckets: {},
  rings: {},
  // What the operator holds on the project outright, and every other
  // binding of the project's policy.
  roles: [...new Set([...baseline.roles, ...standing.roles])],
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
// And every read of one look at a project, in the order they are made, for
// what the project then has on and holds: the policy of a thing that is not
// there is not read, nor anything of an API that is off.
export const looks = (state) => {
  const known = state.apis.includes(apis.quota[0]);
  const on = (name) => known && state.apis.includes(name);
  const of = (line) => `${line} --project=${P}`;
  const bucket = (name) =>
    on("storage.googleapis.com")
      ? [
          of(`storage buckets describe gs://${name} --raw`),
          ...(state.buckets[name]
            ? [of(`storage buckets get-iam-policy gs://${name}`)]
            : []),
        ]
      : [];
  const policyOf = (address) =>
    on("iam.googleapis.com") && state.accounts[address]
      ? [of(`iam service-accounts get-iam-policy ${address}`)]
      : [];
  return [
    ...(apis.quota.every((name) => state.apis.includes(name))
      ? bootstrap
      : bootstrap.map(shared)),
    ...(on("artifactregistry.googleapis.com") ? [REPOSITORY] : []),
    ...(on("iam.googleapis.com")
      ? [BUILD, PUSH].map((address) =>
          of(`iam service-accounts describe ${address}`),
        )
      : []),
    ...(on("artifactregistry.googleapis.com") &&
    state.repositories[`${R}/blossm`]
      ? [of(`artifacts repositories get-iam-policy blossm --location=${R}`)]
      : []),
    ...[SOURCE, SECRETS, ROLES].flatMap(bucket),
    ...(on("cloudkms.googleapis.com")
      ? [
          of("kms keyrings describe secrets-bucket --location=global"),
          ...(state.rings["global/secrets-bucket"]
            ? [
                of(
                  "kms keyrings get-iam-policy secrets-bucket --location=global",
                ),
              ]
            : []),
        ]
      : []),
    ...policyOf(BUILD),
    ...policyOf(PUSH),
  ];
};
const REGISTRY = "artifactregistry.googleapis.com";
const IAM = "iam.googleapis.com";
const STORAGE = "storage.googleapis.com";
const KMS = "cloudkms.googleapis.com";
const off = (name) =>
  failure(
    `PERMISSION_DENIED: An API has not been used in project ${P} before or it is disabled. reason: SERVICE_DISABLED service: ${name}`,
  );
const registryOff = off(REGISTRY);

// Each thing setup makes after the baseline, and each role it gives, as the
// command that does it without its project, account and format: written
// out here and not worked out from the contract, so that the two can be
// held against each other. `GIVES` is every member and role pair setup may
// add to a policy, with the thing whose policy it is, in the order it adds
// them, and there is no other.
export const MAKES = [
  "iam service-accounts create blossm-build --display-name=Blossm build and deploy",
  "iam service-accounts create cloud-run-pubsub-invoker --display-name=Pub/Sub push delivery",
  `storage buckets create gs://${SOURCE} --location=${R} --uniform-bucket-level-access --public-access-prevention`,
  `storage buckets create gs://${SECRETS} --location=${R} --uniform-bucket-level-access --public-access-prevention`,
  `storage buckets create gs://${ROLES} --location=${R} --uniform-bucket-level-access --public-access-prevention`,
  "kms keyrings create secrets-bucket --location=global",
];
const ON = {
  project: `projects add-iam-policy-binding ${P}`,
  repository: `artifacts repositories add-iam-policy-binding blossm --location=${R}`,
  source: `storage buckets add-iam-policy-binding gs://${SOURCE}`,
  secrets: `storage buckets add-iam-policy-binding gs://${SECRETS}`,
  roles: `storage buckets add-iam-policy-binding gs://${ROLES}`,
  push: `iam service-accounts add-iam-policy-binding ${PUSH}`,
  build: `iam service-accounts add-iam-policy-binding ${BUILD}`,
  ring: "kms keyrings add-iam-policy-binding secrets-bucket --location=global",
};
export const GIVES = [
  ["project", builder, "roles/logging.logWriter"],
  ["project", builder, "roles/run.admin"],
  ["project", builder, "roles/cloudtasks.queueAdmin"],
  ["project", builder, "roles/pubsub.admin"],
  ["project", builder, "roles/cloudscheduler.admin"],
  ["project", builder, "roles/cloudkms.admin"],
  ["repository", builder, "roles/artifactregistry.writer"],
  ["source", builder, "roles/storage.objectViewer"],
  ["secrets", builder, "roles/storage.admin"],
  ["roles", builder, "roles/storage.admin"],
  ["push", builder, "roles/iam.serviceAccountUser"],
  ["project", member, "roles/cloudbuild.builds.editor"],
  ["project", member, "roles/serviceusage.serviceUsageConsumer"],
  ["project", member, "roles/logging.viewer"],
  ["project", member, "roles/iam.serviceAccountAdmin"],
  ["project", member, "roles/cloudquotas.viewer"],
  ["project", member, "roles/storage.bucketViewer"],
  ["build", member, "roles/iam.serviceAccountUser"],
  ["source", member, "roles/storage.objectAdmin"],
  ["secrets", member, "roles/storage.objectAdmin"],
  ["ring", member, "roles/cloudkms.admin"],
  ["ring", member, "roles/cloudkms.cryptoKeyEncrypter"],
];
// One of them as its command.
export const giving = ([on, who, role]) =>
  `${ON[on]} --member=${who} --role=${role} --condition=None`;
// Each as it is run but for the account: of the project, and saying nothing.
const whole = (line) =>
  `${line}${line.startsWith(`projects add-iam-policy-binding ${P} `) ? "" : ` --project=${P}`} --format=none`;
export const STANDING = [...MAKES, ...GIVES.map(giving)].map(whole);

// What a bucket's policy holds when it is made: Google's own bindings for
// the project's owners, editors and viewers, which are none of setup's.
const legacy = () => [
  {
    role: "roles/storage.legacyBucketOwner",
    members: [`projectEditor:${P}`, `projectOwner:${P}`],
  },
  { role: "roles/storage.legacyBucketReader", members: [`projectViewer:${P}`] },
];
// A member given a role outright, in the binding that has no condition.
const bind = (bindings, who, role) => {
  const held = bindings.find(
    (binding) => binding.role == role && !binding.condition,
  );
  if (!held) bindings.push({ role, members: [who] });
  else if (!held.members.includes(who)) held.members.push(who);
};
// Where the policy of each thing is kept, for a project that has the thing.
export const policies = (state) => ({
  repository: state.repositories[BLOSSM],
  source: state.buckets[SOURCE],
  secrets: state.buckets[SECRETS],
  roles: state.buckets[ROLES],
  push: state.accounts[PUSH],
  build: state.accounts[BUILD],
  ring: state.rings[RING],
});
// A project given everything setup makes and gives after the baseline, as
// setup would leave it. It has its APIs on and its registry already.
export const settled = (state) => {
  state.accounts[BUILD] = { bindings: [] };
  state.accounts[PUSH] = { bindings: [] };
  for (const name of [SOURCE, SECRETS, ROLES])
    state.buckets[name] = {
      location: R,
      uniform: true,
      prevention: "enforced",
      owner: state.project.projectNumber,
      bindings: legacy(),
    };
  state.rings[RING] = { bindings: [] };
  state.repositories[BLOSSM].bindings = [];
  for (const [on, who, role] of GIVES)
    if (on != "project") bind(policies(state)[on].bindings, who, role);
    else if (who != member) bind(state.bindings, who, role);
    else if (!state.roles.includes(role)) state.roles.push(role);
  return state;
};
// A read refused so many times for asking too often, and then answered.
export const limited = (times) => (state, make, usual) => {
  if (times-- > 0) throw exhausted;
  return usual();
};
export const ENABLE = "services enable";
export const CREATE = "artifacts repositories create";

const absent = failure("NOT_FOUND: Requested entity was not found");
export const exists = failure("ALREADY_EXISTS: the repository already exists");
// Assumed: what gcloud says of an identity, a bucket and a key ring that is
// not there, and of one that is there when it is made again.
const noAccount = failure("NOT_FOUND: Unknown service account");
const noBucket = failure("gs://bucket not found: 404");
const noRing = failure("NOT_FOUND: KeyRing secrets-bucket not found");
export const accountExists = failure(
  "ALREADY_EXISTS: Service account already exists within project",
);
export const bucketExists = failure(
  "HTTPError 409: Your previous request to create the named bucket succeeded and you already own it",
);
export const ringExists = failure("ALREADY_EXISTS: KeyRing already exists");
// As a policy says it when another changed it first.
export const aborted = failure(
  "ABORTED: There were concurrent policy changes. HTTPError 409",
);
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
  if (flag(args, "project") == P) {
    const [, , verb, name] = args;
    const words = `${args.slice(0, 2).join(" ")} `;
    const needs = (api) => {
      if (!state.apis.includes(api)) throw off(api);
    };
    // A policy as it is read: no bindings at all where it holds none.
    const policy = (thing, gone) => {
      if (!thing) throw gone;
      const { bindings = [] } = thing;
      return JSON.stringify({
        ...(bindings.length && { bindings }),
        etag: `etag-${JSON.stringify(bindings).length}`,
      });
    };
    if (words == "artifacts repositories ") {
      needs(REGISTRY);
      const repository =
        state.repositories[`${flag(args, "location")}/${name}`];
      if (verb == "get-iam-policy") return policy(repository, absent);
      if (verb == "describe")
        return found(repository && { format: repository.format });
    }
    if (words == "iam service-accounts ") {
      needs(IAM);
      const account = state.accounts[name];
      if (verb == "get-iam-policy") return policy(account, noAccount);
      if (verb == "describe") {
        if (!account) throw noAccount;
        // Assumed: `projectId` says whose it is, and `disabled` is there
        // only for one that is.
        return found({
          email: name,
          name: `projects/${P}/serviceAccounts/${name}`,
          // One whose `projectId` is null here is one the answer says
          // nothing of.
          ...(account.projectId !== null && {
            projectId: account.projectId ?? P,
          }),
          ...(account.disabled && { disabled: true }),
        });
      }
    }
    if (words == "storage buckets ") {
      needs(STORAGE);
      const bucket = state.buckets[`${name}`.slice("gs://".length)];
      if (verb == "get-iam-policy") return policy(bucket, noBucket);
      // Only as the API has it: the standardized answer is not modelled,
      // and is not asked for.
      if (verb == "describe" && args.includes("--raw")) {
        if (!bucket) throw noBucket;
        // Assumed: what the Cloud Storage API documents for a bucket, the
        // number of its project a string of digits. A bucket whose `owner`
        // is null here is one the answer says nothing of.
        return found({
          kind: "storage#bucket",
          name: name.slice("gs://".length),
          location: bucket.location.toUpperCase(),
          iamConfiguration: {
            uniformBucketLevelAccess: { enabled: bucket.uniform },
            publicAccessPrevention: bucket.prevention,
          },
          ...(bucket.owner != null && { projectNumber: `${bucket.owner}` }),
        });
      }
    }
    if (words == "kms keyrings ") {
      needs(KMS);
      const location = flag(args, "location");
      const ring = state.rings[`${location}/${name}`];
      if (verb == "get-iam-policy") return policy(ring, noRing);
      if (verb == "describe") {
        if (!ring) throw noRing;
        return found({
          name: `projects/${ring.project ?? P}/locations/${location}/keyRings/${name}`,
        });
      }
    }
  }
  throw new Error(`The stand-in has no answer for: gcloud ${line}`);
};

// The flags each change takes, besides its project, account and format: one
// given any other is not a command setup makes.
const takes = (args, ...known) =>
  args
    .filter((arg) => arg.startsWith("-"))
    .every((arg) =>
      ["project", "account", "format", ...known].includes(
        /^--([a-z-]+)(=|$)/.exec(arg)?.[1],
      ),
    );
// A role added to a policy for one member, outright. Assumed: gcloud adds
// to what is there, leaves every other binding and member as it was, and
// does the same again without failing. A service account that is not there
// cannot be named in a policy.
const given = (state, args, thing, needs) => {
  const [who, role] = [flag(args, "member"), flag(args, "role")];
  if (
    !takes(args, "member", "role", "condition", "location") ||
    !who ||
    !role ||
    !args.includes("--condition=None")
  )
    return;
  return () => {
    if (needs && !state.apis.includes(needs)) throw off(needs);
    const on = thing();
    if (!on) throw absent;
    const held = (on.bindings ??= []);
    const [, address] = /^serviceAccount:(.*)$/.exec(who) ?? [];
    if (address && !state.accounts[address])
      throw failure("INVALID_ARGUMENT: Service account does not exist");
    if (held == state.bindings && who == member)
      return state.roles.includes(role) || state.roles.push(role);
    bind(held, who, role);
  };
};

// The changes, each as what it does to the project.
const change = (state, args, line) => {
  const [, , verb, name] = args;
  const words = `${args.slice(0, 2).join(" ")} `;
  if (line.startsWith(`projects add-iam-policy-binding ${P} `))
    return given(state, args, () => state);
  if (flag(args, "project") != P) return;
  if (verb == "add-iam-policy-binding") {
    if (words == "artifacts repositories ")
      return given(
        state,
        args,
        () => state.repositories[`${flag(args, "location")}/${name}`],
        REGISTRY,
      );
    if (words == "storage buckets ")
      return given(
        state,
        args,
        () => state.buckets[name.slice("gs://".length)],
        STORAGE,
      );
    if (words == "iam service-accounts ")
      return given(state, args, () => state.accounts[name], IAM);
    if (words == "kms keyrings ")
      return given(
        state,
        args,
        () => state.rings[`${flag(args, "location")}/${name}`],
        KMS,
      );
  }
  // Assumed: none of these three can be made twice.
  if (
    line.startsWith("iam service-accounts create ") &&
    takes(args, "display-name")
  )
    return () => {
      if (!state.apis.includes(IAM)) throw off(IAM);
      const address = `${name}@${P}.iam.gserviceaccount.com`;
      if (state.accounts[address]) throw accountExists;
      state.accounts[address] = { bindings: [] };
    };
  // A bucket is as private as the command asks, and no more.
  if (
    line.startsWith("storage buckets create gs://") &&
    takes(
      args,
      "location",
      "uniform-bucket-level-access",
      "public-access-prevention",
    )
  )
    return () => {
      if (!state.apis.includes(STORAGE)) throw off(STORAGE);
      const bucket = name.slice("gs://".length);
      if (state.buckets[bucket]) throw bucketExists;
      state.buckets[bucket] = {
        location: flag(args, "location") ?? "us",
        uniform: args.includes("--uniform-bucket-level-access"),
        prevention: args.includes("--public-access-prevention")
          ? "enforced"
          : "inherited",
        owner: state.project.projectNumber,
        bindings: legacy(),
      };
    };
  if (line.startsWith("kms keyrings create ") && takes(args, "location"))
    return () => {
      if (!state.apis.includes(KMS)) throw off(KMS);
      const key = `${flag(args, "location")}/${name}`;
      if (state.rings[key]) throw ringExists;
      state.rings[key] = { bindings: [] };
    };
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
        bindings: [],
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
  // Whether a change is being made.
  let changing = false;
  const run = async (args) => {
    ran.push(args);
    if (changing) throw wrong("a command while a change was being made");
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
    if (make) {
      changing = true;
      await new Promise((resolve) => setImmediate(resolve));
      changing = false;
    }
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
