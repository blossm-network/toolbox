import { execFile } from "node:child_process";

import {
  apis,
  baseline,
  coreReads,
  formed,
  grants,
  unformed,
} from "@blossm/gcp-project-contract";

// How `blossm project` asks Google Cloud anything. Every command it may run
// is listed here, and each one reads: nothing in this file can change a
// project, and nothing reads what a secret holds. A command for a project
// config.yaml does not name is refused before it is run.

// The reads, by the words each begins with. `named` says the project is the
// command's own argument. `billed` says the
// read is charged to the project: left alone, gcloud charges a Resource
// Manager read to a project of its own that everyone shares, whose limit
// others use up. A read of the project itself is `probed`: it is charged
// to the project only once the project's APIs are known to allow that, and
// to the shared project until then, so that a project with nothing on yet
// can still be read.
//
// `role` is the narrowest predefined role that only reads and holds
// `permission`, which is what the read needs. A read that is refused names
// it, so every read has one. Each was confirmed against Google's role
// reference on 2026-12-09. No role of Cloud Storage's own that only reads
// holds `storage.buckets.getIamPolicy`, so that read names the Security
// Reviewer. Which domains an account has verified is the account's own to
// see, and no role gives it. The three a whole-network check added, of a
// bucket's objects, a key's versions and an image, were added on 2027-01-02
// and are not yet confirmed against it.
//
// Google documents `gcloud quotas info list`. The gcloud this was run
// with on 2026-12-09 has it only as `gcloud beta quotas info list`, so
// that is what is run.
const read = (role, permission, how = {}) => ({ role, permission, ...how });
const charged = "roles/serviceusage.serviceUsageConsumer";
export const reads = {
  "projects describe": read("roles/browser", "resourcemanager.projects.get", {
    named: true,
    billed: "probed",
  }),
  "projects get-iam-policy": read(
    "roles/browser",
    "resourcemanager.projects.getIamPolicy",
    { named: true, billed: "probed" },
  ),
  "billing projects describe": read(
    "roles/browser",
    "resourcemanager.projects.get",
    { named: true },
  ),
  "services list": read(
    "roles/serviceusage.serviceUsageViewer",
    "serviceusage.services.list",
  ),
  "artifacts repositories describe": read(
    "roles/artifactregistry.reader",
    "artifactregistry.repositories.get",
  ),
  "artifacts repositories get-iam-policy": read(
    "roles/artifactregistry.viewer",
    "artifactregistry.repositories.getIamPolicy",
  ),
  "storage buckets describe": read(
    "roles/storage.bucketViewer",
    "storage.buckets.get",
  ),
  "storage buckets get-iam-policy": read(
    "roles/iam.securityReviewer",
    "storage.buckets.getIamPolicy",
  ),
  // Whether an object is in a bucket, by its name: listing gives nothing an
  // object holds, and this role cannot read one.
  "storage ls": read(
    "roles/storage.legacyBucketReader",
    "storage.objects.list",
  ),
  "iam service-accounts describe": read(
    "roles/iam.serviceAccountViewer",
    "iam.serviceAccounts.get",
  ),
  "iam service-accounts get-iam-policy": read(
    "roles/iam.serviceAccountViewer",
    "iam.serviceAccounts.getIamPolicy",
  ),
  "kms keyrings describe": read(
    "roles/cloudkms.viewer",
    "cloudkms.keyRings.get",
  ),
  "kms keyrings get-iam-policy": read(
    "roles/cloudkms.viewer",
    "cloudkms.keyRings.getIamPolicy",
  ),
  "kms keys describe": read("roles/cloudkms.viewer", "cloudkms.cryptoKeys.get"),
  // What versions a key has and the state of each.
  "kms keys versions list": read(
    "roles/cloudkms.viewer",
    "cloudkms.cryptoKeyVersions.list",
  ),
  // Whether an image is in the registry, and nothing of its layers.
  "artifacts docker images describe": read(
    "roles/artifactregistry.reader",
    "artifactregistry.repositories.downloadArtifacts",
  ),
  "sql instances describe": read(
    "roles/cloudsql.viewer",
    "cloudsql.instances.get",
  ),
  "sql databases describe": read(
    "roles/cloudsql.viewer",
    "cloudsql.databases.get",
  ),
  "secrets describe": read(
    "roles/secretmanager.viewer",
    "secretmanager.secrets.get",
  ),
  // What versions a secret has and the state of each, and nothing one
  // holds.
  "secrets versions list": read(
    "roles/secretmanager.viewer",
    "secretmanager.versions.list",
  ),
  "secrets get-iam-policy": read(
    "roles/secretmanager.viewer",
    "secretmanager.secrets.getIamPolicy",
  ),
  "dns managed-zones describe": read(
    "roles/dns.reader",
    "dns.managedZones.get",
  ),
  "dns managed-zones get-iam-policy": read(
    "roles/dns.viewer",
    "dns.managedZones.getIamPolicy",
  ),
  "compute networks subnets describe": read(
    grants.operator.network[0],
    "compute.subnetworks.get",
  ),
  "compute networks subnets list": read(
    grants.operator.network[0],
    "compute.subnetworks.list",
  ),
  "compute addresses list": read(
    grants.operator.network[0],
    "compute.globalAddresses.list",
  ),
  "compute networks describe": read(
    grants.operator.network[0],
    "compute.networks.get",
  ),
  "compute addresses describe": read(
    grants.operator.network[0],
    "compute.globalAddresses.get",
  ),
  "compute firewall-rules describe": read(
    grants.operator.network[0],
    "compute.firewalls.get",
  ),
  // Fixed outbound: the network's routes, the region's routers with their
  // NATs, and its own NAT. The
  // regional address is read by the same words as a global one, which
  // the same role reads with compute.addresses.get.
  "compute routes list": read(
    grants.operator.network[0],
    "compute.routes.list",
  ),
  "compute routers list": read(
    grants.operator.network[0],
    "compute.routers.list",
  ),
  "compute routers nats describe": read(
    grants.operator.network[0],
    "compute.routers.get",
  ),
  // Which of a network's ranges are peered with Google's services.
  "services vpc-peerings list": read(
    "roles/servicenetworking.viewer",
    "servicenetworking.services.get",
  ),
  // What an instance is, and nothing it is reached with: its AUTH string
  // is another command's, which is not a read here.
  "redis instances describe": read("roles/redis.viewer", "redis.instances.get"),
  "compute url-maps describe": read(
    "roles/compute.networkViewer",
    "compute.urlMaps.get",
  ),
  "compute security-policies describe": read(
    "roles/compute.viewer",
    "compute.securityPolicies.get",
  ),
  "certificate-manager maps describe": read(
    "roles/certificatemanager.viewer",
    "certificatemanager.certmaps.get",
  ),
  "resource-manager org-policies describe": read(
    "roles/orgpolicy.policyViewer",
    "orgpolicy.policy.get",
    { billed: true },
  ),
  "beta quotas info list": read(
    "roles/cloudquotas.viewer",
    "cloudquotas.quotas.get",
    { billed: true },
  ),
  // Not account-wide, whatever its name: gcloud asks Cloud Run for the
  // domains verified for the project it is given.
  "domains list-user-verified": read(
    "roles/run.viewer",
    "run.authorizeddomains.list",
  ),
};

