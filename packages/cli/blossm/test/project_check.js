import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "yaml";

import {
  apis,
  capabilities,
  grants,
  serviceAgents,
} from "@blossm/gcp-project-contract";

import reader, { reads } from "../src/project/gcloud.js";
import { check, exitCode, report } from "../src/project/check/index.js";
import { expectedKey } from "../src/project/check/rows.js";

// The check against a configuration of the shape of Dia's, an application
// built on Blossm, under made-up names, with gcloud stood in for by `run`: it is handed each command's
// arguments and answers from a table of what a project holds. No test runs
// gcloud.
const dia = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/project_check/dia",
);
const session = "services/core/domains/session";
const P = "example-network-development";
const N = "123456789012";
const R = "us-east1";
const BUILD = `blossm-build@${P}.iam.gserviceaccount.com`;
const PUSH = `cloud-run-pubsub-invoker@${P}.iam.gserviceaccount.com`;
const OPERATOR = "operator@example.com";
const builder = `serviceAccount:${BUILD}`;

const bind = (member, roles) =>
  roles.map((role) => ({ role, members: [member] }));
const policy = (...bindings) => ({ bindings: bindings.flat(2), etag: "etag" });
const bucket = {
  location: R.toUpperCase(),
  uniform_bucket_level_access: true,
  public_access_prevention: "enforced",
};
const account = { email: "some-account", disabled: false };

// A project that holds everything Dia's session event store asks for, as
// the exact reads the check makes of it and what each answers.
const ready = () => ({
  [`projects describe ${P}`]: {
    projectId: P,
    projectNumber: N,
    lifecycleState: "ACTIVE",
  },
  [`billing projects describe ${P}`]: { billingEnabled: true },
  [`services list --enabled --project=${P}`]: apis.baseline.map((name) => ({
    config: { name },
  })),
  [`projects get-iam-policy ${P}`]: policy(
    Object.values(serviceAgents).map(({ member, role }) =>
      bind(`serviceAccount:${member(N)}`, [role]),
    ),
    bind(builder, grants.build.project),
    {
      role: grants.build.projectIam.role,
      members: [builder],
      condition: grants.build.projectIam.condition,
    },
    bind(`user:${OPERATOR}`, [
      ...grants.operator.project,
      // As Dia's record has it: on the project, not on the build identity.
      "roles/iam.serviceAccountUser",
    ]),
  ),
  [`artifacts repositories describe blossm --location=${R} --project=${P}`]: {
    format: "DOCKER",
  },
  [`iam service-accounts describe ${BUILD} --project=${P}`]: account,
  [`artifacts repositories get-iam-policy blossm --location=${R} --project=${P}`]:
    policy(bind(builder, grants.build.repository)),
  [`storage buckets describe gs://${P}_cloudbuild --project=${P}`]: bucket,
  [`storage buckets get-iam-policy gs://${P}_cloudbuild --project=${P}`]:
    policy(
      bind(builder, grants.build.sourceBucket),
      bind(`user:${OPERATOR}`, grants.operator.sourceBucket),
    ),
  [`storage buckets describe gs://${P}-secrets --project=${P}`]: bucket,
  [`storage buckets get-iam-policy gs://${P}-secrets --project=${P}`]: policy(
    bind(builder, grants.build.secretsBucket),
  ),
  [`storage buckets describe gs://${P}-roles --project=${P}`]: bucket,
  [`storage buckets get-iam-policy gs://${P}-roles --project=${P}`]: policy(
    bind(builder, grants.build.rolesBucket),
  ),
  [`kms keyrings describe secrets-bucket --location=global --project=${P}`]: {
    name: "ring",
  },
  [`iam service-accounts describe ${PUSH} --project=${P}`]: account,
  [`iam service-accounts get-iam-policy ${PUSH} --project=${P}`]: policy(
    bind(builder, grants.build.pushIdentity),
  ),
  [`sql instances describe blossm-pg --project=${P}`]: {
    connectionName: `${P}:${R}:blossm-pg`,
    region: R,
    databaseVersion: "POSTGRES_17",
    state: "RUNNABLE",
    settings: {
      connectorEnforcement: "REQUIRED",
      ipConfiguration: { sslMode: "ENCRYPTED_ONLY" },
    },
  },
  [`sql databases describe blossm --instance=blossm-pg --project=${P}`]: {
    name: "blossm",
  },
  [`sql users list --instance=blossm-pg --project=${P}`]: [
    { name: "postgres" },
    { name: "blossm_runtime" },
    { name: "blossm_views_runtime" },
  ],
  [`secrets describe blossm-postgres-password --project=${P}`]: {
    replication: { userManaged: { replicas: [{ location: R }] } },
  },
  [`secrets versions describe 1 --secret=blossm-postgres-password --project=${P}`]:
    { state: "ENABLED" },
  [`secrets get-iam-policy blossm-postgres-password --project=${P}`]: policy(
    bind(builder, grants.build.passwordSecret),
  ),
  [`iam service-accounts get-iam-policy ${BUILD} --project=${P}`]: policy(),
});

