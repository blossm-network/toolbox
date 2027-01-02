import {
  agentsOf,
  apis,
  baseline,
  capabilities,
  dnsAndKeys,
  gateways,
  slices,
  grants,
  keyShapes,
  lacking,
  procedureSubnet,
  retainedCacheAccess,
  networkSlice,
  satelliteAttachment,
  secretsRing,
  standing,
  unnamed,
} from "@blossm/gcp-project-contract";

import { imageOf, keysOf, knownOf, reads, storedIn } from "./resources.js";

// Whether a project is ready for the deployment of the procedures loaded,
// as one row per thing those deployments rely on. Every row is decided
// from config.yaml, the procedures' blossm.yaml
// files and reads of the project's metadata. Nothing is changed, no secret is read, and no row repeats a
// policy: it says which roles are missing and no more.
//
//   READY        the expected state is there
//   WILL CREATE  it is not there, and the deployment itself makes it
//   MISSING      a read, or config.yaml itself, shows it is not there
//   DRIFT        it is there, with a setting that conflicts
//   UNKNOWN      a read was refused or incomplete, so nothing is proved
//   EXTERNAL     it is a person's to do or confirm, where no read reaches
export const statuses = [
  "READY",
  "WILL CREATE",
  "MISSING",
  "DRIFT",
  "UNKNOWN",
  "EXTERNAL",
];

// The limit Cloud Run counts a region's CPU against, in thousandths.
const cpuQuota = "run.googleapis.com/cpu_allocation";

// What an answer is taken to say, where it is not of the form a row is
// decided from: nothing. An answer that cannot be reached into is not a
// fault of this program's, and it is not READY.
const judged =
  (decide) =>
  (...args) => {
    try {
      return decide?.(...args);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return ["UNKNOWN", "the answer is not in the form expected"];
    }
  };
// The actions that make a thing that is not there, where there are any
// for the project as it is.
const making = ({ absent }, facts) =>
  typeof absent == "function" ? absent(facts) : absent;

// The rows of a report and how one is added, for the reads of one project.
// `rows` are those it starts with.
export const table = ({ project, read, shown, rows = [] }) => {
  // Two procedures that rely on one thing share its row. `id` is the name
  // the project contract has the row under, where it describes it.
  const say = (capability, what, status, detail = "", roles, actions, id) => {
    if (rows.some((row) => row.capability == capability && row.what == what))
      return;
    // One action, several or none.
    const fixes = [actions ?? []].flat();
    rows.push({
      ...(id && { id }),
      status,
      capability,
      owner: capabilities[capability],
      what,
      detail,
      // What would let a refused read be made.
      ...(roles && { roles }),
      // What `blossm project setup` would do to make it READY, in the
      // order it would do them.
      ...(fixes.length && { actions: fixes }),
    });
  };
  const absent = (capability, what, path) =>
    say(capability, what, "MISSING", unnamed(path));
  // A row decided by one read. `decide` gets what was read and answers a
  // status and a detail, or nothing for READY, and for what setup can make
  // READY the actions that would. `fix` is that action for a thing the read
  // shows is not there.
  // `unfound` is what is said instead where a thing that is not there
  // proves nothing: UNKNOWN, with that for its detail. `gone` is what is
  // said of one that is not there, where it is more than that.
  const tell = async (
    capability,
    what,
    args,
    decide,
    of = project,
    fix,
    id,
    unfound,
    gone = "not there",
    vacant,
  ) => {
    const answer = await read(args, of);
    if (answer.unknown)
      return say(
        capability,
        what,
        "UNKNOWN",
        /another reason/.test(answer.unknown)
          ? `${answer.unknown}: run \`${shown(args, of)}\` to see why`
          : answer.roles
            ? `${answer.unknown}: ${answer.roles.join(" and ")} would let it be read`
            : answer.unknown,
        answer.roles,
        undefined,
        id,
      );
    // A thing that is to be absent, and is.
    if (answer.missing && vacant)
      return say(capability, what, ...vacant, undefined, undefined, id);
    if (answer.missing)
      return unfound
        ? say(capability, what, "UNKNOWN", unfound, undefined, undefined, id)
        : say(capability, what, "MISSING", gone, undefined, fix, id);
    const [status = "READY", detail, actions] = decide?.(answer.value) ?? [];
    say(capability, what, status, detail, undefined, actions, id);
  };
  const granted = (capability, what, args, member, roles, of) =>
    tell(
      capability,
      what,
      args,
      (policy) => {
        const missing = lacking(policy, member, roles);
        if (missing.length) return ["MISSING", `lacks ${missing.join(", ")}`];
      },
      of,
    );
  return { rows, say, absent, tell, granted, read };
};

