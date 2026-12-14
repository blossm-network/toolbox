import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import {
  agentsOf,
  apis,
  baseline,
  capabilities,
  grants,
  heldToSqlClient,
  lacking,
  names,
  pushIdentity,
  repositoryOf,
  secretsRing,
  standing,
  unnamed,
} from "@blossm/gcp-project-contract";
import gatewayKeys from "@blossm/merge-cli-template/src/gateway_keys.js";
import signingKey from "@blossm/merge-cli-template/src/write_build/steps/create_asymmetric_sign_key.js";
import encryptionKey from "@blossm/merge-cli-template/src/write_build/steps/create_symmetric_encrypt_key.js";

// Whether a project is ready for the first deployment of one procedure and
// of every procedure it calls, as one row per thing those deployments rely
// on. Every row is decided from config.yaml, the procedures' blossm.yaml
// files and reads of the project's metadata. Nothing is changed, no secret is read, and no row repeats a
// policy: it says which roles are missing and no more.
//
//   READY     the expected state is there
//   MISSING   a read, or config.yaml itself, shows it is not there
//   DRIFT     it is there, with a setting that conflicts
//   UNKNOWN   a read was refused or incomplete, so nothing is proved
//   EXTERNAL  it is a person's to do or confirm, where no read reaches
export const statuses = ["READY", "MISSING", "DRIFT", "UNKNOWN", "EXTERNAL"];

const gateways = ["command-gateway", "fact-gateway", "view-gateway"];

// What a key made by a deployment's own steps is described as: the purpose
// and algorithm those steps ask for, in the words `describe` answers with.
const purposes = {
  "asymmetric-signing": "ASYMMETRIC_SIGN",
  encryption: "ENCRYPT_DECRYPT",
};
const keySteps = {
  sign: signingKey,
  verify: signingKey,
  encrypt: encryptionKey,
  decrypt: encryptionKey,
};
export const expectedKey = (use) => {
  const { args } = keySteps[use]({});
  const flag = (name) =>
    args
      .find((arg) => `${arg}`.startsWith(`--${name}=`))
      ?.slice(name.length + 3);
  return {
    purpose: purposes[flag("purpose")],
    algorithm: flag("default-algorithm")?.toUpperCase().replaceAll("-", "_"),
  };
};

// The limit Cloud Run counts a region's CPU against, in thousandths.
const cpuQuota = "run.googleapis.com/cpu_allocation";