// What a gateway asks for besides.
const gateway = () => ({
  ...ready(),
  [`kms keys describe caller-hmac-key --keyring=secrets-bucket --location=global --project=${P}`]:
    { purpose: "ENCRYPT_DECRYPT" },
  [`dns managed-zones describe example-development --project=${P}`]: {
    dnsName: "development.example.network.",
    visibility: "public",
    dnssecConfig: { state: "on" },
  },
  [`dns managed-zones get-iam-policy example-development --project=${P}`]:
    policy(bind(builder, grants.build.zone)),
  "domains list-user-verified": [{ id: "example.network" }],
  [`resource-manager org-policies describe run.managed.requireInvokerIam --effective --project=${P}`]:
    { constraint: "constraints/run.managed.requireInvokerIam" },
});

// What gcloud prints when it fails, with what must never be repeated.
const LEAK = "operator-address@example.com token-ya29.secret";
const failure = (stderr) =>
  Object.assign(new Error("Command failed"), {
    stderr: `ERROR: (gcloud) ${stderr} for ${LEAK}`,
  });
const denied = failure("PERMISSION_DENIED: Permission denied on resource");
const notFound = failure("NOT_FOUND: Requested entity was not found");

const stand = (answers) => {
  const ran = [];
  const run = async (args) => {
    ran.push(args);
    const line = args
      .filter((arg) => !/^--(format|account)=/.test(arg))
      .join(" ");
    const answer = answers[line];
    if (answer === undefined) throw notFound;
    if (answer instanceof Error) throw answer;
    return JSON.stringify(answer);
  };
  return { run, ran };
};

const checked = async (
  target,
  { answers = ready(), cwd = dia, ...options } = {},
) => {
  const { run, ran } = stand(answers);
  const result = await check({
    target,
    env: "development",
    cwd,
    run,
    ...options,
  });
  const by = Object.fromEntries(result.rows.map((row) => [row.what, row]));
  return { ...result, ran, by, text: report(result.rows, result) };
};
const statusOf = (result) =>
  Object.fromEntries(result.rows.map(({ what, status }) => [what, status]));

// Dia's workspace with its config.yaml changed.
const workspaces = [];
const workspace = (change) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-project-check-"));
  workspaces.push(dir);
  fs.cpSync(dia, dir, { recursive: true });
  const file = path.join(dir, "config.yaml");
  const config = yaml.parse(fs.readFileSync(file, "utf8"));
  change(config, dir);
  fs.writeFileSync(file, yaml.stringify(config));
  return dir;
};