// A row the project contract describes, decided from what is known of the
// project: `facts` is what its read and its meaning are worked out from.
// A row `of` a thing that is still to be made is decided with nothing read:
// no policy is there to read, and no one holds anything on it. Nor is
// anything read for a row that no read decides. Of any other thing, a
// policy that is not found proves nothing: the thing was not shown to be
// missing.
//
// A row that a second read decides `beside` its first has that read made
// only once the first has answered, and is told what it answered. Every
// row is told, too, the `status` of any that was told before it. One that
// names a `project` is read of that project, and not of this one, and one
// read only `once` the thing it is `of` is READY is decided with nothing
// read until then. One that says what it is when `vacant` is of a thing
// that is to be absent: not there, it is that and not MISSING.
export const told = async ({ rows, say, tell, read: ask }, row, facts) => {
  const { id, capability, what, read, beside, of, gone, project } = row;
  // ponytail: only the rows of a store kept in PostgreSQL, whose answers
  // are held to their form; the rest stop on a fault as they did.
  const decide = Object.hasOwn(slices.postgres.rows, `${id}`)
    ? judged(row.decide)
    : row.decide;
  const absent = making(row, facts);
  const thing = of && rows.find((row) => row.id == of);
  const seen = {
    status: (id) => rows.find((row) => row.id == id)?.status,
    actions: (id) => rows.find((row) => row.id == id)?.actions,
  };
  if (
    !read ||
    (row.once && thing?.status != "READY") ||
    (thing?.status == "MISSING" && thing.actions)
  ) {
    const [status = "READY", detail, actions] =
      decide(undefined, facts, seen) ?? [];
    return say(capability, what(facts), status, detail, undefined, actions, id);
  }
  const first = beside && (await ask(read(facts)));
  return tell(
    capability,
    what(facts),
    first?.value ? beside(facts) : read(facts),
    (found) =>
      first?.value
        ? decide(first.value, facts, { ...seen, beside: found })
        : decide(found, facts, seen),
    project,
    absent,
    id,
    of &&
      !row.absent &&
      "its policy was not found, where nothing showed the thing missing",
    gone?.(facts),
    row.vacant,
  );
};

// A row of what every project holds, read only once the project is known
// to have the API it needs on: `services` is what the read of the
// project's APIs answered. Until then the thing is taken to be still to
// make, and what is held on it waits for the same API as the thing, with
// no policy read. Where the read of the APIs proved nothing, the row is
// read all the same, or, for whoever gives `unread`, is UNKNOWN with that
// for its detail and nothing read.
export const toldOnce = (report, row, facts, services, unread) => {
  const needs =
    row.needs ??
    Object.assign({}, ...Object.values(slices).map(({ rows }) => rows))[row.of]
      ?.needs;
  const on = services.value?.some?.(
    (service) => service?.config?.name == needs,
  );
  const off = needs && !on && !(services.value && row.of);
  if (!off || (!services.value && !unread)) return told(report, row, facts);
  return report.say(
    row.capability,
    row.what(facts),
    ...(services.value
      ? [
          "MISSING",
          `not read: ${needs} is not enabled`,
          undefined,
          making(row, facts),
        ]
      : ["UNKNOWN", unread, undefined, undefined]),
    row.id,
  );
};