// The rows of a report and how one is added, for the reads of one project.
export const table = ({ project, read, shown }) => {
  const rows = [];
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
  // proves nothing: UNKNOWN, with that for its detail.
  const tell = async (
    capability,
    what,
    args,
    decide,
    of = project,
    fix,
    id,
    unfound,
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
    if (answer.missing)
      return unfound
        ? say(capability, what, "UNKNOWN", unfound, undefined, undefined, id)
        : say(capability, what, "MISSING", "not there", undefined, fix, id);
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
  return { rows, say, absent, tell, granted };
};

// A row the project contract describes, decided from what is known of the
// project: `facts` is what its read and its meaning are worked out from.
// A row `of` a thing that is still to be made is decided with nothing read:
// no policy is there to read, and no one holds anything on it. Of any
// other thing, a policy that is not found proves nothing: the thing was not
// shown to be missing.
export const told = (
  { rows, say, tell },
  { id, capability, what, read, decide, absent, of },
  facts,
) => {
  const thing = of && rows.find((row) => row.id == of);
  if (thing?.status == "MISSING" && thing.actions) {
    const [status = "READY", detail, actions] = decide(undefined, facts) ?? [];
    return say(capability, what(facts), status, detail, undefined, actions, id);
  }
  return tell(
    capability,
    what(facts),
    read(facts),
    (found) => decide(found, facts),
    undefined,
    absent,
    id,
    of && "its policy was not found, where nothing showed the thing missing",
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
    row.needs ?? { ...baseline.rows, ...standing.rows }[row.of]?.needs;
  const on = services.value?.some?.(
    (service) => service?.config?.name == needs,
  );
  const off = needs && !on && !(services.value && row.of);
  if (!off || (!services.value && !unread)) return told(report, row, facts);
  return report.say(
    row.capability,
    row.what(facts),
    ...(services.value
      ? ["MISSING", `not read: ${needs} is not enabled`, undefined, row.absent]
      : ["UNKNOWN", unread, undefined, undefined]),
    row.id,
  );
};

export default async ({
  config,
  procedures,
  absent: uncalled,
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
  const gcp = config.vendors.cloud.gcp;
  const report = table({ project, read, shown });
  const { rows, say, absent, tell, granted } = report;

  // The project itself, and what is known of it before it is read.
  const known = {
    project,
    env,
    region,
    number: gcp.computeUrlIds?.[env],
    parent,
    billingAccount,
    account,
    build,
    push: pushIdentity(project),
    buckets: {
      source: names.sourceBucket(project),
      secrets: gcp.secretsBuckets?.[env],
      roles: gcp.rolesBuckets?.[env],
    },
    repository: repositoryOf(registryPath),
    loadBalancer: !!procedures[0].run.loadBalancer,
  };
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
  const { vpcConnector: connector, loadBalancer } = procedures[0].run;

  const needed = [
    ...apis.baseline,
    ...(connector || procedures.some(({ run }) => run.vpcNetwork)
      ? apis.vpc
      : []),
    ...(loadBalancer &&
    procedures.some(({ procedure }) => gateways.includes(procedure.procedure))
      ? apis.loadBalancer
      : []),
  ];
  await told(report, baseline.rows.apis, { needed });
  // What is on decides which of the things below are read at all.
  const services = await read(baseline.rows.apis.read(known));
  const held = (row) => toldOnce(report, row, facts, services);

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

  // A network every service reaches through.
  if (connector == null)
    say("vpcConnector", "VPC connector", "READY", "none, as config.yaml says");
  else
    await tell(
      "vpcConnector",
      `VPC connector ${connector}`,
      [
        "compute",
        "networks",
        "vpc-access",
        "connectors",
        "describe",
        connector.split("/").pop(),
        `--region=${region}`,
      ],
      (found) => (found.state == "READY" ? [] : ["DRIFT", "not ready"]),
    );

  // What each procedure asks for itself.
  const seen = new Set();
  for (const { procedure, at, run, postgres } of procedures) {
    const kind = procedure.procedure;
    // Its own runtime identity. Its deployment creates it.
    say(
      "runtimeIdentity",
      `runtime identity of ${at}`,
      "READY",
      "named, and made by its first deployment",
    );

    // PostgreSQL, for a store kept in it.
    if (postgres) {
      const { database, user, cloudSqlInstance, passwordSecret } = postgres;
      const [sqlProject, sqlRegion, instance] = cloudSqlInstance.split(":");
      const [secret, version] = passwordSecret.split(":");
      if (sqlProject != project)
        say("sqlInstance", "Cloud SQL instance", "DRIFT", "of another project");
      else {
        await tell(
          "sqlInstance",
          `Cloud SQL instance ${instance}`,
          ["sql", "instances", "describe", instance],
          (found) => {
            const wrong = [
              found.connectionName != cloudSqlInstance &&
                "not the connection config.yaml names",
              found.region != sqlRegion && `not in ${sqlRegion}`,
              !`${found.databaseVersion}`.startsWith("POSTGRES_") &&
                "not PostgreSQL",
              found.settings?.connectorEnforcement != "REQUIRED" &&
                "connections outside a connector are allowed",
              found.settings?.ipConfiguration?.sslMode != "ENCRYPTED_ONLY" &&
                "unencrypted connections are allowed",
            ].filter(Boolean);
            if (wrong.length) return ["DRIFT", wrong.join(", ")];
            if (found.state != "RUNNABLE") return ["MISSING", "not running"];
          },
        );
        await tell("sqlDatabases", `database ${database}`, [
          "sql",
          "databases",
          "describe",
          database,
          `--instance=${instance}`,
        ]);
      }
      // A login is made in SQL, and only SQL shows what it may do.
      say(
        "sqlRoles",
        `database login ${user}`,
        "EXTERNAL",
        `confirm in SQL that it is a plain login with CONNECT and CREATE on ${database}`,
      );
      await tell(
        "passwordSecrets",
        `password secret ${secret}`,
        ["secrets", "describe", secret],
        (found) => {
          const locations = (
            found.replication?.userManaged?.replicas ?? []
          ).map(({ location }) => location);
          if (locations.length != 1 || locations[0] != region)
            return ["DRIFT", `not kept in ${region} alone`];
        },
      );
      // Its state says it can be bound. What it holds is never read.
      await tell(
        "passwordSecrets",
        `password secret ${secret}, version ${version}`,
        ["secrets", "versions", "describe", version, `--secret=${secret}`],
        (found) => (found.state == "ENABLED" ? [] : ["DRIFT", "not enabled"]),
      );
      {
        await granted(
          "buildSecretAdmin",
          `build identity grants the password secret ${secret}`,
          ["secrets", "get-iam-policy", secret],
          builder,
          grants.build.passwordSecret,
        );
        const { role, condition } = grants.build.projectIam;
        await tell(
          "buildGrantsSqlClient",
          "build identity grants the Cloud SQL client role",
          projectPolicy,
          (policy) => {
            const bindings = (policy.bindings ?? []).filter(
              (binding) =>
                binding.role == role &&
                (binding.members ?? []).includes(builder),
            );
            if (!bindings.length) return ["MISSING", `lacks ${role}`];
            if (bindings.some((binding) => !heldToSqlClient(binding)))
              return [
                "DRIFT",
                `holds ${role} without the ${condition.title} condition`,
              ];
          },
        );
      }
    }

    if (run.vpcNetwork)
      await tell(
        "vpcNetwork",
        `subnet ${run.vpcNetwork.subnet}`,
        [
          "compute",
          "networks",
          "subnets",
          "describe",
          run.vpcNetwork.subnet,
          `--region=${region}`,
        ],
        (found) =>
          `${found.network}`.split("/").pop() == run.vpcNetwork.network
            ? []
            : ["DRIFT", `not of the network ${run.vpcNetwork.network}`],
      );

    // The keys the procedure declares, and the secret a command gateway reads.
    const keys = [
      ...(procedure.keys ?? []),
      ...gatewayKeys({
        procedure: kind,
        env,
        runtimeServiceAccounts: procedure.runtimeServiceAccounts,
        buildServiceAccount: build,
        secretBucketKeyRing: secretsRing.name,
        secretBucketKeyLocation: secretsRing.location,
      }),
    ];
    for (const { ring, name, location = "global", use } of keys) {
      const expected = expectedKey(use);
      const id = `${location}/${ring}/${name}/${expected.purpose}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const stored = ring == secretsRing.name;
      await tell(
        stored ? "secretKeys" : "applicationKeys",
        stored ? `stored secret ${name}` : `key ${ring}/${name}`,
        [
          "kms",
          "keys",
          "describe",
          name,
          `--keyring=${ring}`,
          `--location=${location}`,
        ],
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
    }

    // What only a gateway needs: a name the world can reach it by.
    if (gateways.includes(kind)) {
      const domain = `${environmentPrefix(env, config)}${config.network}`;
      const zone = gcp.dnsZone;
      if (!zone) absent("dnsZone", "DNS zone", "vendors.cloud.gcp.dnsZone");
      else {
        await tell(
          "dnsZone",
          `DNS zone ${zone}`,
          ["dns", "managed-zones", "describe", zone],
          (found) => {
            const wrong = [
              found.dnsName != `${domain}.` && `not the zone of ${domain}`,
              found.visibility != "public" && "not public",
              found.dnssecConfig?.state != "on" && "DNSSEC is not on",
            ].filter(Boolean);
            if (wrong.length) return ["DRIFT", wrong.join(", ")];
          },
        );
        await granted(
          "buildZoneAdmin",
          "build identity administers the zone",
          ["dns", "managed-zones", "get-iam-policy", zone],
          builder,
          grants.build.zone,
        );
      }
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
  }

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
  }

  // A network that is not the core leans on one that is.
  const core = config.core?.network;
  if (core && core != config.network) {
    const coreRegistry = config.core.registries?.[env];
    const coreRepository = repositoryOf(coreRegistry);
    if (!coreRegistry)
      absent("coreRegistryRead", "core registry", `core.registries.${env}`);
    else if (!coreRepository)
      say(
        "coreRegistryRead",
        "core registry",
        "DRIFT",
        "config.yaml's core registry is not an Artifact Registry repository",
      );
    else
      await granted(
        "coreRegistryRead",
        "build identity reads the core registry",
        [
          "artifacts",
          "repositories",
          "get-iam-policy",
          coreRepository.repository,
          `--location=${coreRepository.location}`,
        ],
        builder,
        grants.build.coreRepository,
        coreRepository.project,
      );
    const key = config.dependencies?.[core]?.keys?.[env];
    if (!key?.root || !key?.secretName)
      absent("nodeKey", "core node key", `dependencies.${core}.keys.${env}`);
    else
      say(
        "nodeKey",
        "core node key",
        "EXTERNAL",
        `named. That the core registered it, and that ${key.secretName} is stored, is not read`,
      );
  }

  return rows;
};