describe("blossm project check", () => {
  after(() => {
    for (const dir of workspaces)
      fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("of a project configured as Dia's is, for its session event store", () => {
    it("finds a project that holds everything ready but for a person's part", async () => {
      const result = await checked(`${session}/event_store`, {
        account: OPERATOR,
      });
      assert.deepEqual(statusOf(result), {
        [`project ${P}`]: "READY",
        billing: "READY",
        APIs: "READY",
        "Google's service agents": "READY",
        "registry blossm": "READY",
        "build identity": "READY",
        "build identity's project roles": "READY",
        "build identity writes to the registry": "READY",
        [`source bucket ${P}_cloudbuild`]: "READY",
        "build identity on the source bucket": "READY",
        [`secrets bucket ${P}-secrets`]: "READY",
        "build identity on the secrets bucket": "READY",
        [`roles bucket ${P}-roles`]: "READY",
        "build identity on the roles bucket": "READY",
        "key ring secrets-bucket": "READY",
        "push identity": "READY",
        "build identity acts as the push identity": "READY",
        "runtime identity": "READY",
        "Cloud SQL instance blossm-pg": "READY",
        "database blossm": "READY",
        "database login blossm_runtime": "EXTERNAL",
        "password secret blossm-postgres-password": "READY",
        "password secret blossm-postgres-password, version 1": "READY",
        "build identity grants the password secret": "READY",
        "build identity grants the Cloud SQL client role": "READY",
        "VPC connector": "READY",
        "Cloud Run CPU quota": "EXTERNAL",
        "operator's project roles": "READY",
        "operator acts as the build identity": "READY",
        "operator uploads a build's source": "READY",
      });
      assert.equal(exitCode(result.rows), 3);
      assert.match(result.text, /\nREADY BUT FOR THE EXTERNAL ROWS$/);
      // Every row is owned by someone.
      for (const row of result.rows)
        assert(["bootstrap", "deploy", "external"].includes(row.owner));
    });

    it("issues exactly the reads of that table, each once, and nothing else", async () => {
      const answers = ready();
      const { issued, ran } = await checked(`${session}/event_store`, {
        answers,
        account: OPERATOR,
      });
      assert.deepEqual(
        issued.map((args) => args.join(" ")).sort(),
        Object.keys(answers)
          .map((line) => `${line} --format=json`)
          .sort(),
      );
      // The account is given to gcloud and to nothing that is shown.
      for (const args of ran)
        assert.equal(args.at(-1), `--account=${OPERATOR}`);
      assert(!issued.flat().some((arg) => arg.includes(OPERATOR)));
    });

    it("asks for the operator's account before it says anything of the operator", async () => {
      const result = await checked(`${session}/event_store`);
      assert.equal(result.by["operator's roles"].status, "UNKNOWN");
      assert.equal(exitCode(result.rows), 2);
      assert(!result.ran.flat().some((arg) => arg.startsWith("--account")));
    });
  });

  describe("when a read is refused", () => {
    it("says UNKNOWN, never MISSING, for every row the read would have decided", async () => {
      for (const line of Object.keys(ready())) {
        const result = await checked(`${session}/event_store`, {
          answers: { ...ready(), [line]: denied },
          account: OPERATOR,
        });
        const statuses = result.rows.map(({ status }) => status);
        assert(statuses.includes("UNKNOWN"), line);
        assert(!statuses.includes("MISSING"), line);
        assert(!statuses.includes("DRIFT"), line);
        assert.equal(exitCode(result.rows), 2, line);
      }
    });

    it("says MISSING only for a plain absence", async () => {
      const line = `sql databases describe blossm --instance=blossm-pg --project=${P}`;
      const { [line]: gone, ...answers } = ready();
      const result = await checked(`${session}/event_store`, {
        answers,
        account: OPERATOR,
      });
      assert.equal(result.by["database blossm"].status, "MISSING");
      assert.equal(exitCode(result.rows), 1);
      assert(gone);
    });

    it("tells an expired login, a missing gcloud and anything else apart, by kind only", async () => {
      const line = `billing projects describe ${P}`;
      for (const [error, detail] of [
        [
          failure("You do not currently have an active account selected"),
          /gcloud auth login/,
        ],
        [
          Object.assign(new Error("spawn"), { code: "ENOENT" }),
          /not installed/,
        ],
        [
          failure("INTERNAL: something else"),
          /another reason: run `gcloud billing projects describe example-network-development --format=json` to see why/,
        ],
      ]) {
        const { by } = await checked(`${session}/event_store`, {
          answers: { ...ready(), [line]: error },
        });
        assert.equal(by.billing.status, "UNKNOWN");
        assert.match(by.billing.detail, detail);
      }
      // An answer that is not whole proves nothing either.
      const { run } = stand(ready());
      const { rows } = await check({
        target: `${session}/event_store`,
        env: "development",
        cwd: dia,
        run: async (args) => (args[0] == "billing" ? "{" : run(args)),
      });
      const billing = rows.find(({ what }) => what == "billing");
      assert.deepEqual(
        [billing.status, billing.detail],
        ["UNKNOWN", "the answer was incomplete"],
      );
    });
  });

  describe("what it lets out", () => {
    it("repeats nothing gcloud printed, no policy and no member", async () => {
      const answers = ready();
      for (const line of Object.keys(answers).filter((_, index) => index % 3))
        answers[line] = line.length % 2 ? denied : failure("INTERNAL");
      const result = await checked(`${session}/event_store`, {
        answers,
        account: OPERATOR,
      });
      const shown = result.text + JSON.stringify(result.rows);
      assert(!shown.includes("operator-address"));
      assert(!shown.includes("ya29"));
      assert(!shown.includes(OPERATOR));
      assert(!shown.includes("serviceAccount:"));
      assert(!shown.includes("etag"));
    });

    it("can run nothing that is not a read of a project config.yaml names", () => {
      const ran = [];
      const { read } = reader({
        projects: [P],
        run: async (args) => ran.push(args),
      });
      for (const args of [
        [
          "secrets",
          "versions",
          "access",
          "1",
          "--secret=blossm-postgres-password",
        ],
        ["storage", "cat", `gs://${P}-secrets/some-secret`],
        ["storage", "objects", "describe", `gs://${P}-secrets/some-secret`],
        ["projects", "add-iam-policy-binding", P],
        ["iam", "service-accounts", "create", "some-account"],
        ["sql", "users", "set-password", "blossm_runtime"],
        ["services", "enable", "run.googleapis.com"],
        ["kms", "decrypt"],
        ["dns", "managed-zones", "set-iam-policy", "zone"],
      ])
        assert.throws(() => read(args), /is not a read/, args.join(" "));
      assert.throws(
        () => read(["services", "list", "--enabled"], "another-project"),
        /does not name the project another-project/,
      );
      assert.throws(
        () => read(["projects", "describe", "another-project"]),
        /another project/,
      );
      assert.deepEqual(ran, []);
      // Every read is one that changes nothing.
      for (const command of Object.keys(reads))
        assert.match(
          command,
          / (describe|list|get-iam-policy|list-user-verified)$/,
        );
    });
  });

  describe("what conflicts", () => {
    const drift = async (line, change, what, detail) => {
      const answers = gateway();
      answers[line] = change(structuredClone(answers[line]));
      const result = await checked(`${session}/command_gateway`, {
        answers,
        account: OPERATOR,
      });
      assert.equal(result.by[what].status, "DRIFT", what);
      assert.match(result.by[what].detail, detail);
      assert.equal(exitCode(result.rows), 1);
    };
    it("is DRIFT: a bucket that is not private, a zone without DNSSEC, a database that takes plain connections", async () => {
      await drift(
        `storage buckets describe gs://${P}-secrets --project=${P}`,
        (found) => ({ ...found, public_access_prevention: "inherited" }),
        `secrets bucket ${P}-secrets`,
        /public access is not prevented/,
      );
      await drift(
        `storage buckets describe gs://${P}-roles --project=${P}`,
        () => ({
          location: "US",
          iamConfiguration: {
            uniformBucketLevelAccess: { enabled: false },
            publicAccessPrevention: "enforced",
          },
        }),
        `roles bucket ${P}-roles`,
        /not in us-east1, access is not uniform$/,
      );
      await drift(
        `dns managed-zones describe example-development --project=${P}`,
        (found) => ({ ...found, dnssecConfig: { state: "off" } }),
        "DNS zone example-development",
        /DNSSEC is not on/,
      );
      await drift(
        `projects describe ${P}`,
        (found) => ({ ...found, projectNumber: "1" }),
        `project ${P}`,
        /computeUrlIds/,
      );
      await drift(
        `projects get-iam-policy ${P}`,
        (found) => ({
          bindings: [...found.bindings, ...bind(builder, ["roles/editor"])],
        }),
        "build identity's project roles",
        /holds roles\/editor/,
      );
      await drift(
        `projects get-iam-policy ${P}`,
        (found) => ({
          bindings: [
            ...found.bindings,
            ...bind(`user:${OPERATOR}`, ["roles/owner"]),
          ],
        }),
        "operator's project roles",
        /holds roles\/owner/,
      );
    });

    it("is DRIFT for a store's database and for leave to grant that is not held to the one role", async () => {
      const result = async (line, change) => {
        const answers = ready();
        answers[line] = change(structuredClone(answers[line]));
        return (await checked(`${session}/event_store`, { answers })).by;
      };
      const instance = await result(
        `sql instances describe blossm-pg --project=${P}`,
        (found) => {
          found.settings.ipConfiguration.sslMode =
            "ALLOW_UNENCRYPTED_AND_ENCRYPTED";
          found.settings.connectorEnforcement = "NOT_REQUIRED";
          return found;
        },
      );
      assert.deepEqual(
        [
          instance["Cloud SQL instance blossm-pg"].status,
          instance["Cloud SQL instance blossm-pg"].detail,
        ],
        [
          "DRIFT",
          "connections outside a connector are allowed, unencrypted connections are allowed",
        ],
      );
      const broad = await result(`projects get-iam-policy ${P}`, (found) => {
        for (const binding of found.bindings) delete binding.condition;
        return found;
      });
      assert.equal(
        broad["build identity grants the Cloud SQL client role"].status,
        "DRIFT",
      );
      const version = await result(
        `secrets versions describe 1 --secret=blossm-postgres-password --project=${P}`,
        () => ({ state: "DISABLED" }),
      );
      assert.equal(
        version["password secret blossm-postgres-password, version 1"].status,
        "DRIFT",
      );
    });

    it("names the roles that are missing, and no others", async () => {
      const answers = ready();
      const line = `projects get-iam-policy ${P}`;
      answers[line] = {
        bindings: answers[line].bindings.filter(
          ({ role }) =>
            !["roles/run.admin", "roles/cloudkms.admin"].includes(role),
        ),
      };
      const { by } = await checked(`${session}/event_store`, { answers });
      assert.deepEqual(
        [
          by["build identity's project roles"].status,
          by["build identity's project roles"].detail,
        ],
        ["MISSING", "lacks roles/run.admin, roles/cloudkms.admin"],
      );
    });
  });

  describe("for Dia's other kinds of procedure", () => {
    let statusOfReady;
    before(async () => {
      statusOfReady = statusOf(
        await checked(`${session}/event_store`, { account: OPERATOR }),
      );
    });

    it("checks what a command gateway adds: its zone, its name and the secret it reads", async () => {
      const result = await checked(`${session}/command_gateway`, {
        answers: gateway(),
        account: OPERATOR,
      });
      const added = Object.fromEntries(
        Object.entries(statusOf(result)).filter(
          ([what]) => !(what in statusOfReady),
        ),
      );
      assert.deepEqual(added, {
        "stored secret caller-hmac-key": "READY",
        "DNS zone example-development": "READY",
        "build identity administers the zone": "READY",
        "DNS delegation": "EXTERNAL",
        "domain verification": "EXTERNAL",
        "organization policy": "READY",
      });
      // A gateway keeps no data: nothing of PostgreSQL is read for it.
      assert(!result.issued.flat().some((arg) => /^(sql|secrets)$/.test(arg)));
      assert.equal(exitCode(result.rows), 3);
    });
    it("says a gateway's missing secret, unverified domain and forbidding policy", async () => {
      const answers = gateway();
      delete answers[
        `kms keys describe caller-hmac-key --keyring=secrets-bucket --location=global --project=${P}`
      ];
      answers["domains list-user-verified"] = [{ id: "example.com" }];
      answers[
        `resource-manager org-policies describe run.managed.requireInvokerIam --effective --project=${P}`
      ] = { booleanPolicy: { enforced: true } };
      const { by } = await checked(`${session}/command_gateway`, { answers });
      assert.equal(by["stored secret caller-hmac-key"].status, "MISSING");
      assert.equal(by["domain verification"].status, "MISSING");
      assert.equal(by["organization policy"].status, "EXTERNAL");
    });

    it("checks a command's declared key against what a deployment's own step would make", async () => {
      const line = `kms keys describe access --keyring=jwt --location=global --project=${P}`;
      const key = (found) =>
        checked(`${session}/commands/start`, {
          answers: { ...ready(), ...(found && { [line]: found }) },
        }).then(({ by }) => by["key jwt/access"]);
      assert.deepEqual(expectedKey("sign"), {
        purpose: "ASYMMETRIC_SIGN",
        algorithm: "PQ_SIGN_ML_DSA_65",
      });
      assert.deepEqual(expectedKey("verify"), expectedKey("sign"));
      assert.deepEqual(expectedKey("decrypt"), {
        purpose: "ENCRYPT_DECRYPT",
        algorithm: undefined,
      });
      assert.equal(
        (
          await key({
            purpose: "ASYMMETRIC_SIGN",
            versionTemplate: { algorithm: "PQ_SIGN_ML_DSA_65" },
          })
        ).status,
        "READY",
      );
      assert.deepEqual(
        await key({
          purpose: "ASYMMETRIC_SIGN",
          versionTemplate: { algorithm: "EC_SIGN_P256_SHA256" },
        }).then(({ status, detail }) => [status, detail]),
        ["DRIFT", "its algorithm is not PQ_SIGN_ML_DSA_65"],
      );
      assert.equal((await key({ purpose: "ENCRYPT_DECRYPT" })).status, "DRIFT");
      assert.equal((await key()).status, "MISSING");
    });
  });

  describe("what config.yaml itself leaves out", () => {
    it("is MISSING, with where to say it, and is not read for", async () => {
      const cwd = workspace((config) => {
        const gcp = config.vendors.cloud.gcp;
        delete gcp.registries;
        delete gcp.buildServiceAccounts;
        delete gcp.vpcConnectors;
        delete gcp.secretsBuckets;
      });
      fs.writeFileSync(
        path.join(cwd, session, "event_store/blossm.yaml"),
        "domain: session\nservice: core\nprocedure: event-store\n",
      );
      const { by, issued } = await checked(`${session}/event_store`, { cwd });
      for (const [what, detail] of [
        ["registry", "vendors.cloud.gcp.registries.development"],
        [
          "build identity",
          "vendors.cloud.gcp.buildServiceAccounts.development",
        ],
        ["secrets bucket", "vendors.cloud.gcp.secretsBuckets.development"],
        ["VPC connector", "vendors.cloud.gcp.vpcConnectors.development"],
        ["runtime identity", "runtimeServiceAccounts.development"],
      ]) {
        assert.equal(by[what].status, "MISSING", what);
        assert(by[what].detail.includes(detail), by[what].detail);
      }
      assert(!issued.flat().includes("artifacts"));
    });

    it("checks a connector, a subnet and a load balancer only where they are named", async () => {
      const cwd = workspace((config, dir) => {
        const gcp = config.vendors.cloud.gcp;
        gcp.vpcConnectors.development = "connector";
        gcp.loadBalancers = {
          development: {
            urlMap: "gateways",
            certificateMap: "gateways",
            securityPolicy: "gateways",
            address: "203.0.113.7",
          },
        };
        const file = path.join(dir, session, "command_gateway/blossm.yaml");
        fs.writeFileSync(
          file,
          yaml.stringify({
            ...yaml.parse(fs.readFileSync(file, "utf8")),
            vpcEgress: {
              development: { network: "network", subnet: "subnet" },
            },
          }),
        );
      });
      const answers = {
        ...gateway(),
        [`compute networks vpc-access connectors describe connector --region=${R} --project=${P}`]:
          { state: "READY" },
        [`compute networks subnets describe subnet --region=${R} --project=${P}`]:
          { network: `projects/${P}/global/networks/network` },
        [`compute url-maps describe gateways --global --project=${P}`]: {},
        [`compute security-policies describe gateways --project=${P}`]: {},
      };
      const result = await checked(`${session}/command_gateway`, {
        cwd,
        answers,
      });
      const { by } = result;
      assert.equal(by["VPC connector connector"].status, "READY");
      assert.equal(by["subnet subnet"].status, "READY");
      assert.equal(by["url map gateways"].status, "READY");
      assert.equal(by["security policy gateways"].status, "READY");
      assert.equal(by["certificate map gateways"].status, "MISSING");
      assert.deepEqual(
        [
          by["build identity adds to the load balancer"].status,
          by["build identity adds to the load balancer"].detail,
        ],
        [
          "MISSING",
          "lacks roles/compute.loadBalancerAdmin, roles/certificatemanager.editor",
        ],
      );
      // Behind a load balancer no domain is mapped, so none is verified.
      assert.equal(by["domain verification"], undefined);
      // The APIs those take are asked for too.
      assert.match(
        by.APIs.detail,
        /^not enabled: compute\.googleapis\.com, vpcaccess\.googleapis\.com, certificatemanager\.googleapis\.com$/,
      );
      // Dia names none of these, and none of them is read for it.
      const plain = await checked(`${session}/command_gateway`, {
        answers: gateway(),
      });
      assert(
        !plain.issued
          .flat()
          .some((arg) => /^(compute|certificate-manager)$/.test(arg)),
      );
    });
  });

  describe("of a network that is not the core", () => {
    const CORE = "core-project";
    const satellite = (change = () => {}) =>
      workspace((config) => {
        config.network = "satellite.network";
        config.core = {
          network: "example.network",
          registries: { development: `${R}-docker.pkg.dev/${CORE}/blossm` },
        };
        config.dependencies = {
          "example.network": {
            keys: {
              development: { root: "some-root", secretName: "core-node-key" },
            },
          },
        };
        change(config);
      });
    const line = `artifacts repositories get-iam-policy blossm --location=${R} --project=${CORE}`;

    it("reads the core's registry for the build identity's leave, and never calls the attachment proved", async () => {
      const result = await checked(`${session}/event_store`, {
        cwd: satellite(),
        answers: {
          ...ready(),
          [line]: policy(bind(builder, grants.build.coreRepository)),
        },
        account: OPERATOR,
      });
      assert.equal(result.satellite, true);
      assert.equal(
        result.by["build identity reads the core registry"].status,
        "READY",
      );
      assert.equal(result.by["core node key"].status, "EXTERNAL");
      // The secret's name is said. What it holds is nowhere to be read.
      assert.match(result.by["core node key"].detail, /core-node-key/);
      assert.match(
        result.text,
        /\nPROJECT READY BUT FOR THE EXTERNAL ROWS, CORE ATTACHMENT UNPROVEN$/,
      );
      // Were every row READY, it would still not be called attached.
      const all = result.rows.map((row) => ({ ...row, status: "READY" }));
      assert.match(
        report(all, { satellite: true }),
        /\nPROJECT READY, CORE ATTACHMENT UNPROVEN$/,
      );
      assert.match(report(all), /\nREADY$/);
    });

    it("is UNKNOWN when the core's owner has not let it be read, and MISSING when config.yaml names no core registry or key", async () => {
      const refused = await checked(`${session}/event_store`, {
        cwd: satellite(),
        answers: { ...ready(), [line]: denied },
      });
      assert.equal(
        refused.by["build identity reads the core registry"].status,
        "UNKNOWN",
      );
      const unnamed = await checked(`${session}/event_store`, {
        cwd: satellite((config) => {
          delete config.core.registries;
          delete config.dependencies;
        }),
      });
      assert.equal(unnamed.by["core registry"].status, "MISSING");
      assert.equal(unnamed.by["core node key"].status, "MISSING");
      // With no core registry named, no other project may be read at all.
      assert(!unnamed.issued.flat().some((arg) => arg.includes(CORE)));
    });

    it("asks nothing of a core for the core itself", async () => {
      const { rows } = await checked(`${session}/event_store`);
      assert(!rows.some(({ what }) => /core/.test(what)));
    });
  });

  describe("what it refuses before reading anything", () => {
    const refused = async (options, message) => {
      const { run, ran } = stand(ready());
      await assert.rejects(
        check({ env: "development", cwd: dia, run, ...options }),
        message,
      );
      assert.deepEqual(ran, []);
    };
    it("a project config.yaml does not name", async () => {
      await refused(
        { target: `${session}/event_store`, project: "another-project" },
        /config\.yaml's development project is not another-project/,
      );
      await refused(
        { target: `${session}/event_store`, env: "production" },
        /config\.yaml names no project for production/,
      );
    });
    it("no procedure, or a path that holds none", async () => {
      await refused({}, /--for/);
      await refused({ target: "services/nowhere" }, /no blossm\.yaml/);
    });
  });

  // The command itself, with a `gcloud` of the test's own first on the PATH:
  // it writes down what it is asked and refuses every read.
  it("runs from the command line, reading only, and exits by what it found", () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-fake-gcloud-"));
    workspaces.push(bin);
    const asked = path.join(bin, "asked");
    fs.writeFileSync(
      path.join(bin, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${asked}"\necho "ERROR: PERMISSION_DENIED for ${LEAK}" >&2\nexit 1\n`,
      { mode: 0o755 },
    );
    const blossm = (...args) =>
      spawnSync(
        process.execPath,
        [path.join(dia, "../../../../bin/blossm"), "project", "check", ...args],
        {
          cwd: dia,
          env: { PATH: `${bin}:${path.dirname(process.execPath)}` },
          encoding: "utf8",
        },
      );
    const result = blossm(
      "-e",
      "development",
      "--for",
      `${session}/event_store`,
      "--account",
      OPERATOR,
    );
    assert.equal(result.status, 2, result.stderr);
    assert.match(
      result.stdout,
      /^UNKNOWN +project example-network-development +permission denied/,
    );
    assert.match(result.stdout, /\nNOT PROVEN\n$/);
    assert(!(result.stdout + result.stderr).includes("ya29"));
    const lines = fs.readFileSync(asked, "utf8").trim().split("\n");
    assert(lines.length > 15);
    for (const line of lines) {
      assert(
        Object.keys(reads).some((command) => line.startsWith(`${command} `)),
        line,
      );
      assert(line.endsWith(` --format=json --account=${OPERATOR}`), line);
    }

    // Refused, with nothing asked of gcloud.
    fs.writeFileSync(asked, "");
    const refused = blossm(
      "-e",
      "development",
      "--for",
      `${session}/event_store`,
      "--project",
      "another-project",
    );
    assert.equal(refused.status, 64);
    assert.match(
      refused.stderr,
      /^Refused: config\.yaml's development project is not another-project\.\n$/,
    );
    assert.equal(fs.readFileSync(asked, "utf8"), "");
  });

  it("reports on every capability setup or a person owns", async () => {
    const cwd = workspace((config, dir) => {
      const gcp = config.vendors.cloud.gcp;
      gcp.vpcConnectors.development = "connector";
      gcp.loadBalancers = {
        development: {
          urlMap: "gateways",
          certificateMap: "gateways",
          securityPolicy: "gateways",
          address: "203.0.113.7",
        },
      };
      config.network = "satellite.network";
      config.core = {
        network: "example.network",
        registries: { development: `${R}-docker.pkg.dev/core-project/blossm` },
      };
      const file = path.join(dir, session, "commands/start/blossm.yaml");
      fs.writeFileSync(
        file,
        yaml.stringify({
          ...yaml.parse(fs.readFileSync(file, "utf8")),
          vpcEgress: { development: { network: "network", subnet: "subnet" } },
        }),
      );
    });
    const reported = new Set();
    for (const [target, options] of [
      [`${session}/event_store`, { cwd }],
      [`${session}/commands/start`, { cwd }],
      [`${session}/command_gateway`, { cwd }],
      [`${session}/command_gateway`, {}],
    ])
      for (const { capability } of (await checked(target, options)).rows)
        reported.add(capability);
    assert.deepEqual(
      Object.entries(capabilities)
        .filter(([id, owner]) => owner != "deploy" && !reported.has(id))
        .map(([id]) => id),
      // Whether a billing account exists is its owner's to know: the check
      // reads only that the project is linked to one.
      ["billingAccount"],
    );
  });
});