export default async ({
  config,
  procedures,
  satellite,
  setup,
  absent: uncalled,
  shared,
  registry: registryPath,
  build,
  project,
  region,
  env,
  parent,
  billingAccount,
  account,
  read,
  shown,
}) => {
  const report = table({ project, read, shown });
  const { rows, say, absent, tell } = report;

  const known = knownOf({
    config,
    procedures,
    project,
    env,
    region,
    build,
    registry: registryPath,
    parent,
    billingAccount,
    account,
  });
  const projectPolicy = baseline.rows.authority.read(known);
  const described = await read(baseline.rows.project.read(known));
  const number = described.value?.projectNumber;
  // And what its own reads say of it.
  const facts = {
    ...known,
    projectNumber: number,
    projectPolicy: (await read(projectPolicy)).value,
  };
  await told(report, baseline.rows.project, facts);
  await told(report, baseline.rows.parent, facts);
  await told(report, baseline.rows.billing, facts);
  await told(report, baseline.rows.billingAccount, facts);

  // What config.yaml sets for every service alike.
  const { loadBalancer } = procedures[0].run;

  const needed = [
    ...apis.baseline,
    ...(procedures.some(({ run }) => run.vpcNetwork) ? apis.vpc : []),
    ...(loadBalancer &&
    procedures.some(({ procedure }) => gateways.includes(procedure.procedure))
      ? apis.loadBalancer
      : []),
  ];
  await told(report, baseline.rows.apis, { needed });
  // What is on decides which of the things below are read at all.
  const services = await read(baseline.rows.apis.read(known));
  const held = (row, of = facts) => toldOnce(report, row, of, services);

  // Google's service agents, each looked for by the project's number.
  const agents = [
    ...new Set(procedures.flatMap(({ procedure }) => agentsOf(procedure))),
  ];
  for (const name of agents) {
    const agent = standing.agents[name];
    if (!number)
      say(
        agent.capability,
        agent.what(),
        "UNKNOWN",
        "the project's number could not be read",
      );
    else await told(report, agent, facts);
  }

  // The registry images are pushed to.
  const { repository } = facts;
  if (repository.project != project)
    say(
      "registry",
      "registry",
      "DRIFT",
      "config.yaml's registry is not a repository of this project",
    );
  else await told(report, baseline.rows.registry, facts);

  // The build identity and everything it holds.
  const builder = `serviceAccount:${build}`;
  if (!build.endsWith(`@${project}.iam.gserviceaccount.com`))
    say("buildIdentity", "build identity", "DRIFT", "of another project");
  else {
    await held(standing.rows.buildIdentity);
    await held(standing.rows.buildProjectRoles);
    if (repository?.project == project)
      await told(report, standing.rows.buildRegistryWrite, facts);
  }

  // The three buckets, each with what the build identity holds on it. One
  // config.yaml does not name is said to be missing there.
  const bucket = async (which, on, path) => {
    const kept = standing.rows[`${which}Bucket`];
    if (!facts.buckets[which]) return absent(kept.capability, kept.label, path);
    await held(kept);
    await held(on);
  };
  await bucket("source", standing.rows.buildOnSourceBucket);
  await bucket(
    "secrets",
    standing.rows.buildOnSecretsBucket,
    `vendors.cloud.gcp.secretsBuckets.${env}`,
  );
  await bucket(
    "roles",
    standing.rows.buildOnRolesBucket,
    `vendors.cloud.gcp.rolesBuckets.${env}`,
  );
  await held(standing.rows.secretsRing);

  // Pub/Sub's push identity.
  await held(standing.rows.pushIdentity);
  await held(standing.rows.buildActsAsPush);

  if (uncalled.length)
    say(
      "service",
      "procedures it calls",
      // Another network's are never looked for here, so one not found is one
      // this workspace does not have.
      "MISSING",
      `not in this workspace: ${uncalled
        .map(({ procedure, name, domain, service, context }) =>
          [procedure, name, domain, service, context].filter(Boolean).join(" "),
        )
        .join(", ")}`,
    );

  // The zone and the signing keys the procedures share, as the project
  // contract describes them for these.
  const reach = dnsAndKeys(shared);
  // In the order setup sees to them, whichever procedure asks for which:
  // the zone, what is held on it, and each ring with its keys after it.
  for (const row of Object.values(reach.rows)) await held(row);
  // A key that is there signs nothing with no version enabled. One that is
  // not READY has said why already.
  for (const key of shared.keys)
    if (
      rows.find(
        ({ id }) => id == `kms:key:${key.location}/${key.ring}/${key.name}`,
      )?.status == "READY"
    )
      await tell(
        "applicationKeys",
        `enabled version of key ${key.ring}/${key.name}`,
        reads.enabledVersions(key),
        (versions) =>
          versions.length ? [] : ["MISSING", "no version of it is enabled"],
      );

  // The network the services may share, only where config.yaml has its
  // switches: what the operator holds to read it comes with their roles.
  const { operatorNetworkRoles, ...network } = networkSlice(
    setup?.serviceNetworking,
  ).rows;
  for (const row of Object.values(network)) await held(row);

  // What each procedure asks for itself. No procedure's rows wait on
  // another's, so they are read together, as many at once as the reader
  // allows: each into a table of its own that starts with the rows so far,
  // and all of them added below in the order of the procedures.
  const accounts =
    number &&
    (!services.value ||
      services.value.some?.(
        (service) => service?.config?.name == "iam.googleapis.com",
      ));
  const each = async (entry, report) => {
    const { say, tell, granted } = report;
    const { procedure, at, run, postgres, upstream } = entry;
    const kind = procedure.procedure;
    const held = (row, of = facts) => toldOnce(report, row, of, services);
    // What is called and not deployed is to be there already. Its image is
    // what the build of whatever calls it pulls.
    if (upstream) {
      if (repository?.project == project)
        await tell(
          "registry",
          `image of ${at}`,
          reads.image(imageOf(entry, registryPath)),
          undefined,
          project,
          undefined,
          undefined,
          undefined,
          "not there: it is called by what is deployed, so deploy it first",
        );
      return;
    }
    // Its own runtime identity. Its deployment creates it where it is not
    // there: nothing is read of a project that is not, or has IAM off.
    const made = ["WILL CREATE", "named, and made by its first deployment"];
    if (!accounts) say("runtimeIdentity", `runtime identity of ${at}`, ...made);
    else
      await tell(
        "runtimeIdentity",
        `runtime identity of ${at}`,
        reads.account(run.serviceAccount),
        (found) => standing.rows.buildIdentity.decide(found, facts),
        project,
        undefined,
        undefined,
        undefined,
        undefined,
        made,
      );

    // PostgreSQL, for a store kept in it.
    if (postgres) {
      const { sqlProject, store, kept: named } = storedIn(entry, setup);
      // As config.yaml names them, with what it chooses for the instance.
      const kept = { ...facts, ...named };
      const its = (name) => held(slices.postgres.rows[name], kept);
      if (sqlProject != project)
        say("sqlInstance", "Cloud SQL instance", "DRIFT", "of another project");
      else {
        await its("sqlInstance");
        await its(`${store}Database`);
      }
      await its(`${store}Login`);
      await its(`${store}Secret`);
      await its(`${store}Password`);
      await its(`${store}SecretAdmin`);
      await its("buildGrantsSqlClient");
    }

    if (run.vpcNetwork)
      await told(report, procedureSubnet(run.vpcNetwork), facts);

    // What it may still hold on the cache's secrets, where config.yaml has
    // the switches and it is not attached.
    if (run.redisDetached)
      for (const row of retainedCacheAccess({
        at,
        account: run.serviceAccount,
      }))
        await told(report, row, facts);

    // The keys the procedure declares, and the secret a command gateway reads.
    const seen = new Set();
    for (const key of keysOf(entry, { env, build })) {
      const { ring, name, location = "global", use } = key;
      const expected = keyShapes[use];
      const id = `${location}/${ring}/${name}/${expected.purpose}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const stored = ring == secretsRing.name;
      // A key that signs is one setup makes, with its ring: read above,
      // by the rows setup reads it by.
      if (expected == keyShapes.sign) continue;
      await tell(
        stored ? "secretKeys" : "applicationKeys",
        stored ? `stored secret ${name}` : `key ${ring}/${name}`,
        reads.key(key),
        (found) => {
          if (found.purpose != expected.purpose)
            return ["DRIFT", `its purpose is not ${expected.purpose}`];
          if (
            expected.algorithm &&
            found.versionTemplate?.algorithm != expected.algorithm
          )
            return ["DRIFT", `its algorithm is not ${expected.algorithm}`];
        },
      );
      // What the key wraps, where it is kept: listed, and never read.
      const unkept = `not stored: store it with \`blossm secret create ${name}\``;
      if (stored && facts.buckets.secrets)
        await tell(
          "secretKeys",
          `stored secret ${name}, as it is kept`,
          reads.secretObject(facts.buckets.secrets, name),
          (listed) => (listed.length ? [] : ["MISSING", unkept]),
          project,
          undefined,
          undefined,
          undefined,
          unkept,
        );
    }

    // What only a gateway needs: a name the world can reach it by.
    if (gateways.includes(kind)) {
      const { domain } = shared.zone;
      say(
        "dnsDelegation",
        "DNS delegation",
        "EXTERNAL",
        `the parent of ${domain} must hold the zone's NS and DS records`,
      );
      if (run.loadBalancer) {
        const { urlMap, certificateMap, securityPolicy } = run.loadBalancer;
        await tell("loadBalancer", `url map ${urlMap}`, [
          "compute",
          "url-maps",
          "describe",
          urlMap,
          "--global",
        ]);
        await tell("loadBalancer", `security policy ${securityPolicy}`, [
          "compute",
          "security-policies",
          "describe",
          securityPolicy,
          "--global",
        ]);
        await tell("loadBalancer", `certificate map ${certificateMap}`, [
          "certificate-manager",
          "maps",
          "describe",
          certificateMap,
        ]);
        await granted(
          "buildLoadBalancerRoles",
          "build identity adds to the load balancer",
          projectPolicy,
          builder,
          grants.build.loadBalancer,
        );
      } else
        await tell(
          "domainVerification",
          "domain verification",
          ["domains", "list-user-verified"],
          (domains) =>
            domains.some(({ id }) => domain == id || domain.endsWith(`.${id}`))
              ? [
                  "EXTERNAL",
                  "verified for this account. The build identity must be an owner of the property too, which only Search Console shows",
                ]
              : ["MISSING", `${domain} is not verified for this account`],
        );
      await tell(
        "organizationPolicy",
        "organization policy",
        [
          "resource-manager",
          "org-policies",
          "describe",
          "run.managed.requireInvokerIam",
          "--effective",
        ],
        (found) =>
          found.booleanPolicy?.enforced
            ? [
                "EXTERNAL",
                "run.managed.requireInvokerIam is enforced, which forbids a public gateway: the organization must except this project",
              ]
            : [],
      );
    }
  };
  const tables = procedures.map(() =>
    table({ project, read, shown, rows: [...rows] }),
  );
  const before = rows.length;
  await Promise.all(
    procedures.map((entry, index) => each(entry, tables[index])),
  );
  for (const { rows: its } of tables)
    for (const row of its.slice(before))
      say(
        row.capability,
        row.what,
        row.status,
        row.detail,
        row.roles,
        row.actions,
        row.id,
      );

  // Every service counts its most instances against the region's CPU. The
  // read gives the limit and not what is in use: a count over the limit is
  // proved too much, and one within it is left for a person to confirm.
  const bounded = procedures.every(({ run }) => run.maxInstances);
  const asked = Math.ceil(
    procedures.reduce(
      (sum, { run }) => sum + (run.cpu ?? 1) * run.maxInstances * 1000,
      0,
    ),
  );
  if (!bounded)
    say(
      "quota",
      "Cloud Run CPU quota",
      "EXTERNAL",
      `config.yaml sets no maxInstances.${env}, so the count has no bound: confirm the headroom`,
    );
  else
    await tell(
      "quota",
      "Cloud Run CPU quota",
      ["beta", "quotas", "info", "list", "--service=run.googleapis.com"],
      (found) => {
        const quota = (found.quotaInfos ?? found).find?.(
          ({ metric }) => metric == cpuQuota,
        );
        const limit = (quota?.dimensionsInfos ?? quota?.dimensionsInfo)?.find(
          ({ dimensions, applicableLocations }) =>
            dimensions?.region == region ||
            (applicableLocations ?? []).includes(region),
        )?.details?.value;
        if (limit == undefined || !Number.isFinite(Number(limit)))
          return ["UNKNOWN", `the read names no CPU limit for ${region}`];
        const of = `${procedures.length} ${procedures.length == 1 ? "service counts" : "services count"} ${asked} thousandths of a CPU in ${region}`;
        // A limit of -1 is none. A limit that covers the count proves no
        // room: what is already in use is not read.
        if (Number(limit) < 0) return ["READY", `${of}, which has no limit`];
        return asked <= Number(limit)
          ? [
              "EXTERNAL",
              `${of}, of a limit of ${limit}: confirm that what is already in use leaves room`,
            ]
          : [
              "MISSING",
              `${of}, over the limit of ${limit}: lower maxInstances.${env} or ask Google to raise the quota`,
            ];
      },
    );

  // The person deploying.
  if (!account)
    say(
      "operatorRoles",
      "operator's roles",
      "UNKNOWN",
      "name the account that deploys with --account to check them",
    );
  else {
    await held(standing.rows.operatorProjectRoles);
    if (build.endsWith(`@${project}.iam.gserviceaccount.com`))
      await held(standing.rows.operatorActsAsBuild);
    await held(standing.rows.operatorOnSourceBucket);
    if (facts.buckets.secrets)
      await held(standing.rows.operatorOnSecretsBucket);
    await held(standing.rows.operatorOnSecretsRing);
    if (procedures.some(({ postgres }) => postgres))
      await held(slices.postgres.rows.operatorDatabaseRoles);
    if (operatorNetworkRoles) await held(operatorNetworkRoles);
  }

  // A network that is not the core leans on one that is: what it holds
  // there, as the project contract describes it.
  if (satellite) {
    const attached = satelliteAttachment(satellite);
    for (const row of [...Object.values(attached.rows), attached.key])
      await told(report, row, facts);
  }

  return rows;
};
