import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import {
  agentsOf,
  apis,
  capabilities,
  identities,
  operations,
  prerequisites,
  pushIdentity,
  secretsRing,
  serviceAccount,
  serviceAgents,
  stepCommands,
} from "@blossm/gcp-project-contract";

import writeBuild from "../src/write_build/index.js";

// Every kind of procedure, rendered under every profile a project can have,
// with the whole build read back as Cloud Build would be given it.
const project = "target";
const region = "us-east1";
const build = serviceAccount(identities.build, project);
const runtime = serviceAccount("runtime", project);
const base = {
  region,
  project,
  domain: "bird",
  service: "animals",
  name: "fly",
  context: "dashboard",
  network: "example.com",
  coreNetwork: "core.network",
  envUriSpecifier: "staging.",
  env: "staging",
  host: `${region}.staging.example.com`,
  dnsZone: "zone",
  computeUrlId: "1",
  memory: "512Mi",
  timeout: "120s",
  containerRegistery: `${region}-docker.pkg.dev/${project}/blossm`,
  mainContainerName: "main",
  operationHash: "123",
  operationName: "operation",
  blockSchedule: "0 5 * * *",
  rolesBucket: `${project}-roles`,
  secretBucket: `${project}-secrets`,
  secretBucketKeyLocation: secretsRing.location,
  secretBucketKeyRing: secretsRing.name,
  localNetwork: "local.network",
  localCoreNetwork: "local.core.network",
  buildServiceAccount: build,
  strict: true,
  actions: ["start"],
  events: [{ domain: "bird", service: "animals", actions: ["start"] }],
  keys: [
    { ring: "jwt", name: "access", use: "sign" },
    { ring: "jwt", name: "access", use: "verify" },
    { ring: "email", name: "address", use: "encrypt" },
    { ring: secretsRing.name, name: "provider", use: "decrypt" },
  ],
  callees: [
    { procedure: "event-store", domain: "bird", service: "animals" },
    { procedure: "command", name: "land", domain: "bird", service: "animals" },
  ],
  readsRoles: true,
  envVars: {},
  devEnvVars: {},
  dependencyKeyEnvironmentVariables: {},
  eventStore: "postgres",
  viewStore: "postgres",
  postgres: {
    database: "blossm",
    user: "blossm_runtime",
    max: 2,
    cloudSqlInstance: `${project}:${region}:blossm-pg`,
    passwordSecret: "blossm-postgres-password:1",
  },
};
const cloudRun = { serviceAccount: runtime, maxInstances: 1, cpu: 1 };
const profiles = {
  "no VPC": { cloudRun },
  // Given to the kinds that use the cache, as `cloudRun` gives it.
  "the cache": { cloudRun: { ...cloudRun, redis: true } },
  // The switches there, and the cache off: no kind is attached.
  "the cache off": { cloudRun: { ...cloudRun, redisDetached: true } },
  // Every kind leaves by the one address, with the cache off or on.
  "fixed outbound": {
    cloudRun: { ...cloudRun, egress: true, redisDetached: true },
  },
  "fixed outbound and the cache": {
    cloudRun: { ...cloudRun, egress: true, redis: true },
  },
  "a direct VPC": {
    cloudRun: {
      ...cloudRun,
      vpcNetwork: { network: "network", subnet: "subnet" },
    },
  },
  // A procedure's own network is its own whatever it is named.
  "a direct VPC named as the services'": {
    cloudRun: {
      ...cloudRun,
      vpcNetwork: { network: "blossm-services", subnet: "subnet" },
      redisDetached: true,
    },
  },
  "a load balancer": {
    cloudRun: {
      ...cloudRun,
      loadBalancer: {
        urlMap: "gateways",
        certificateMap: "gateways",
        securityPolicy: "gateways",
        address: "203.0.113.7",
      },
    },
  },
  MongoDB: {
    cloudRun,
    eventStore: "mongodb",
    viewStore: "mongodb",
    postgres: undefined,
    mongodbUser: "user",
    mongodbHost: "host",
    mongodbProtocol: "mongodb+srv",
  },
  "nothing declared": {
    cloudRun,
    events: undefined,
    keys: [],
    callees: [],
    readsRoles: false,
  },
};
const procedures = [
  "event-store",
  "view-store",
  "command",
  "projection",
  "fact",
  "job",
  "view-composite",
  "command-gateway",
  "fact-gateway",
  "view-gateway",
];

