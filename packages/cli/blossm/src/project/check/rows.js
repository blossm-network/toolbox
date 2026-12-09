import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import {
  agentsOf,
  apis,
  capabilities,
  grants,
  names,
  pushIdentity,
  secretsRing,
  serviceAgents,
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

// Whether a policy gives a member a role outright. A binding with a
// condition is not that.
const holds = (policy, member, role) =>
  (policy?.bindings ?? []).some(
    (binding) =>
      binding.role == role &&
      !binding.condition &&
      (binding.members ?? []).includes(member),
  );
const lacking = (policy, member, roles) =>
  roles.filter((role) => !holds(policy, member, role));

// An Artifact Registry path as its parts.
const repositoryOf = (value) => {
  const [, location, project, repository] =
    /^([a-z0-9-]+)-docker\.pkg\.dev\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(
      value ?? "",
    ) ?? [];
  return location && { location, project, repository };
};

// A bucket as `describe` gives it, in either of the two shapes gcloud has.
const bucketSettings = (bucket) => ({
  location: `${bucket.location ?? ""}`.toLowerCase(),
  uniform:
    bucket.uniform_bucket_level_access ??
    bucket.iamConfiguration?.uniformBucketLevelAccess?.enabled,
  prevention:
    bucket.public_access_prevention ??
    bucket.iamConfiguration?.publicAccessPrevention,
});

// The limit Cloud Run counts a region's CPU against, in thousandths.
const cpuQuota = "run.googleapis.com/cpu_allocation";

export default async ({
  config,
  procedures,
  absent: uncalled,
  registry: registryPath,
  build,
  project,
  region,
  env,
  account,
  read,
  shown,
}) => {
  const gcp = config.vendors.cloud.gcp;
  const rows = [];
  // Two procedures that rely on one thing share its row.
  const say = (capability, what, status, detail = "", roles) =>
    rows.some((row) => row.capability == capability && row.what == what) ||
    rows.push({
      status,
      capability,
      owner: capabilities[capability],
      what,
      detail,
      // What would let a refused read be made.
      ...(roles && { roles }),
    });
  const absent = (capability, what, path) =>
    say(capability, what, "MISSING", `config.yaml names none: ${path}`);
  // A row decided by one read. `decide` gets what was read and answers a
  // status and a detail, or nothing for READY.
  const tell = async (capability, what, args, decide, of = project) => {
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
      );
    if (answer.missing) return say(capability, what, "MISSING", "not there");
    const [status = "READY", detail] = decide?.(answer.value) ?? [];
    say(capability, what, status, detail);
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

  // The project itself.
  const described = await read(["projects", "describe", project]);
  const number = described.value?.projectNumber;
  await tell(
    "project",
    `project ${project}`,
    ["projects", "describe", project],
    (found) => {
      if (found.lifecycleState != "ACTIVE")
        return ["DRIFT", "it is not ACTIVE"];
      if (`${gcp.computeUrlIds?.[env]}` != `${found.projectNumber}`)
        return [
          "DRIFT",
          `its number is not config.yaml's computeUrlIds.${env}`,
        ];
    },
  );
  await tell(
    "project",
    "billing",
    ["billing", "projects", "describe", project],
    (found) => (found.billingEnabled ? [] : ["MISSING", "billing is off"]),
  );
  // Which account pays is the owner's to say. It is never read or shown.
  say(
    "billingAccount",
    "billing account",
    "EXTERNAL",
    "confirm the account linked is the one meant to pay",
  );

  // What config.yaml sets for every service alike.
  const { vpcConnector: connector, loadBalancer } = procedures[0].run;
  const stated =
    gcp.vpcConnectors != null && Object.hasOwn(gcp.vpcConnectors, env);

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
  await tell("apis", "APIs", ["services", "list", "--enabled"], (services) => {
    const enabled = services.map((service) => service.config?.name);
    const off = [...new Set(needed)].filter((api) => !enabled.includes(api));
    if (off.length) return ["MISSING", `not enabled: ${off.join(", ")}`];
  });

  const projectPolicy = ["projects", "get-iam-policy", project];
  // Google makes each of its service agents when the service is first
  // used, so one that is not there yet is not a fault before a first
  // deployment. One that is there without its role is.
  const agents = [
    ...new Set(procedures.flatMap(({ procedure }) => agentsOf(procedure))),
  ];
  for (const name of agents) {
    const { member, role } = serviceAgents[name];
    const what = `Google's service agent for ${name}`;
    if (!number)
      say(
        `${name}Agent`,
        what,
        "UNKNOWN",
        "the project's number could not be read",
      );
    else
      await tell(`${name}Agent`, what, projectPolicy, (policy) => {
        const agent = `serviceAccount:${member(number)}`;
        if (holds(policy, agent, role)) return;
        return (policy.bindings ?? []).some((binding) =>
          (binding.members ?? []).includes(agent),
        )
          ? ["MISSING", `without its default role ${role}`]
          : [
              "EXTERNAL",
              "not made yet: Google makes it when the service is first used. After a first deployment it must be there",
            ];
      });
  }

  // The registry images are pushed to.
  const repository = repositoryOf(registryPath);
  if (!registryPath)
    absent("registry", "registry", `vendors.cloud.gcp.registries.${env}`);
  else if (!repository || repository.project != project)
    say(
      "registry",
      "registry",
      "DRIFT",
      "config.yaml's registry is not an Artifact Registry repository of this project",
    );
  else
    await tell(
      "registry",
      `registry ${repository.repository}`,
      [
        "artifacts",
        "repositories",
        "describe",
        repository.repository,
        `--location=${repository.location}`,
      ],
      (found) => (found.format == "DOCKER" ? [] : ["DRIFT", "not Docker"]),
    );

  // The build identity and everything it holds.
  const builder = `serviceAccount:${build}`;
  if (!build)
    absent(
      "buildIdentity",
      "build identity",
      `vendors.cloud.gcp.buildServiceAccounts.${env}`,
    );
  else if (!build.endsWith(`@${project}.iam.gserviceaccount.com`))
    say("buildIdentity", "build identity", "DRIFT", "of another project");
  else {
    await tell(
      "buildIdentity",
      "build identity",
      ["iam", "service-accounts", "describe", build],
      (found) => (found.disabled ? ["DRIFT", "disabled"] : []),
    );
    await tell(
      "buildProjectRoles",
      "build identity's project roles",
      projectPolicy,
      (policy) => {
        const broad = grants.operator.never.filter((role) =>
          holds(policy, builder, role),
        );
        if (broad.length) return ["DRIFT", `holds ${broad.join(", ")}`];
        const missing = lacking(policy, builder, grants.build.project);
        if (missing.length) return ["MISSING", `lacks ${missing.join(", ")}`];
      },
    );
    if (repository?.project == project)
      await granted(
        "buildRegistryWrite",
        "build identity writes to the registry",
        [
          "artifacts",
          "repositories",
          "get-iam-policy",
          repository.repository,
          `--location=${repository.location}`,
        ],
        builder,
        grants.build.repository,
      );
  }

  // The three buckets.
  const private_ = (location) => (bucket) => {
    const settings = bucketSettings(bucket);
    const wrong = [
      settings.location != location && `not in ${location}`,
      settings.uniform !== true && "access is not uniform",
      settings.prevention != "enforced" && "public access is not prevented",
    ].filter(Boolean);
    if (wrong.length) return ["DRIFT", wrong.join(", ")];
  };
  const bucket = async ({ capability, what, name, path, role, grant }) => {
    if (!name) return absent(capability, what, path);
    const url = `gs://${name}`;
    await tell(
      capability,
      `${what} ${name}`,
      ["storage", "buckets", "describe", url],
      private_(region),
    );
    if (build)
      await granted(
        grant,
        `build identity on the ${what}`,
        ["storage", "buckets", "get-iam-policy", url],
        builder,
        role,
      );
  };
  await bucket({
    capability: "sourceBucket",
    what: "source bucket",
    name: names.sourceBucket(project),
    role: grants.build.sourceBucket,
    grant: "buildSourceRead",
  });
  await bucket({
    capability: "secretsBucket",
    what: "secrets bucket",
    name: gcp.secretsBuckets?.[env],
    path: `vendors.cloud.gcp.secretsBuckets.${env}`,
    role: grants.build.secretsBucket,
    grant: "buildBucketAdmin",
  });
  await bucket({
    capability: "rolesBucket",
    what: "roles bucket",
    name: gcp.rolesBuckets?.[env],
    path: `vendors.cloud.gcp.rolesBuckets.${env}`,
    role: grants.build.rolesBucket,
    grant: "buildBucketAdmin",
  });
  await tell("secretsRing", `key ring ${secretsRing.name}`, [
    "kms",
    "keyrings",
    "describe",
    secretsRing.name,
    `--location=${secretsRing.location}`,
  ]);

  // Pub/Sub's push identity.
  const push = pushIdentity(project);
  await tell(
    "pushIdentity",
    "push identity",
    ["iam", "service-accounts", "describe", push],
    (found) => (found.disabled ? ["DRIFT", "disabled"] : []),
  );
  if (build)
    await granted(
      "buildActsAsPush",
      "build identity acts as the push identity",
      ["iam", "service-accounts", "get-iam-policy", push],
      builder,
      grants.build.pushIdentity,
    );

  if (uncalled.length)
    say(
      "service",
      "procedures it calls",
      "UNKNOWN",
      `not in this workspace, so not checked for: ${uncalled
        .map(({ procedure, name, domain, service, context }) =>
          [procedure, name, domain, service, context].filter(Boolean).join(" "),
        )
        .join(", ")}`,
    );

  // A network every service reaches through.
  if (!stated)
    absent(
      "vpcConnector",
      "VPC connector",
      `vendors.cloud.gcp.vpcConnectors.${env}, which is null for none`,
    );
  else if (connector == null)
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
    if (!procedure.runtimeServiceAccounts?.[env])
      say(
        "runtimeIdentity",
        `runtime identity of ${at}`,
        "MISSING",
        `its blossm.yaml names none: runtimeServiceAccounts.${env}`,
      );
    else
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
      if (build) {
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
            if (
              bindings.some(
                (binding) =>
                  binding.condition?.expression != condition.expression,
              )
            )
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
      ...(build && procedure.runtimeServiceAccounts?.[env]
        ? gatewayKeys({
            procedure: kind,
            env,
            runtimeServiceAccounts: procedure.runtimeServiceAccounts,
            buildServiceAccount: build,
            secretBucketKeyRing: secretsRing.name,
            secretBucketKeyLocation: secretsRing.location,
          })
        : []),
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
        if (build)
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
        if (build)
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
  const operator = `user:${account}`;
  if (!account)
    say(
      "operatorRoles",
      "operator's roles",
      "UNKNOWN",
      "name the account that deploys with --account to check them",
    );
  else {
    await tell(
      "operatorRoles",
      "operator's project roles",
      projectPolicy,
      (policy) => {
        const broad = grants.operator.never.filter((role) =>
          holds(policy, operator, role),
        );
        if (broad.length) return ["DRIFT", `holds ${broad.join(", ")}`];
        const missing = lacking(policy, operator, grants.operator.project);
        if (missing.length) return ["MISSING", `lacks ${missing.join(", ")}`];
      },
    );
    if (build?.endsWith(`@${project}.iam.gserviceaccount.com`)) {
      // Held on the build identity, or on the whole project.
      const [role] = grants.operator.buildIdentity;
      const onProject = await read(projectPolicy);
      await tell(
        "operatorRoles",
        "operator acts as the build identity",
        ["iam", "service-accounts", "get-iam-policy", build],
        (policy) => {
          if (holds(policy, operator, role)) return;
          if (!onProject.value)
            return ["UNKNOWN", "the project's policy could not be read"];
          if (!holds(onProject.value, operator, role))
            return ["MISSING", `lacks ${role}`];
        },
      );
    }
    await granted(
      "operatorRoles",
      "operator uploads a build's source",
      [
        "storage",
        "buckets",
        "get-iam-policy",
        `gs://${names.sourceBucket(project)}`,
      ],
      operator,
      grants.operator.sourceBucket,
    );
    // What `blossm secret create` does as the operator.
    if (gcp.secretsBuckets?.[env])
      await granted(
        "operatorRoles",
        "operator stores a secret",
        [
          "storage",
          "buckets",
          "get-iam-policy",
          `gs://${gcp.secretsBuckets[env]}`,
        ],
        operator,
        grants.operator.secretsBucket,
      );
    await granted(
      "operatorRoles",
      "operator makes and uses a secret's key",
      [
        "kms",
        "keyrings",
        "get-iam-policy",
        secretsRing.name,
        `--location=${secretsRing.location}`,
      ],
      operator,
      grants.operator.secretsRing,
    );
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
    else if (build)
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
