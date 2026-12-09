import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import {
  apis,
  capabilities,
  identities,
  operations,
  prerequisites,
  pushIdentity,
  secretsRing,
  serviceAccount,
  serviceAgents,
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
  "no VPC": { cloudRun: { ...cloudRun, vpcConnector: null } },
  "a connector": { cloudRun: { ...cloudRun, vpcConnector: "connector" } },
  "a direct VPC": {
    cloudRun: {
      ...cloudRun,
      vpcConnector: null,
      vpcNetwork: { network: "network", subnet: "subnet" },
    },
  },
  "a load balancer": {
    cloudRun: {
      ...cloudRun,
      vpcConnector: null,
      loadBalancer: {
        urlMap: "gateways",
        certificateMap: "gateways",
        securityPolicy: "gateways",
        address: "203.0.113.7",
      },
    },
  },
  MongoDB: {
    cloudRun: { ...cloudRun, vpcConnector: null },
    eventStore: "mongodb",
    viewStore: "mongodb",
    postgres: undefined,
    mongodbUser: "user",
    mongodbHost: "host",
    mongodbProtocol: "mongodb+srv",
  },
  "nothing declared": {
    cloudRun: { ...cloudRun, vpcConnector: null },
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

describe("What a generated build asks of a project", () => {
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
  const everyBuild = () =>
    procedures.flatMap((procedure) =>
      Object.entries(profiles).map(([profile, options]) => ({
        procedure,
        profile,
        steps: render({ ...options, procedure }),
      })),
    );

  it("has an owner for everything every step of every build needs", () => {
    const used = new Set();
    for (const { procedure, profile, steps } of everyBuild())
      for (const step of steps)
        for (const { command, apis: called, needs } of prerequisites(step)) {
          used.add(command);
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
    // Nothing is declared for a command no build runs.
    assert.deepEqual(
      Object.keys(operations).filter((command) => !used.has(command)),
      [],
    );
  });

  it("refuses a step that does something no one has declared", () => {
    for (const step of [
      {
        name: "gcr.io/cloud-builders/gcloud",
        args: ["sql", "instances", "create", "blossm-pg", "--project=target"],
      },
      {
        name: "gcr.io/cloud-builders/gcloud",
        entrypoint: "bash",
        args: ["-c", 'gcloud "$${@:1:3}"', "--", "redis", "instances", "list"],
      },
      {
        name: "gcr.io/cloud-builders/gcloud",
        entrypoint: "bash",
        args: ["-c", "gcloud functions deploy thing"],
      },
      { name: "gcr.io/cloud-builders/gsutil", args: ["ls"] },
    ])
      assert.throws(() => prerequisites(step), /No one has said what/);
  });

  it("names only capabilities that are declared", () => {
    for (const [command, { needs }] of Object.entries(operations))
      for (const need of needs)
        assert(need in capabilities, `${command}: ${need}`);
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