const LOGIN = "the login has expired or is missing: run `gcloud auth login`";

// Why a read gave no answer. What gcloud printed is looked at for the kind
// of failure and never repeated: it can hold the address of the account
// signed in. Only a plain "not there" counts as absence. A refusal can read
// the same as one, so a refusal is never taken for one. A limit on how
// often may be asked is told first: its words are of a quota, and it is
// neither a refusal nor anything about the project's own quotas.
export const outcome = (error) => {
  const stderr = typeof error?.stderr == "string" ? error.stderr : "";
  if (error?.code === "ENOENT")
    return { unknown: "gcloud is not installed, or is not on the PATH" };
  if (error?.killed) return { unknown: "gcloud gave no answer in a minute" };
  if (/RESOURCE_EXHAUSTED|RATE_LIMIT_EXCEEDED|quota exceeded/i.test(stderr))
    return { unknown: "rate limited: run it again in a minute", limited: true };
  if (/invalid choice|alternate release tracks/i.test(stderr))
    return { unknown: "this gcloud has no such command: update gcloud" };
  if (
    /PERMISSION_DENIED|permission|forbidden|not authorized|access denied|\b403\b|SERVICE_DISABLED|is disabled|has not been used/i.test(
      stderr,
    )
  )
    return {
      unknown: "permission denied, or the API is not enabled",
      denied: true,
    };
  if (
    /reauthenticat|gcloud auth login|credentialed accounts|active account/i.test(
      stderr,
    )
  )
    return { unknown: LOGIN };
  // The last is how `gcloud storage ls` says it of an object.
  if (
    /NOT_FOUND|not found|does not exist|\b404\b|matched no objects/i.test(
      stderr,
    )
  )
    return { missing: true };
  return { unknown: "the read failed for another reason" };
};