// The kinds that use the cache, written out apart from the contract.
const cached = [
  ...["command", "fact", "projection"],
  ...["command-gateway", "fact-gateway", "view-gateway"],
];

describe("What a generated build asks of a project", function () {
  // Every kind of procedure is rendered under every profile, several times
  // over, which outruns Mocha's 2s default on a loaded machine.
  this.timeout(30000);

  const owners = ["bootstrap", "deploy", "external"];
  const knownApis = Object.values(apis).flat();

  let workingDir;
  before(() => {
    workingDir = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-contract-"));
    // A domain's role file, which a gateway's build uploads.
    fs.writeFileSync(path.join(workingDir, "roles.yaml"), "roles: {}\n");
  });
  after(() => fs.rmSync(workingDir, { recursive: true, force: true }));

  const render = (options) => {
    writeBuild({ ...base, ...options, workingDir });
    return yaml.parse(
      fs.readFileSync(path.join(workingDir, "build.yaml"), "utf8"),
    ).steps;
  };
  // A profile for one kind: only a kind that uses the cache is attached.
  const of = (options, procedure) => ({
    ...options,
    procedure,
    cloudRun: {
      ...options.cloudRun,
      redis: !!options.cloudRun.redis && cached.includes(procedure),
      // And a kind that is not attached is detached, with the switches.
      redisDetached: options.cloudRun.redis
        ? !cached.includes(procedure)
        : !!options.cloudRun.redisDetached,
    },
  });
  const everyBuild = () =>
    procedures.flatMap((procedure) =>
      Object.entries(profiles).map(([profile, options]) => ({
        procedure,
        profile,
        steps: render(of(options, procedure)),
      })),
    );

  // What each step needs, read off the rendered build.
  const needsOf = (steps) => [
    ...new Set(
      steps.flatMap((step) =>
        prerequisites(step).flatMap(({ needs }) => needs),
      ),
    ),
  ];

  it("has an owner for everything every step of every build needs", () => {
    const used = {};
    for (const { procedure, profile, steps } of everyBuild())
      for (const step of steps) {
        for (const { command, apis: called, needs } of prerequisites(step)) {
          used[command] ??= new Set();
          for (const need of needs)
            assert(
              owners.includes(capabilities[need]),
              `${procedure} with ${profile}: \`${command}\` needs ${need}, which no one owns`,
            );
          for (const name of called)
            assert(
              knownApis.includes(name),
              `${procedure} with ${profile}: \`${command}\` calls ${name}, which setup does not enable`,
            );
        }
        // Each flag by its name, and as it is given: what is declared of
        // one value is declared of that.
        for (const { words, flags, given } of stepCommands(step)) {
          const command = Object.keys(used).find(
            (key) => words == key || words.startsWith(`${key} `),
          );
          [...flags, ...given].forEach((flag) => used[command].add(flag));
        }
      }
    // Nothing is declared for a command or a flag that no build gives.
    assert.deepEqual(
      Object.entries(operations).flatMap(([command, { flags, asks }]) =>
        used[command]
          ? [...flags, ...Object.keys(asks)]
              .filter((flag) => !used[command].has(flag))
              .map((flag) => `${command} ${flag}`)
          : [command],
      ),
      [],
    );
  });

  // Written out here by hand, apart from the contract: what a build of each
  // kind relies on. A step that comes to rely on something more, or stops
  // relying on something, changes what is read off the build, and this
  // fails until the change is stated here too.
  const every = [
    "applicationKeys",
    "blockKeys",
    "buildActsAsRuntime",
    "buildProjectRoles",
    "buildRegistryWrite",
    "coreRegistryRead",
    "quota",
    "registry",
    "runAgent",
    "runtimeIdentity",
    "schedulerAgent",
    "schedulerJobs",
    "secretKeys",
    "service",
  ];
  const postgres = [
    "buildGrantsSqlClient",
    "buildSecretAdmin",
    "passwordSecrets",
    "sqlDatabases",
    "sqlInstance",
    "sqlRoles",
  ];
  const buckets = ["buildBucketAdmin", "rolesBucket", "secretsBucket"];
  const queue = ["queues", "tasksAgent"];
  const pushed = [
    "buildActsAsPush",
    "pubsubAgent",
    "pushIdentity",
    "subscriptions",
    "topics",
  ];
  const named = [
    "buildZoneAdmin",
    "dnsDelegation",
    "dnsRecords",
    "dnsZone",
    "organizationPolicy",
  ];
  const mapped = ["domainMapping", "domainVerification"];
  const balanced = [
    "buildLoadBalancerRoles",
    "loadBalancer",
    "loadBalancerEntries",
  ];
  const declares = ["applicationKeys", "blockKeys", "secretKeys"];
  const expected = {
    "event-store": [...every, ...postgres, ...queue, "topics"],
    "view-store": [...every, ...postgres, ...buckets, ...queue],
    command: [...every, ...buckets, ...queue, ...pushed],
    projection: [...every, ...buckets, ...queue, ...pushed],
    fact: [...every, ...buckets],
    job: [...every, ...buckets, ...queue],
    "view-composite": [...every, ...buckets],
    "command-gateway": [...every, ...buckets, ...named, ...mapped, "roleFiles"],
    "fact-gateway": [...every, ...buckets, ...named, ...mapped, "roleFiles"],
    "view-gateway": [...every, ...buckets, ...named, ...mapped],
  };
  const gateways = ["command-gateway", "fact-gateway", "view-gateway"];
  const without = (list, ...gone) =>
    list.filter((need) => !gone.includes(need));
  // How each profile changes what a kind relies on.
  const under = {
    "no VPC": (needs) => needs,
    // Taking a role back asks nothing of a project.
    "the cache off": (needs) => needs,
    "the cache": (needs, kind) =>
      cached.includes(kind)
        ? [...needs, "redisCache", "redisSecrets", "serviceNetwork"]
        : needs,
    "fixed outbound": (needs) => [...needs, "serviceNetwork", "fixedEgress"],
    "fixed outbound and the cache": (needs, kind) => [
      ...needs,
      "serviceNetwork",
      "fixedEgress",
      ...(cached.includes(kind) ? ["redisCache", "redisSecrets"] : []),
    ],
    "a direct VPC": (needs) => [...needs, "vpcNetwork"],
    "a direct VPC named as the services'": (needs) => [...needs, "vpcNetwork"],
    "a load balancer": (needs, kind) =>
      gateways.includes(kind)
        ? [...without(needs, ...mapped), ...balanced]
        : needs,
    MongoDB: (needs) => without(needs, ...postgres),
    // An event store makes its own block keys whatever it declares, and a
    // command gateway always reads its roles and uploads them.
    "nothing declared": (needs, kind) =>
      kind == "event-store"
        ? needs
        : without(
            needs,
            ...declares,
            "secretsBucket",
            ...pushed,
            ...(["command-gateway", "fact-gateway"].includes(kind)
              ? []
              : ["buildBucketAdmin", "rolesBucket"]),
          ),
  };

  for (const profile of Object.keys(profiles))
    it(`relies on exactly what is expected of each kind of procedure, with ${profile}`, () => {
      for (const procedure of procedures)
        assert.deepEqual(
          needsOf(render(of(profiles[profile], procedure))).sort(),
          [...new Set(under[profile](expected[procedure], procedure))].sort(),
          procedure,
        );
    });

  // What a runtime identity holds on the cache's two secrets is given
  // before the deploy that binds them, so that no revision starts unable
  // to read them. No build takes it back: an older revision may still be
  // serving as that identity, and what is left is the project check's to
  // report and a person's to remove.
  it("gives a runtime identity the cache's secrets before the deploy, and never takes them back", () => {
    const secrets = ["blossm-redis-connection", "blossm-redis-auth"];
    const at = (steps, verb) =>
      steps.flatMap((step, index) =>
        stepCommands(step).some(({ words }) =>
          secrets.some((secret) => words == `gcloud secrets ${verb} ${secret}`),
        )
          ? [index]
          : [],
      );
    for (const procedure of procedures) {
      const attached = cached.includes(procedure);
      const on = render(of(profiles["the cache"], procedure));
      const gives = at(on, "add-iam-policy-binding");
      assert.equal(gives.length, attached ? 2 : 0, procedure);
      const deployed = on.findIndex(
        ({ args }) => args?.[0] == "run" && args?.[1] == "deploy",
      );
      assert(
        gives.every((index) => index < deployed),
        procedure,
      );
      for (const index of gives)
        assert.deepEqual(
          on[index].args.slice(3),
          [
            "--condition=None",
            `--member=serviceAccount:${runtime}`,
            "--role=roles/secretmanager.secretAccessor",
            `--project=${project}`,
            "--quiet",
          ],
          procedure,
        );
      // Off, with no switches, and in a build that only tests: no step
      // gives, reads or takes back anything on a secret of the cache's.
      const builds = [
        on,
        render(of(profiles["the cache off"], procedure)),
        render(of(profiles["no VPC"], procedure)),
        render({ ...of(profiles["the cache"], procedure), strict: false }),
      ];
      for (const steps of builds.slice(1))
        assert.deepEqual(at(steps, "add-iam-policy-binding"), [], procedure);
      assert(
        !/remove-iam-policy-binding|secrets["', ]+get-iam-policy/.test(
          JSON.stringify(builds),
        ),
        procedure,
      );
    }
  });

  it("fails for a step that comes to rely on something new under a command already declared", () => {
    const deploy = render({ ...profiles["no VPC"], procedure: "fact" }).find(
      ({ args }) => args[0] == "run" && args[1] == "deploy",
    );
    assert.doesNotThrow(() => prerequisites(deploy));
    // A new flag: a bucket mounted into the service.
    assert.throws(
      () =>
        prerequisites({
          ...deploy,
          args: [
            ...deploy.args,
            "--add-volume=name=data,type=cloud-storage,bucket=b",
          ],
        }),
      /No one has said what `gcloud run deploy --add-volume` asks of a project/,
    );
    // A new resource under the same family of commands.
    assert.throws(
      () =>
        prerequisites({ ...deploy, args: ["run", "jobs", "deploy", "job"] }),
      /No one has said what `gcloud run jobs deploy job`/,
    );
    // A flag already known to ask for something is counted as asking it.
    const sql = (args) =>
      prerequisites({ ...deploy, args })[0].needs.includes("sqlInstance");
    assert(!sql(deploy.args));
    assert(sql([...deploy.args, "--add-cloudsql-instances=p:r:i"]));
  });

  it("names for each kind the service agents its build relies on", () => {
    const agents = {
      runAgent: "run",
      tasksAgent: "tasks",
      schedulerAgent: "scheduler",
      pubsubAgent: "pubsub",
    };
    for (const { procedure, profile, steps } of everyBuild())
      assert.deepEqual(
        needsOf(steps)
          .filter((need) => need in agents)
          .map((need) => agents[need])
          .sort(),
        agentsOf({
          procedure,
          events: { ...base, ...profiles[profile] }.events,
        }).sort(),
        `${procedure} with ${profile}`,
      );
  });

  // What setup makes is what a build asks for, to the letter.
  it("renders the identities and names the contract states", () => {
    const args = render({
      ...profiles["no VPC"],
      procedure: "command",
    }).flatMap((step) => step.args);
    const push = pushIdentity(project);
    assert(args.includes(`--push-auth-service-account=${push}`));
    assert(args.includes(`--member=serviceAccount:${push}`));
    assert(
      args.includes(
        `--member=serviceAccount:${serviceAgents.pubsub.member("${PROJECT_NUMBER}")}`,
      ),
    );
    assert(args.includes(`--keyring=${secretsRing.name}`));
    assert.equal(
      build,
      "blossm-build@target.iam.gserviceaccount.com",
      "the build identity's name",
    );
  });
});