// What gcloud is run with. It is given no input and a minute: a read that
// stops to ask something (to install a component, say) has no one to answer
// it, and would otherwise hold the whole report. And it is made to ask: an
// operator who has turned gcloud's questions off has every one answered with
// its default, and the default for installing a component is yes. `--quiet`
// and the value 1 do the same, so neither is used here.
export const unattended = (env = process.env) => ({
  maxBuffer: 64 * 1024 * 1024,
  timeout: 60_000,
  env: { ...env, CLOUDSDK_CORE_DISABLE_PROMPTS: "0" },
});

const gcloud = (args) =>
  new Promise((resolve, reject) =>
    execFile("gcloud", args, unattended(), (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stderr })) : resolve(stdout),
    ).stdin.end(),
  );

// Whether a refusal says Service Usage is off on this very project. That
// alone is taken for a project whose APIs are off: a refusal that names
// another API or another project, or that only says no, proves nothing.
// `names` are what the project goes by: its id, and its number once the
// read of the project has given it. Each is looked for as a whole word.
// The forms are an assumption of what gcloud prints, not yet held against
// a real refusal: another that is captured from one is added to `offForms`.
const word = (name, inside) =>
  new RegExp(
    `(?<![a-z0-9${inside}])${name.replaceAll(".", "\\.")}(?![a-z0-9-]|\\.[a-z0-9])`,
  );
const offForms = [
  (stderr, name) =>
    /SERVICE_DISABLED/.test(stderr) &&
    word(apis.quota[0], ".-").test(stderr) &&
    word(name, "-").test(stderr),
];
const usageOff = (stderr, names) =>
  names.some(
    (name) =>
      name != null &&
      /^[a-z0-9-]+$/.test(`${name}`) &&
      offForms.some((form) => form(stderr, `${name}`)),
  );

const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

// A reader for the projects named. `read(args, project)` answers
// `{ value }` with what the command printed as JSON, `{ missing: true }` when
// the thing is plainly not there, or `{ unknown }` with why nothing could be
// told, and with the `roles` that would let it be read where it was refused. The same read is run once. `issued` holds every command run, as its
// arguments, and `shown` gives one as a line for a person to run. The first
// project named is the one being looked at. The only other there can be is
// the core's, of what `satellite` says a network leans on there, and of
// that project nothing is read but the contract's two reads of its
// repository, argument for argument: any other read of it is refused here,
// before anything is run. Its project is never said: a line shown has a
// place for it. `exact` gives a read of the project looked at as the
// arguments it would be run with, for a person to run themselves: nothing
// is left out of it, so it is not for a report.
//
// The contract's four first reads of a project are made together the first
// time any of them is asked for: one at a time, in the contract's order.
// The APIs are read first, charged to the shared project. Only if they have
// every API of `apis.quota` on are the project's own two reads charged to
// the project. A read charged to the shared project that is refused for
// asking too often is made once more after a minute, and no more: `sleep`
// stands in for the minute in tests.
//
// No more than `LIMIT` reads are running at once, whoever asks for them:
// what asks for many at a time is answered as fast as that allows.
export const LIMIT = 8;
export default ({
  projects: [looked, ...others],
  satellite,
  account,
  run = gcloud,
  sleep = wait,
}) => {
  const core = satellite?.core?.project;
  // Arguments are compared one by one, never as a line: two arguments run
  // together are not the two.
  const same = (a, b) =>
    a.length == b.length && a.every((arg, index) => arg === b[index]);
  const ofCore = coreReads(satellite);
  if (others.length)
    throw new Error("A reader is of one project, and its core's.");
  const projects = [looked, ...(core ? [core] : [])];
  const issued = [];
  const answers = new Map();
  // By project: whether its own reads are charged to it.
  const charges = new Map();
  let running = 0;
  const waiting = [];
  // One of the `LIMIT` places, handed on to whoever waits when it is done.
  const placed = async (read) => {
    if (running < LIMIT) running++;
    else await new Promise((resolve) => waiting.push(resolve));
    try {
      return await read();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
  const command = (args, project) => {
    const words = args.join(" ");
    const key = Object.keys(reads).find((key) => {
      const begins = key.split(" ");
      return same(begins, args.slice(0, begins.length));
    });
    if (!key) throw new Error(`\`gcloud ${words}\` is not a read.`);
    if (!projects.includes(project))
      throw new Error(`config.yaml does not name the project ${project}.`);
    if (project !== looked && !ofCore.some((known) => same(known, args)))
      throw new Error("That is not a read of a core's repository.");
    const { named, billed, role } = reads[key];
    if (
      (named && args[key.split(" ").length] !== project) ||
      args.some((arg) => /^--(billing-)?project\b/.test(arg))
    )
      throw new Error(`\`gcloud ${words}\` is of another project.`);
    const own = billed == "probed" ? charges.get(project) === true : !!billed;
    return {
      role,
      own,
      full: [
        ...args,
        ...(named ? [] : [`--project=${project}`]),
        ...(own ? [`--billing-project=${project}`] : []),
        "--format=json",
      ],
    };
  };
  // An address is never shown, wherever in an argument it is: only a
  // place to put it back.
  const shown = (args, project = projects[0]) =>
    `gcloud ${command(args, project)
      .full.map((arg) =>
        project != projects[0] && arg == `--project=${project}`
          ? "--project=<core-project>"
          : arg.replace(/[^\s=:,]+@[^\s,]+/g, "<address>"),
      )
      .join(" ")}`;
  // One read, run now. `first` marks one of the four first reads, and
  // `refused` is handed what gcloud printed when it failed, which goes no
  // further than this reader.
  const once = async (args, project, first, refused) => {
    const { role, own, full } = command(args, project);
    const attempt = () =>
      placed(() => {
        issued.push(full);
        return run([
          ...full,
          ...(account ? [`--account=${account}`] : []),
        ]).then(
          (stdout) => {
            try {
              const value = JSON.parse(stdout);
              // The project's policy decides rows of every part, so one that
              // is not in the form of a policy proves nothing to any of them.
              return args.slice(0, 2).join(" ") == "projects get-iam-policy" &&
                !formed.policy(value)
                ? { unknown: unformed[1] }
                : { value };
            } catch {
              return { unknown: "the answer was incomplete" };
            }
          },
          (error) => {
            refused?.(typeof error?.stderr == "string" ? error.stderr : "");
            const { denied, ...told } = outcome(error);
            return denied && role
              ? { ...told, roles: [role, ...(own ? [charged] : [])] }
              : told;
          },
        );
      });
    let answer = await attempt();
    if (first && !own && answer.limited) {
      await sleep(60_000);
      answer = await attempt();
    }
    const { limited, ...told } = answer;
    return told;
  };
  // Kept by its arguments as they are, so no two reads share an answer.
  const key = (args, project) => JSON.stringify([project, ...args]);
  const firsts = (project) =>
    baseline.bootstrap.map((id) => baseline.rows[id].read({ project }));
  const started = new Map();
  const bootstrap = (project) => {
    if (!started.has(project))
      started.set(
        project,
        (async () => {
          const [probe, ...rest] = firsts(project);
          let refusal;
          const services = await once(
            probe,
            project,
            true,
            (stderr) => (refusal = stderr),
          );
          answers.set(key(probe, project), services);
          const enabled = Array.isArray(services.value)
            ? services.value.map((service) => service?.config?.name)
            : [];
          charges.set(
            project,
            apis.quota.every((name) => enabled.includes(name)),
          );
          for (const args of rest)
            answers.set(key(args, project), await once(args, project, true));
          // A refused read of the APIs is taken for APIs that are off only
          // now that the project has been read, and so its number is known.
          const described = answers.get(
            key(baseline.rows.project.read({ project }), project),
          );
          if (
            refusal !== undefined &&
            services.unknown &&
            usageOff(refusal, [project, described.value?.projectNumber])
          )
            answers.set(key(probe, project), { value: [] });
        })(),
      );
    return started.get(project);
  };
  const read = (args, project = projects[0]) => {
    // Refused here, before anything is run, if it is not a read.
    command(args, project);
    const at = key(args, project);
    if (firsts(project).some((first) => key(first, project) == at))
      return bootstrap(project).then(() => answers.get(at));
    if (!answers.has(at)) answers.set(at, once(args, project));
    return answers.get(at);
  };
  const exact = (args) => [
    ...command(args, looked).full,
    ...(account ? [`--account=${account}`] : []),
  ];
  return { read, shown, exact, issued };
};
