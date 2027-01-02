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
  keyShapes,
  serviceAgents,
} from "@blossm/gcp-project-contract";
import signingKey from "@blossm/merge-cli-template/src/write_build/steps/create_asymmetric_sign_key.js";
import encryptionKey from "@blossm/merge-cli-template/src/write_build/steps/create_symmetric_encrypt_key.js";

import reader, { reads, unattended } from "../src/project/gcloud.js";
import { check, exitCode, report } from "../src/project/check/index.js";
import { Refusal } from "../src/project/load.js";
import {
  P,
  N,
  R,
  OPERATOR,
  builder,
  BILLING,
  PARENT,
  QUOTA,
  RING,
  DESCRIBE,
  POLICY,
  ORG,
  quota,
  bind,
  policy,
  ready,
  ACCESS,
  JWT,
  jwt,
  ZONE,
  ZONE_POLICY,
  VERIFIED,
  gateway,
  LEAK,
  VERSIONS,
  failure,
  denied,
  stand,
  SERVICES,
  BILLED,
  bootstrap,
  shared,
  usageOff,
} from "./project_check_stand_in.js";

// The check against a configuration of the shape of Dia's, an application
// built on Blossm, under made-up names, with gcloud stood in for by `run`: it is handed each command's
// arguments and answers from a table of what a project holds. No test runs
// gcloud.
const dia = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/project_check/dia",
);
const session = "services/core/domains/session";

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

// What the check says of Dia's session event store in a project that holds
// everything: every row, in order, and the verdict.
const DIA_REPORT = [
  "READY     project example-network-development",
  "EXTERNAL  parent                                                              confirm what it is under, or give --parent to have it compared",
  "READY     billing",
  "EXTERNAL  billing account                                                     confirm which account pays, or give --billing-account to have it compared",
  "READY     APIs",
  "READY     Google's service agent for run",
  "READY     Google's service agent for scheduler",
  "READY     Google's service agent for tasks",
  "READY     registry blossm",
  "READY     build identity",
  "READY     build identity's project roles",
  "READY     build identity writes to the registry",
  "READY     source bucket example-network-development_cloudbuild",
  "READY     build identity on the source bucket",
  "READY     secrets bucket example-network-development-secrets",
  "READY     build identity on the secrets bucket",
  "READY     roles bucket example-network-development-roles",
  "READY     build identity on the roles bucket",
  "READY     key ring secrets-bucket",
  "READY     push identity",
  "READY     build identity acts as the push identity",
  "READY     runtime identity of services/core/domains/session/event_store",
  "READY     Cloud SQL instance blossm-pg",
  "READY     database blossm",
  "EXTERNAL  database login blossm_runtime                                       made and confirmed in SQL by a person: run the verification query project setup prints for blossm, and every value must be true",
  "READY     password secret blossm-postgres-password",
  "READY     password secret blossm-postgres-password, version 1",
  "READY     build identity grants the password secret blossm-postgres-password",
  "READY     build identity grants the Cloud SQL client role",
  "EXTERNAL  Cloud Run CPU quota                                                 1 service counts 1000 thousandths of a CPU in us-east1, of a limit of 20000: confirm that what is already in use leaves room",
  "READY     operator's project roles",
  "READY     operator acts as the build identity",
  "READY     operator uploads a build's source",
  "READY     operator stores a secret",
  "READY     operator makes and uses a secret's key",
  "READY     operator reads the database and its secrets",
  "",
  "PROJECT READY; EXTERNAL CONFIRMATIONS REMAIN",
].join("\n");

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
        parent: "EXTERNAL",
        billing: "READY",
        "billing account": "EXTERNAL",
        APIs: "READY",
        "Google's service agent for run": "READY",
        "Google's service agent for scheduler": "READY",
        "Google's service agent for tasks": "READY",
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
        [`runtime identity of ${session}/event_store`]: "READY",
        "Cloud SQL instance blossm-pg": "READY",
        "database blossm": "READY",
        "database login blossm_runtime": "EXTERNAL",
        "password secret blossm-postgres-password": "READY",
        "password secret blossm-postgres-password, version 1": "READY",
        "build identity grants the password secret blossm-postgres-password":
          "READY",
        "build identity grants the Cloud SQL client role": "READY",
        "Cloud Run CPU quota": "EXTERNAL",
        "operator's project roles": "READY",
        "operator acts as the build identity": "READY",
        "operator uploads a build's source": "READY",
        "operator stores a secret": "READY",
        "operator makes and uses a secret's key": "READY",
        "operator reads the database and its secrets": "READY",
      });
      assert.equal(exitCode(result.rows), 3);
      assert.match(
        result.text,
        /\nPROJECT READY; EXTERNAL CONFIRMATIONS REMAIN$/,
      );
      // The only things left to a person: what the project is under and
      // who pays for it, which nothing given says, the SQL login, and
      // whether what is already in use leaves room under the CPU limit.
      assert.deepEqual(
        result.rows
          .filter(({ status }) => status == "EXTERNAL")
          .map(({ capability }) => capability),
        ["parent", "billingAccount", "sqlRoles", "quota"],
      );
      // Given both, they are compared and never said, and the login is
      // never listed.
      const given = await checked(`${session}/event_store`, {
        account: OPERATOR,
        parent: PARENT,
        billingAccount: BILLING,
      });
      assert.deepEqual(statusOf(given), {
        ...statusOf(result),
        parent: "READY",
        "billing account": "READY",
      });
      assert.equal(given.by.parent.detail, "under the parent given");
      assert.equal(
        given.by["billing account"].detail,
        "linked to the account given",
      );
      assert.equal(exitCode(given.rows), 3);
      for (const { text, rows, issued } of [result, given])
        for (const id of [BILLING, PARENT, PARENT.split("/")[1]])
          assert(!(text + JSON.stringify([rows, issued])).includes(id));
      assert(!result.issued.flat().includes("users"));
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

    it("has gcloud ask its questions, so that none is answered with its default", () => {
      // An operator who turned the questions off would have a missing
      // component installed by a read.
      const { env, timeout } = unattended({
        CLOUDSDK_CORE_DISABLE_PROMPTS: "1",
        PATH: "/bin",
      });
      assert.deepEqual(env, {
        CLOUDSDK_CORE_DISABLE_PROMPTS: "0",
        PATH: "/bin",
      });
      assert.equal(timeout, 60_000);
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
          Object.assign(new Error("killed"), { killed: true }),
          /no answer in a minute/,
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

    it("keeps each read's answer by its arguments one by one, so none run together is taken for another", async () => {
      const ran = [];
      const { read } = reader({
        projects: [P],
        run: async (args) => {
          ran.push(args);
          return JSON.stringify({ asked: ran.length });
        },
      });
      // Two reads that are one line when joined, and are not one read.
      const one = ["secrets", "describe", "a", "b"];
      const other = ["secrets", "describe", "a b"];
      assert.equal(one.join(" "), other.join(" "));
      assert.deepEqual(await read(one), { value: { asked: 1 } });
      assert.deepEqual(await read(other), { value: { asked: 2 } });
      // Each is still read once.
      assert.deepEqual(await read(one), { value: { asked: 1 } });
      assert.deepEqual(await read(other), { value: { asked: 2 } });
      assert.equal(ran.length, 2);
      // And a command's own words run together are no read at all.
      for (const args of [
        ["secrets describe", "a"],
        ["secrets", "describe a"],
        ["secrets describe a"],
      ])
        assert.throws(() => read(args), /is not a read/, args.join(" "));
      assert.equal(ran.length, 2);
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
        // Nor one version read by itself: the list says all that is asked.
        [
          "secrets",
          "versions",
          "describe",
          "1",
          "--secret=blossm-postgres-password",
        ],
        ["sql", "users", "describe", "blossm_runtime"],
        ["storage", "cat", `gs://${P}-secrets/some-secret`],
        ["storage", "objects", "describe", `gs://${P}-secrets/some-secret`],
        ["projects", "add-iam-policy-binding", P],
        ["iam", "service-accounts", "create", "some-account"],
        ["sql", "users", "set-password", "blossm_runtime"],
        ["sql", "users", "list", "--instance=blossm-pg"],
        ["kms", "keyrings", "set-iam-policy", "secrets-bucket"],
        ["quotas", "preferences", "create"],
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
      // Nor one billed to, or pointed at, a project of the caller's choosing.
      for (const flag of [
        "--billing-project=another-project",
        "--project=another-project",
      ])
        assert.throws(
          () => read(["beta", "quotas", "info", "list", flag]),
          /another project/,
        );
      assert.deepEqual(ran, []);
      // Every read is one that changes nothing, and names the permission it
      // needs with a role that holds it.
      for (const [command, { role, permission }] of Object.entries(reads)) {
        assert.match(role ?? "", /^roles\/[a-zA-Z]+\.?[a-zA-Z]*$/, command);
        assert.match(
          permission ?? "",
          /^[a-z]+\.[a-zA-Z]+\.[a-zA-Z]+$/,
          command,
        );
      }
      for (const command of Object.keys(reads))
        assert.match(
          command,
          / (describe|list|ls|get-iam-policy|list-user-verified)$/,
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
        `storage buckets describe gs://${P}-secrets --raw --project=${P}`,
        (found) => ({
          ...found,
          iamConfiguration: {
            ...found.iamConfiguration,
            publicAccessPrevention: "inherited",
          },
        }),
        `secrets bucket ${P}-secrets`,
        /public access is not prevented/,
      );
      await drift(
        `storage buckets describe gs://${P}-roles --raw --project=${P}`,
        () => ({
          projectNumber: N,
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
        DESCRIBE,
        (found) => ({ ...found, projectNumber: "1" }),
        `project ${P}`,
        /computeUrlIds/,
      );
      await drift(
        POLICY,
        (found) => ({
          bindings: [...found.bindings, ...bind(builder, ["roles/editor"])],
        }),
        "build identity's project roles",
        /holds roles\/editor/,
      );
      await drift(
        POLICY,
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
      const broad = await result(POLICY, (found) => {
        for (const binding of found.bindings) delete binding.condition;
        return found;
      });
      assert.equal(
        broad["build identity grants the Cloud SQL client role"].status,
        "DRIFT",
      );
      const version = await result(VERSIONS, ([one]) => [
        { ...one, state: "DISABLED" },
      ]);
      assert.equal(
        version["password secret blossm-postgres-password, version 1"].status,
        "DRIFT",
      );
    });

    it("names the roles that are missing, and no others", async () => {
      const answers = ready();
      const line = POLICY;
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

  describe("the four reads everything else waits for", () => {
    const store = `${session}/event_store`;
    const lines = (ran) =>
      ran.map((args) =>
        args.filter((arg) => !/^--(format|account)=/.test(arg)).join(" "),
      );
    // The answer for the APIs, with some of them off.
    const without = (...off) => {
      const answers = ready();
      answers[SERVICES] = answers[SERVICES].filter(
        ({ config }) => !off.includes(config.name),
      );
      return answers;
    };
    const USAGE = "serviceusage.googleapis.com";
    const MANAGER = "cloudresourcemanager.googleapis.com";
    const slept = [];
    const sleep = async (time) => slept.push(time);
    const limited = async (limits, answers = ready()) => {
      slept.length = 0;
      const { run, ran } = stand(answers, { limits });
      const result = await check({
        target: store,
        env: "development",
        cwd: dia,
        run,
        sleep,
        account: OPERATOR,
      });
      return {
        ran: lines(ran),
        by: Object.fromEntries(result.rows.map((row) => [row.what, row])),
        rows: result.rows,
      };
    };

    it("are made first, one at a time and in one order, the APIs before the rest", async () => {
      const { ran, issued } = await checked(store, { account: OPERATOR });
      assert.deepEqual(lines(ran).slice(0, 4), bootstrap);
      assert.deepEqual(
        issued.slice(0, 4).map((args) => args.join(" ")),
        bootstrap.map((line) => `${line} --format=json`),
      );
      // Each once, however many rows are decided from it.
      for (const line of bootstrap)
        assert.equal(lines(ran).filter((ran) => ran == line).length, 1);
    });

    it("charge the project for its own two only when both Service Usage and Cloud Resource Manager are on", async () => {
      for (const off of [[USAGE], [MANAGER], [USAGE, MANAGER]]) {
        const result = await checked(store, {
          answers: without(...off),
          account: OPERATOR,
        });
        assert.deepEqual(
          lines(result.ran).slice(0, 4),
          bootstrap.map(shared),
          off.join(),
        );
        // Decided all the same, from what the shared project let be read.
        assert.equal(result.by[`project ${P}`].status, "READY");
        assert.equal(result.by["operator's project roles"].status, "READY");
        assert.equal(
          result.by.APIs.detail,
          `not enabled: ${apis.baseline.filter((name) => off.includes(name)).join(", ")}`,
        );
      }
      // Neither of the other two is ever charged to it.
      const { ran } = await checked(store, { account: OPERATOR });
      for (const line of [SERVICES, BILLED])
        assert(lines(ran).includes(line) && !line.includes("billing-project"));
    });

    it("take Service Usage said to be off on this project for APIs that are off, and nothing else for that", async () => {
      const off = await checked(store, {
        answers: { ...ready(), [SERVICES]: usageOff() },
        account: OPERATOR,
      });
      assert.deepEqual(
        [off.by.APIs.status, off.by.APIs.detail],
        ["MISSING", `not enabled: ${apis.baseline.join(", ")}`],
      );
      assert.deepEqual(lines(off.ran).slice(0, 4), bootstrap.map(shared));
      assert.equal(off.by[`project ${P}`].status, "READY");
      assert(!off.rows.some(({ status }) => status == "UNKNOWN"));
      // The same said of the project by its number, as the read of the
      // project that follows gives it.
      const numbered = await checked(store, {
        answers: { ...ready(), [SERVICES]: usageOff(N) },
        account: OPERATOR,
      });
      assert.deepEqual(
        [numbered.by.APIs.status, numbered.by.APIs.detail],
        ["MISSING", `not enabled: ${apis.baseline.join(", ")}`],
      );
      assert.deepEqual(lines(numbered.ran).slice(0, 4), bootstrap.map(shared));
      // A number that read did not give is no one's: the read was refused.
      const unread = await checked(store, {
        answers: { ...ready(), [SERVICES]: usageOff(N), [DESCRIBE]: denied },
        account: OPERATOR,
      });
      assert.equal(unread.by.APIs.status, "UNKNOWN");
      const nameless = await checked(store, {
        answers: {
          ...ready(),
          [SERVICES]: usageOff("undefined"),
          [DESCRIBE]: denied,
        },
        account: OPERATOR,
      });
      assert.equal(nameless.by.APIs.status, "UNKNOWN");
      // Of another project, of another API, or a refusal that says neither.
      for (const refusal of [
        usageOff("another-project"),
        usageOff(`${P}-2`),
        usageOff(`x-${P}`),
        usageOff("210987654321"),
        usageOff(`${N}9`),
        usageOff(`9${N}`),
        failure(
          `PERMISSION_DENIED: reason: SERVICE_DISABLED service: xserviceusage.googleapis.com consumer: projects/${P}`,
        ),
        failure(
          `PERMISSION_DENIED: reason: SERVICE_DISABLED service: serviceusage.googleapis.com.example.test consumer: projects/${N}`,
        ),
        failure(
          `PERMISSION_DENIED: reason: SERVICE_DISABLED service: cloudresourcemanager.googleapis.com consumer: projects/${P}`,
        ),
        failure(
          `PERMISSION_DENIED: The caller does not have permission (403) on serviceusage.googleapis.com for projects/${P}`,
        ),
        denied,
      ]) {
        const { by, rows } = await checked(store, {
          answers: { ...ready(), [SERVICES]: refusal },
          account: OPERATOR,
        });
        assert.equal(by.APIs.status, "UNKNOWN");
        assert.match(
          by.APIs.detail,
          /^permission denied, or the API is not enabled/,
        );
        assert.equal(exitCode(rows), 2);
      }
    });

    it("wait a minute and ask once more when the shared project is asked too often", async () => {
      for (const line of [SERVICES, BILLED]) {
        const once = await limited({ [line]: 1 });
        assert.deepEqual(slept, [60_000], line);
        assert.equal(once.ran.filter((ran) => ran == line).length, 2);
        assert(!once.rows.some(({ status }) => status == "UNKNOWN"), line);
        assert.deepEqual(
          once.ran.filter((ran) => bootstrap.includes(ran)),
          [
            ...bootstrap.slice(0, bootstrap.indexOf(line) + 1),
            ...bootstrap.slice(bootstrap.indexOf(line)),
          ],
        );
      }
      // The project's own two, where they are charged to the shared project.
      for (const line of [DESCRIBE, POLICY].map(shared)) {
        const once = await limited({ [line]: 1 }, without(MANAGER));
        assert.deepEqual(slept, [60_000], line);
        assert.equal(once.ran.filter((ran) => ran == line).length, 2);
        assert.equal(once.by[`project ${P}`].status, "READY");
      }
    });

    it("ask no third time, and never take being asked too often for absence", async () => {
      const twice = await limited({ [BILLED]: 2 });
      assert.deepEqual(slept, [60_000]);
      assert.equal(twice.ran.filter((ran) => ran == BILLED).length, 2);
      for (const what of ["billing", "billing account"])
        assert.deepEqual(
          [twice.by[what].status, twice.by[what].detail],
          ["UNKNOWN", "rate limited: run it again in a minute"],
        );
      assert(!twice.rows.some(({ status }) => status == "MISSING"));
      assert.equal(exitCode(twice.rows), 2);
      // The APIs' own read, asked too often twice over, proves nothing of
      // the APIs, and the project is not charged on the strength of it.
      const probe = await limited({ [SERVICES]: 2 });
      assert.equal(probe.by.APIs.status, "UNKNOWN");
      assert.deepEqual(
        probe.ran.filter((ran) => bootstrap.map(shared).includes(ran)),
        [SERVICES, ...bootstrap.map(shared)],
      );
    });

    it("do not wait or ask again for a read charged to the project itself", async () => {
      const own = await limited({ [DESCRIBE]: 1 });
      assert.deepEqual(slept, []);
      assert.equal(own.ran.filter((ran) => ran == DESCRIBE).length, 1);
      assert.equal(own.ran.includes(shared(DESCRIBE)), false);
      assert.equal(own.by[`project ${P}`].status, "UNKNOWN");
    });
  });

  describe("the project's parent, number and billing account", () => {
    const store = `${session}/event_store`;
    const project = async (change, cwd, given = {}) => {
      const answers = ready();
      const billing = `billing projects describe ${P}`;
      change({
        project: answers[DESCRIBE],
        billing: answers[billing],
        without: (line) => delete answers[line == "billing" ? billing : line],
      });
      const result = await checked(store, {
        answers,
        cwd,
        account: OPERATOR,
        ...given,
      });
      return {
        ...result,
        of: (what) => [result.by[what].status, result.by[what].detail],
      };
    };
    const configured = (change) =>
      workspace((config) => change(config.vendors.cloud.gcp));

    it("is MISSING for a number config.yaml has not been given, and DRIFT for another's", async () => {
      const cwd = configured((gcp) => (gcp.computeUrlIds.development = null));
      const unwritten = await project(() => {}, cwd);
      assert.deepEqual(unwritten.of(`project ${P}`), [
        "MISSING",
        "config.yaml's computeUrlIds.development is not written",
      ]);
      assert.equal(exitCode(unwritten.rows), 1);
      // A number that is written and is not the project's is never that.
      const other = await project(({ project }) => {
        project.projectNumber = "210987654321";
      });
      assert.deepEqual(other.of(`project ${P}`), [
        "DRIFT",
        "its number is not config.yaml's computeUrlIds.development",
      ]);
    });

    it("is not held back by a parent that was not given: the project's state and number are still checked", async () => {
      const cwd = configured((gcp) => (gcp.computeUrlIds.development = null));
      const unwritten = await project(() => {}, cwd);
      assert.equal(unwritten.of("parent")[0], "EXTERNAL");
      assert.equal(unwritten.of(`project ${P}`)[0], "MISSING");
      const other = await project(({ project }) => {
        project.projectNumber = "210987654321";
        project.parent = undefined;
      });
      assert.equal(other.of(`project ${P}`)[0], "DRIFT");
      const deleted = await project(({ project }) => {
        project.lifecycleState = "DELETE_REQUESTED";
      });
      assert.deepEqual(deleted.of(`project ${P}`), [
        "DRIFT",
        "it is not ACTIVE",
      ]);
      assert.equal(deleted.of("parent")[0], "EXTERNAL");
    });

    it("compares the parent given with what the project is under, of either kind, and never says either", async () => {
      const given = (parent, change = () => {}) =>
        project(change, undefined, { parent });
      assert.deepEqual((await given(PARENT)).of("parent"), [
        "READY",
        "under the parent given",
      ]);
      for (const parent of [
        { type: "organization", id: "111111111111" },
        { type: "folder", id: "987654321098" },
        undefined,
      ]) {
        const result = await given(PARENT, ({ project }) => {
          project.parent = parent;
        });
        assert.deepEqual(result.of("parent"), [
          "DRIFT",
          "under a different parent",
        ]);
        // The project itself is as it was: only its parent conflicts.
        assert.deepEqual(result.of(`project ${P}`), ["READY", ""]);
        assert.equal(exitCode(result.rows), 1);
        const shown = result.text + JSON.stringify(result.rows);
        for (const id of ["987654321098", "111111111111", "organizations/"])
          assert(!shown.includes(id), id);
      }
      const folder = await given("folders/333333333333", ({ project }) => {
        project.parent = { type: "folder", id: "333333333333" };
      });
      assert.equal(folder.of("parent")[0], "READY");
      // Each is given or left out on its own.
      assert.equal(folder.of("billing account")[0], "EXTERNAL");
      const paid = await project(() => {}, undefined, {
        billingAccount: BILLING,
      });
      assert.equal(paid.of("billing account")[0], "READY");
      assert.equal(paid.of("parent")[0], "EXTERNAL");
    });

    it("says whether the account that pays is the one given, and never which it is", async () => {
      const OTHER = "9F8E7D-6C5B4A-392817";
      const given = { billingAccount: BILLING };
      const other = await project(
        ({ billing }) => {
          billing.billingAccountName = `billingAccounts/${OTHER}`;
        },
        undefined,
        given,
      );
      assert.deepEqual(other.of("billing account"), [
        "DRIFT",
        "linked to a different account",
      ]);
      assert.deepEqual(other.of("billing"), ["READY", ""]);
      assert.equal(exitCode(other.rows), 1);
      // No account linked is MISSING, whether or not one was given.
      for (const said of [given, {}]) {
        const none = await project(
          ({ billing }) => {
            billing.billingEnabled = false;
            billing.billingAccountName = "";
          },
          undefined,
          said,
        );
        assert.deepEqual(none.of("billing"), ["MISSING", "billing is off"]);
        assert.deepEqual(none.of("billing account"), [
          "MISSING",
          "no account is linked",
        ]);
      }
      const unsaid = await project(({ billing }) => {
        billing.billingAccountName = `billingAccounts/${OTHER}`;
      });
      assert.deepEqual(unsaid.of("billing account"), [
        "EXTERNAL",
        "confirm which account pays, or give --billing-account to have it compared",
      ]);
      for (const { text, rows } of [other, unsaid]) {
        const shown = text + JSON.stringify(rows);
        assert(!shown.includes(BILLING));
        assert(!shown.includes(OTHER));
        assert(!shown.includes("billingAccounts/"));
      }
      // One read answers for billing and for the account.
      assert.equal(
        other.issued.filter((args) => args[0] == "billing").length,
        1,
      );
    });

    it("is UNKNOWN, given or not, where the read it is compared with was refused", async () => {
      for (const said of [{}, { parent: PARENT, billingAccount: BILLING }]) {
        const refused = await checked(store, {
          answers: { ...ready(), [BILLED]: denied, [DESCRIBE]: denied },
          ...said,
        });
        assert.equal(refused.by["billing account"].status, "UNKNOWN");
        assert.equal(refused.by.parent.status, "UNKNOWN");
        assert.equal(exitCode(refused.rows), 2);
        const shown = refused.text + JSON.stringify(refused.rows);
        assert(!shown.includes(BILLING) && !shown.includes("987654321098"));
      }
    });

    it("is refused, with nothing read and nothing said back, for a parent or an account given twice or not in its form", async () => {
      for (const [said, message] of [
        [
          { parent: "projects/123" },
          /^--parent must be organizations\/<id> or folders\/<id>\.$/,
        ],
        [{ parent: "" }, /^--parent must be/],
        [
          { parent: [], billingAccount: [""] },
          /^--billing-account must be a billing account id\.$/,
        ],
        [{ parent: [PARENT, PARENT] }, /^--parent is given once\.$/],
        [
          { billingAccount: "not-an-account" },
          /^--billing-account must be a billing account id\.$/,
        ],
        [
          { billingAccount: `billingAccounts/${BILLING}` },
          /^--billing-account must be/,
        ],
        [
          { billingAccount: [BILLING, "9F8E7D-6C5B4A-392817"] },
          /^--billing-account is given once\.$/,
        ],
      ]) {
        const { run, ran } = stand(ready());
        await assert.rejects(
          check({ target: store, env: "development", cwd: dia, run, ...said }),
          (error) =>
            error instanceof Refusal &&
            message.test(error.message) &&
            !/123|0A1B2C|9F8E7D|not-an-account/.test(error.message),
          JSON.stringify(said),
        );
        assert.deepEqual(ran, []);
      }
    });

    it("is refused, with nothing read, for a config.yaml that says what the project is under or who pays, or is malformed", async () => {
      for (const [change, message] of [
        [
          (setup) => (setup.parent = PARENT),
          /^config\.yaml vendors\.cloud\.gcp\.projectSetup\.development\.parent is not a choice project setup has\.$/,
        ],
        [
          (setup) => (setup.parent = null),
          /projectSetup\.development\.parent is not a choice project setup has\.$/,
        ],
        [
          (setup) => (setup.billingAccount = BILLING),
          /projectSetup\.development\.billingAccount is not a choice project setup has\.$/,
        ],
        [
          (setup) => (setup.owner = "someone"),
          /projectSetup\.development\.owner is not a choice project setup has\.$/,
        ],
        [
          (setup) => delete setup.cloudSql,
          /projectSetup\.development\.cloudSql must hold cpu/,
        ],
      ]) {
        const cwd = configured((gcp) => change(gcp.projectSetup.development));
        const { run, ran } = stand(ready());
        await assert.rejects(
          // Given on the command line as well: config.yaml is still refused.
          check({
            target: store,
            env: "development",
            cwd,
            run,
            parent: PARENT,
            billingAccount: BILLING,
          }),
          (error) =>
            error instanceof Refusal &&
            message.test(error.message) &&
            !error.message.includes(BILLING) &&
            !error.message.includes("987654321098"),
        );
        assert.deepEqual(ran, []);
      }
      const cwd = configured((gcp) => (gcp.projectSetup.development = null));
      await assert.rejects(
        check({ target: store, env: "development", cwd }),
        Refusal,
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
        [`runtime identity of ${session}/command_gateway`]: "READY",
        "stored secret caller-hmac-key": "READY",
        "stored secret caller-hmac-key, as it is kept": "READY",
        "DNS zone example-development": "READY",
        "build identity administers the zone": "READY",
        "DNS delegation": "EXTERNAL",
        "domain verification": "EXTERNAL",
        "organization policy": "READY",
        // The command it routes to, which its deployment calls.
        [`runtime identity of ${session}/commands/start`]: "READY",
        "key ring jwt": "READY",
        "key jwt/access": "READY",
        "enabled version of key jwt/access": "READY",
      });
      // And that command's event store, with the database it is kept in.
      assert.equal(result.by["database blossm"].status, "READY");
      assert.equal(
        result.by[`runtime identity of ${session}/event_store`].status,
        "READY",
      );
      // All three services count against the region's CPU.
      assert.match(
        result.by["Cloud Run CPU quota"].detail,
        /^3 services count 3000 thousandths of a CPU in us-east1, of a limit of 20000: confirm that what is already in use leaves room$/,
      );
      assert.equal(exitCode(result.rows), 3);
    });
    it("says a gateway's missing secret, unverified domain and forbidding policy", async () => {
      const answers = gateway();
      delete answers[
        `kms keys describe caller-hmac-key --keyring=secrets-bucket --location=global --project=${P}`
      ];
      answers[VERIFIED] = [{ id: "example.com" }];
      answers[ORG] = { booleanPolicy: { enforced: true } };
      const { by } = await checked(`${session}/command_gateway`, { answers });
      assert.equal(by["stored secret caller-hmac-key"].status, "MISSING");
      assert.equal(by["domain verification"].status, "MISSING");
      assert.equal(by["organization policy"].status, "EXTERNAL");
    });

    it("checks a command's declared key against the shape the contract gives its kind", async () => {
      const line = ACCESS;
      const name = `${jwt}/cryptoKeys/access`;
      const key = (found) =>
        checked(`${session}/commands/start`, {
          answers: {
            ...ready(),
            [JWT]: { name: jwt },
            ...(found && { [line]: { name, ...found } }),
          },
        }).then(({ by }) => by["key jwt/access"]);
      // Ordinary builds only grant use of a declared key and make none.
      // `project setup` makes signing keys, only an event store's build makes
      // its internal block keys, with the steps below, and an application's
      // encrypt and decrypt keys are the operator's. Each kind's flags, and
      // what a key made with them is described as.
      assert.deepEqual(keyShapes.sign, {
        purpose: "ASYMMETRIC_SIGN",
        algorithm: "PQ_SIGN_ML_DSA_65",
        create: [
          "--purpose=asymmetric-signing",
          "--default-algorithm=pq-sign-ml-dsa-65",
        ],
      });
      assert.equal(keyShapes.verify, keyShapes.sign);
      assert.deepEqual(keyShapes.decrypt, {
        purpose: "ENCRYPT_DECRYPT",
        create: ["--purpose=encryption"],
      });
      assert.equal(keyShapes.encrypt, keyShapes.decrypt);
      for (const [step, shape] of [
        [signingKey, keyShapes.sign],
        [encryptionKey, keyShapes.encrypt],
      ])
        for (const flag of shape.create)
          assert(step({}).args.includes(flag), flag);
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
      const cwd = workspace(
        (config) => delete config.vendors.cloud.gcp.secretsBuckets,
      );
      const { by, issued } = await checked(`${session}/event_store`, { cwd });
      assert.equal(by["secrets bucket"].status, "MISSING");
      assert(
        by["secrets bucket"].detail.includes(
          "vendors.cloud.gcp.secretsBuckets.development",
        ),
      );
      assert(!issued.flat().some((arg) => arg.startsWith("gs://undefined")));
    });

    it("is refused where config.yaml names an account for procedures to share", async () => {
      const cwd = workspace(
        (config) =>
          (config.vendors.cloud.gcp.runtimeServiceAccounts = {
            development: `shared-runtime@${P}.iam.gserviceaccount.com`,
          }),
      );
      const { run, ran } = stand(ready());
      await assert.rejects(
        check({
          target: `${session}/command_gateway`,
          env: "development",
          cwd,
          run,
        }),
        (error) =>
          error instanceof Refusal &&
          // Said of config.yaml, not of any one procedure.
          /^config\.yaml vendors\.cloud\.gcp\.runtimeServiceAccounts must be removed.*its own blossm\.yaml/.test(
            error.message,
          ),
      );
      assert.deepEqual(ran, []);
    });

    // What no deployment does without is refused as the deployment refuses
    // it, in the same words, with nothing read.
    it("is refused where a deployment would be", async () => {
      for (const [change, message] of [
        [
          (gcp) => delete gcp.registries,
          /vendors\.cloud\.gcp\.registries\.development must be an Artifact Registry path/,
        ],
        [
          (gcp) => (gcp.registries.development = `us.gcr.io/${P}`),
          /registries\.development must be an Artifact Registry path/,
        ],
        [
          (gcp) => delete gcp.buildServiceAccounts,
          /buildServiceAccounts\.development must be the email/,
        ],
        [
          (gcp) => (gcp.vpcConnectors = { development: null }),
          /vpcConnectors must be removed/,
        ],
        [
          (gcp, dir) =>
            fs.writeFileSync(
              path.join(dir, session, "event_store/blossm.yaml"),
              "domain: session\nservice: core\nprocedure: event-store\n",
            ),
          // Named by where it is: the gateway is checked for, and it is its
          // store that says nothing.
          new RegExp(
            `^${session}/event_store: blossm\\.yaml runtimeServiceAccounts`,
          ),
        ],
      ]) {
        const cwd = workspace((config, dir) =>
          change(config.vendors.cloud.gcp, dir),
        );
        const { run, ran } = stand(ready());
        await assert.rejects(
          check({
            target: `${session}/command_gateway`,
            env: "development",
            cwd,
            run,
          }),
          (error) => error instanceof Refusal && message.test(error.message),
        );
        assert.deepEqual(ran, []);
      }
    });

    it("checks a subnet and a load balancer only where they are named", async () => {
      const cwd = workspace((config, dir) => {
        const gcp = config.vendors.cloud.gcp;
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
        [`compute networks subnets describe subnet --region=${R} --project=${P}`]:
          { network: `projects/${P}/global/networks/network` },
        [`compute url-maps describe gateways --global --project=${P}`]: {},
        [`compute security-policies describe gateways --global --project=${P}`]:
          {},
      };
      const result = await checked(`${session}/command_gateway`, {
        cwd,
        answers,
      });
      const { by } = result;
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
        /^not enabled: compute\.googleapis\.com, certificatemanager\.googleapis\.com$/,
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
    const CORE = "example-core-development";
    const CORE_R = "europe-west4";
    const ROOT = "Sentinel-Root";
    const SECRET = "sentinel-secret-name";
    const satellite = (change = () => {}) =>
      workspace((config) => {
        config.network = "satellite.test";
        config.core = {
          network: "core.test",
          registries: {
            development: `${CORE_R}-docker.pkg.dev/${CORE}/blossm`,
          },
        };
        config.dependencies = {
          "core.test": {
            keys: { development: { root: ROOT, secretName: SECRET } },
          },
        };
        change(config);
      });
    const of = (verb) =>
      `artifacts repositories ${verb} blossm --location=${CORE_R} --project=${CORE}`;
    const [DESCRIBED, POLICIED] = [of("describe"), of("get-iam-policy")];
    const repository = {
      name: `projects/${CORE}/locations/${CORE_R}/repositories/blossm`,
      format: "DOCKER",
    };
    // The core's repository as its owner made it, with what the core's own
    // build identity and the core's owner hold on it.
    const writer = bind(
      `serviceAccount:blossm-build@${CORE}.iam.gserviceaccount.com`,
      ["roles/artifactregistry.writer"],
    );
    const attached = (...more) => ({
      ...ready(),
      [DESCRIBED]: repository,
      [POLICIED]: policy(
        writer,
        bind(builder, grants.build.coreRepository),
        ...more,
      ),
    });
    const REPOSITORY = "core repository";
    const READS = "build identity reads the core registry";
    const KEY = "core node key";
    const NOT_READ = "not read until the core repository is READY";
    const core = (result) =>
      Object.fromEntries(
        [REPOSITORY, READS, KEY].map((what) => [
          what,
          result.by[what] && [result.by[what].status, result.by[what].detail],
        ]),
      );
    // Every read made of the core's project, in the order it was made.
    const foreign = ({ ran }) =>
      ran
        .map((args) => args.join(" "))
        .filter((line) => line.includes(CORE))
        .map((line) => line.replace(/ --format=json( --account=\S+)?$/, ""));
    // Everything a check said, to look through for what it must not say.
    const said = [];
    const looked = async (options) => {
      const result = await checked(`${session}/event_store`, {
        account: OPERATOR,
        ...options,
      });
      said.push(result.text, JSON.stringify(result.rows));
      return result;
    };

    it("reads the core's repository and then its policy, each once, and never calls the attachment proved", async () => {
      const result = await looked({ cwd: satellite(), answers: attached() });
      assert.equal(result.satellite, true);
      assert.deepEqual(core(result), {
        [REPOSITORY]: ["READY", ""],
        [READS]: ["READY", ""],
        [KEY]: [
          "EXTERNAL",
          "config names a root and encrypted-secret reference; registration and stored bytes are not read",
        ],
      });
      assert.deepEqual(foreign(result), [DESCRIBED, POLICIED]);
      // Each as it is run: of the core's project, as the account given.
      assert.deepEqual(
        result.ran.filter((args) => args.join(" ").includes(CORE)),
        [
          [
            ...["artifacts", "repositories", "describe", "blossm"],
            `--location=${CORE_R}`,
            `--project=${CORE}`,
            "--format=json",
            `--account=${OPERATOR}`,
          ],
          [
            ...["artifacts", "repositories", "get-iam-policy", "blossm"],
            `--location=${CORE_R}`,
            `--project=${CORE}`,
            "--format=json",
            `--account=${OPERATOR}`,
          ],
        ],
      );
      // The three rows come last, in that order, and who sees to each is said.
      assert.deepEqual(
        result.rows
          .slice(-3)
          .map(({ what, capability, owner }) => [what, capability, owner]),
        [
          [REPOSITORY, "coreRegistry", "external"],
          [READS, "coreRegistryRead", "bootstrap"],
          [KEY, "nodeKey", "external"],
        ],
      );
      assert.equal(exitCode(result.rows), 3);
      assert.match(
        result.text,
        /\nPROJECT READY; EXTERNAL CONFIRMATIONS REMAIN, CORE ATTACHMENT UNPROVEN$/,
      );
      // Were every row READY, it would still not be called attached.
      const all = result.rows.map((row) => ({ ...row, status: "READY" }));
      assert.match(
        report(all, { satellite: true }),
        /\nPROJECT READY, CORE ATTACHMENT UNPROVEN$/,
      );
      assert.match(report(all), /\nREADY$/);
    });

    it("reads nothing of another project where config.yaml names no core repository, or names what is no core's", async () => {
      for (const [change, expected] of [
        [
          (config) => delete config.core.registries,
          ["MISSING", "config.yaml names none: core.registries.development"],
        ],
        [
          (config) => (config.core.registries.development = `gcr.io/${CORE}`),
          [
            "DRIFT",
            "config.yaml's core registry is not the repository blossm of another project's Artifact Registry",
          ],
        ],
        [
          (config) =>
            (config.core.registries.development = `${CORE_R}-docker.pkg.dev/${CORE}/images`),
          [
            "DRIFT",
            "config.yaml's core registry is not the repository blossm of another project's Artifact Registry",
          ],
        ],
        // This project's own registry is no core's.
        [
          (config) =>
            (config.core.registries.development = `${R}-docker.pkg.dev/${P}/blossm`),
          [
            "DRIFT",
            "config.yaml's core registry is not the repository blossm of another project's Artifact Registry",
          ],
        ],
      ]) {
        const result = await looked({
          cwd: satellite(change),
          answers: attached(),
        });
        assert.deepEqual(core(result)[REPOSITORY], expected);
        assert.deepEqual(core(result)[READS], [expected[0], NOT_READ]);
        assert.deepEqual(foreign(result), []);
        // Every read was of this project, and each said so.
        for (const args of result.ran)
          assert(
            args.includes(`--project=${P}`) || args.includes(P),
            args.join(" "),
          );
        assert.equal(exitCode(result.rows), 1);
        assert.match(result.text, /\nNOT READY$/);
      }
    });

    it("is MISSING for a repository that is plainly not there, UNKNOWN for one that could not be read, and reads no policy of either", async () => {
      const gone = await looked({ cwd: satellite(), answers: ready() });
      assert.deepEqual(core(gone)[REPOSITORY], ["MISSING", "not there"]);
      assert.equal(gone.by[REPOSITORY].actions, undefined);
      assert.deepEqual(core(gone)[READS], ["MISSING", NOT_READ]);
      assert.deepEqual(foreign(gone), [DESCRIBED]);
      for (const [answer, detail, roles] of [
        [
          denied,
          "permission denied, or the API is not enabled: roles/artifactregistry.reader would let it be read",
          ["roles/artifactregistry.reader"],
        ],
        [
          failure("SERVICE_DISABLED: Artifact Registry API is disabled"),
          "permission denied, or the API is not enabled: roles/artifactregistry.reader would let it be read",
          ["roles/artifactregistry.reader"],
        ],
        [
          Object.assign(new Error("killed"), { killed: true, stderr: LEAK }),
          "gcloud gave no answer in a minute",
        ],
        [
          failure("INTERNAL: something else"),
          // The command to run to see why, with a place for the project.
          `the read failed for another reason: run \`gcloud artifacts repositories describe blossm --location=${CORE_R} --project=<core-project> --format=json\` to see why`,
        ],
      ]) {
        const result = await looked({
          cwd: satellite(),
          answers: { ...attached(), [DESCRIBED]: answer },
        });
        assert.deepEqual(core(result)[REPOSITORY], ["UNKNOWN", detail]);
        assert.deepEqual(result.by[REPOSITORY].roles, roles);
        assert.deepEqual(core(result)[READS], ["UNKNOWN", NOT_READ]);
        assert.deepEqual(foreign(result), [DESCRIBED]);
      }
      // An answer that is not JSON at all.
      const cut = stand(attached());
      const result = await check({
        target: `${session}/event_store`,
        env: "development",
        cwd: satellite(),
        run: async (args) =>
          args.join(" ").startsWith(`${DESCRIBED} `)
            ? '{"name": "proj'
            : cut.run(args),
      });
      assert.deepEqual(
        [result.rows.at(-3).status, result.rows.at(-3).detail],
        ["UNKNOWN", "the answer was incomplete"],
      );
      assert.equal(result.rows.at(-2).status, "UNKNOWN");
    });

    it("is UNKNOWN for an answer that is not that repository's, and DRIFT only for that repository in another format", async () => {
      for (const [answer, expected] of [
        [null, ["UNKNOWN", "the answer is not in the form expected"]],
        [[repository], ["UNKNOWN", "the answer is not in the form expected"]],
        [
          { format: "DOCKER" },
          ["UNKNOWN", "the answer is not in the form expected"],
        ],
        [
          { name: repository.name },
          ["UNKNOWN", "the answer is not in the form expected"],
        ],
        [
          { ...repository, name: repository.name.replace(CORE, P) },
          ["UNKNOWN", "the answer is not this repository's"],
        ],
        [
          {
            name: repository.name.replace(CORE_R, R),
            format: "MAVEN",
          },
          ["UNKNOWN", "the answer is not this repository's"],
        ],
        [{ ...repository, format: "MAVEN" }, ["DRIFT", "not Docker"]],
      ]) {
        const result = await looked({
          cwd: satellite(),
          answers: { ...attached(), [DESCRIBED]: answer },
        });
        assert.deepEqual(core(result)[REPOSITORY], expected);
        assert.deepEqual(core(result)[READS], [expected[0], NOT_READ]);
        assert.deepEqual(foreign(result), [DESCRIBED]);
      }
    });

    it("holds the build identity to the one role, held outright, and lets every other member's bindings stand", async () => {
      const reader = grants.build.coreRepository;
      const under = {
        role: reader[0],
        members: [builder],
        condition: { title: "until", expression: "request.time < x" },
      };
      for (const [held, expected] of [
        // What a core's own setup leaves, and nothing for this network.
        [policy(writer), ["MISSING", `lacks ${reader[0]}`]],
        [policy(writer, under), ["MISSING", `lacks ${reader[0]}`]],
        [policy(writer, under, bind(builder, reader)), ["READY", ""]],
        [
          policy(
            writer,
            bind(builder, reader),
            bind("user:someone-else@example.test", ["roles/owner"]),
          ),
          ["READY", ""],
        ],
        [
          policy(bind(builder, reader), bind("allUsers", reader)),
          ["DRIFT", "its policy is open to the public"],
        ],
        [
          policy(bind(builder, [...reader, "roles/artifactregistry.writer"])),
          ["DRIFT", "the build identity holds roles/artifactregistry.writer"],
        ],
        [
          policy(bind(builder, ["roles/artifactregistry.repoAdmin"])),
          [
            "DRIFT",
            "the build identity holds roles/artifactregistry.repoAdmin",
          ],
        ],
        // A policy that says no bindings holds none, as gcloud prints one
        // nobody has been given a role in.
        [{ etag: "etag" }, ["MISSING", "lacks roles/artifactregistry.reader"]],
        [
          { bindings: [], etag: "etag" },
          ["MISSING", "lacks roles/artifactregistry.reader"],
        ],
        [
          { bindings: null, etag: "etag" },
          ["UNKNOWN", "the answer is not in the form expected"],
        ],
        [
          { bindings: [{ role: reader[0], members: builder }] },
          ["UNKNOWN", "the answer is not in the form expected"],
        ],
      ]) {
        const result = await looked({
          cwd: satellite(),
          answers: { ...attached(), [POLICIED]: held },
        });
        assert.deepEqual(core(result)[REPOSITORY], ["READY", ""]);
        assert.deepEqual(core(result)[READS], expected, JSON.stringify(held));
        assert.deepEqual(foreign(result), [DESCRIBED, POLICIED]);
      }
      // A policy that is refused, or is not found beside a repository that
      // is there, proves nothing: neither is taken for a role not held.
      for (const [answer, detail] of [
        [
          denied,
          "permission denied, or the API is not enabled: roles/artifactregistry.viewer would let it be read",
        ],
        [
          undefined,
          "its policy was not found, where nothing showed the thing missing",
        ],
      ]) {
        const result = await looked({
          cwd: satellite(),
          answers: { ...attached(), [POLICIED]: answer },
        });
        assert.deepEqual(core(result)[READS], ["UNKNOWN", detail]);
        assert.equal(exitCode(result.rows), 2);
        assert.match(result.text, /\nNOT PROVEN(\n|$)/);
      }
    });

    it("leaves the core's key to a person, and never says the core, the root or the secret it is kept under", async () => {
      const key = (config) => config.dependencies["core.test"].keys;
      for (const change of [
        (config) => delete config.dependencies,
        (config) => delete key(config).development,
        (config) => (key(config).development.root = null),
        (config) => delete key(config).development.secretName,
      ]) {
        const result = await looked({
          cwd: satellite(change),
          answers: attached(),
        });
        assert.deepEqual(core(result)[KEY], [
          "MISSING",
          "config.yaml names none: dependencies.<core-network>.keys.development",
        ]);
        assert.equal(result.by[KEY].actions, undefined);
        assert.equal(exitCode(result.rows), 1);
      }
    });

    it("refuses, with nothing read, a key that is not a root and a secret's name as text, and a core that is not a network", async () => {
      const key = (config) => config.dependencies["core.test"].keys;
      for (const [change, message] of [
        [
          (config) => (key(config).development = ROOT),
          /^config\.yaml dependencies\.<core-network>\.keys\.development must hold a root and a secretName, each text where it is given\.$/,
        ],
        [
          (config) => (key(config).development.root = 7),
          /^config\.yaml dependencies\.<core-network>\.keys\.development must hold/,
        ],
        [
          (config) => (key(config).development.secretName = [SECRET]),
          /^config\.yaml dependencies\.<core-network>\.keys\.development must hold/,
        ],
        [
          (config) => (config.core.network = "Sentinel.Test"),
          /^config\.yaml's network and its core\.network must each be a domain name in lower case/,
        ],
        [
          (config) => (config.core = "sentinel.test"),
          /^config\.yaml's network and its core\.network must each be a domain name/,
        ],
      ]) {
        const { run, ran } = stand(attached());
        await assert.rejects(
          check({
            target: `${session}/event_store`,
            env: "development",
            cwd: satellite(change),
            run,
          }),
          (error) =>
            error instanceof Refusal &&
            message.test(error.message) &&
            !/sentinel/i.test(error.message),
        );
        assert.deepEqual(ran, []);
      }
    });

    it("can read no third project, whatever names it", async () => {
      const { run, ran } = stand(attached());
      const leans = {
        env: "development",
        named: true,
        core: { location: CORE_R, project: CORE, repository: "blossm" },
        keyed: true,
      };
      const gcloud = reader({ projects: [P], satellite: leans, run });
      const describe_ = [
        ...["artifacts", "repositories", "describe", "blossm"],
        `--location=${CORE_R}`,
      ];
      await gcloud.read(describe_, CORE);
      assert.throws(
        () => gcloud.read(describe_, "example-third-development"),
        /config\.yaml does not name the project/,
      );
      assert.throws(
        () =>
          gcloud.read(
            [...describe_, "--project=example-third-development"],
            CORE,
          ),
        /That is not a read of a core's repository/,
      );
      assert.equal(ran.length, 1);
      // Nor is a reader of more than the one project and its core's.
      assert.throws(
        () => reader({ projects: [P, CORE], satellite: leans, run }),
        /A reader is of one project, and its core's/,
      );
      assert.throws(
        () => reader({ projects: [P, CORE], run }),
        /A reader is of one project, and its core's/,
      );
      assert.throws(
        () => reader({ projects: [P], run }).read(describe_, CORE),
        /config\.yaml does not name the project/,
      );
      // A line shown of the core has a place for its project, and one of
      // this project still names it.
      assert.equal(
        gcloud.shown(describe_, CORE),
        `gcloud artifacts repositories describe blossm --location=${CORE_R} --project=<core-project> --format=json`,
      );
      assert.equal(
        gcloud.shown(describe_),
        `gcloud artifacts repositories describe blossm --location=${CORE_R} --project=${P} --format=json`,
      );
    });

    // The reader itself, and not the stand-in: every read it knows of a
    // project, and every near miss of the two it makes of a core's, is
    // refused of the core's project before anything is run.
    it("reads nothing of the core's project but its repository described and that repository's policy, argument for argument", async () => {
      const ran = [];
      const gcloud = reader({
        projects: [P],
        satellite: {
          env: "development",
          named: true,
          core: { location: CORE_R, project: CORE, repository: "blossm" },
          keyed: true,
        },
        account: OPERATOR,
        run: async (args) => {
          ran.push(args);
          return "{}";
        },
      });
      const of = (verb, name = "blossm", ...rest) => [
        ...["artifacts", "repositories", verb, name],
        ...rest,
      ];
      const there = `--location=${CORE_R}`;
      // Every read in the reader's own catalog, as it would be asked of
      // this project, the two of a repository among them.
      const known = Object.keys(reads).map((key) => key.split(" "));
      assert(known.length > 20);
      for (const args of [
        ...known,
        ...known.map((args) => [...args, "blossm"]),
        ...known.map((args) => [...args, CORE]),
        ["secrets", "describe", "blossm-postgres-password"],
        ["secrets", "get-iam-policy", "blossm-postgres-password"],
        ["secrets", "versions", "list", "blossm-postgres-password"],
        ["projects", "describe", CORE],
        ["projects", "get-iam-policy", CORE],
        ["services", "list", "--enabled"],
        ["iam", "service-accounts", "describe", "blossm-build"],
        ["storage", "buckets", "describe", `gs://${CORE}-secrets`],
        ["sql", "instances", "describe", "blossm-pg"],
        of("describe"),
        of("get-iam-policy"),
        of("describe", "images", there),
        of("get-iam-policy", "images", there),
        of("describe", "blossm", `--location=${R}`),
        of("get-iam-policy", "blossm", `--location=${R}`),
        of("describe", "blossm", there, "--quiet"),
        of("get-iam-policy", "blossm", there, "--filter=bindings.role:x"),
        of("describe", "blossm", there, there),
        of("list", "blossm", there),
        ["artifacts", "repositories", "list", there],
        ["artifacts", "docker", "images", "list", "blossm", there],
        [...of("describe", "blossm"), `--location=${CORE_R} `],
        // The two it makes, with arguments run together into one.
        ...["describe", "get-iam-policy"].flatMap((verb) => [
          [`artifacts repositories ${verb} blossm ${there}`],
          ["artifacts repositories", verb, "blossm", there],
          ["artifacts", "repositories", `${verb} blossm`, there],
          ["artifacts", "repositories", verb, `blossm ${there}`],
          ["artifacts", `repositories ${verb}`, `blossm ${there}`],
        ]),
      ]) {
        assert.throws(
          () => gcloud.read(args, CORE),
          /is not a read|That is not a read of a core's repository|is of another project/,
          args.join(" "),
        );
        assert.throws(() => gcloud.shown(args, CORE), Error, args.join(" "));
      }
      assert.deepEqual(ran, []);
      assert.deepEqual(gcloud.issued, []);
      // The two it makes, and nothing added to them but the project, the
      // format and the account.
      for (const verb of ["describe", "get-iam-policy"])
        await gcloud.read(of(verb, "blossm", there), CORE);
      assert.deepEqual(
        ran,
        ["describe", "get-iam-policy"].map((verb) => [
          ...of(verb, "blossm", there),
          `--project=${CORE}`,
          "--format=json",
          `--account=${OPERATOR}`,
        ]),
      );
      // Asked again, each is answered from what was read, and arguments
      // run together are still refused: they share nothing with the two.
      await gcloud.read(of("describe", "blossm", there), CORE);
      assert.throws(() =>
        gcloud.read(
          ["artifacts", "repositories", `describe blossm`, there],
          CORE,
        ),
      );
      assert.equal(ran.length, 2);
      // This project's own reads are as they were.
      await gcloud.read(["secrets", "describe", "blossm-postgres-password"]);
      assert.equal(ran.length, 3);
      assert(ran[2].includes(`--project=${P}`));
    });

    // Dia is its own core: config.yaml has no `core`, names no dependency
    // Nothing of this part is said or read.
    it("says and reads nothing of a core for a network that is its own, and leaves Dia's result as it was", async () => {
      // Dia's public config.yaml has no profile for project setup: the
      // fixture with that taken out is its shape exactly, key for key.
      const cwd = workspace(
        (config) => delete config.vendors.cloud.gcp.projectSetup,
      );
      const config = yaml.parse(
        fs.readFileSync(path.join(cwd, "config.yaml"), "utf8"),
      );
      assert.deepEqual(Object.keys(config), [
        ...["network", "blockSchedule", "environmentPrefixes"],
        ...["vendors", "defaults", "defaultEnv"],
      ]);
      assert.deepEqual(Object.keys(config.vendors), [
        "cloud",
        "eventStore",
        "viewStore",
      ]);
      assert.deepEqual(Object.keys(config.vendors.cloud.gcp), [
        ...["projects", "computeUrlIds", "dnsZones", "registries"],
        ...["buildServiceAccounts", "ingress"],
        ...["maxInstances", "minInstances", "cpu", "secretsBuckets"],
        ...["rolesBuckets", "defaults"],
      ]);
      const answers = ready();
      const result = await checked(`${session}/event_store`, {
        answers,
        cwd,
        account: OPERATOR,
      });
      // The whole report, as it was before a satellite had rows of its own.
      assert.equal(result.text, DIA_REPORT);
      assert.equal(result.satellite, false);
      for (const what of [REPOSITORY, READS, KEY, "core registry"])
        assert(!(what in result.by), what);
      assert(
        !result.rows.some(({ id, capability }) =>
          /^satellite:|^coreRegistry|^nodeKey$/.test(`${id} ${capability}`),
        ),
      );
      // Every read is of the one project, and is one of the table's.
      for (const args of result.ran) {
        assert(
          !args.join(" ").includes("artifacts repositories") ||
            args.includes(`--project=${P}`),
        );
        assert(args.includes(`--project=${P}`) || args.includes(P));
      }
      assert.equal(result.ran.length, Object.keys(answers).length);
      assert.equal(exitCode(result.rows), 3);
      assert.equal(
        result.text.split("\n").at(-1),
        "PROJECT READY; EXTERNAL CONFIRMATIONS REMAIN",
      );
    });

    it("lets out nothing of the core, the key or an account in anything it says", () => {
      const everything = said.join("\n");
      assert(everything.includes(REPOSITORY) && everything.includes(KEY));
      for (const never of [
        CORE,
        `${CORE_R}-docker`,
        "docker.pkg.dev",
        "core.test",
        ROOT,
        SECRET,
        OPERATOR,
        "serviceAccount:",
        "user:",
        "someone-else",
        ...LEAK.split(" "),
        '"bindings"',
        '"etag"',
        BILLING,
        PARENT,
      ])
        assert(!everything.includes(never), never);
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
    it("a config.yaml or a procedure that says something malformed", async () => {
      for (const change of [
        (gcp) => (gcp.maxInstances.development = 0),
        (gcp) => (gcp.cpu.development = 3),
        (gcp) => (gcp.vpcConnectors = { development: null }),
        (gcp, config) => (config.vendors.cache = { redis: {} }),
      ]) {
        const cwd = workspace((config) =>
          change(config.vendors.cloud.gcp, config),
        );
        const { run, ran } = stand(ready());
        await assert.rejects(
          check({
            target: `${session}/event_store`,
            env: "development",
            cwd,
            run,
          }),
          (error) =>
            error instanceof Refusal &&
            /vendors\.cloud\.gcp/.test(error.message),
        );
        assert.deepEqual(ran, []);
      }
      // A procedure the one named calls, not only the one named.
      const cwd = workspace((config, dir) =>
        fs.writeFileSync(
          path.join(dir, session, "commands/start/blossm.yaml"),
          "name: start\ndomain: session\nservice: core\nprocedure: command\nvpcEgress:\n  development: nonsense\n",
        ),
      );
      const { run, ran } = stand(gateway());
      await assert.rejects(
        check({
          target: `${session}/command_gateway`,
          env: "development",
          cwd,
          run,
        }),
        Refusal,
      );
      assert.deepEqual(ran, []);
    });
    it("no procedure, or a path that holds none", async () => {
      await refused({}, /--for/);
      await refused({ target: "services/nowhere" }, /no blossm\.yaml/);
    });
  });

  // The rows setup makes its changes by are the rows check reads by: one
  // rule, said once, in the contract.
  describe("the zone and the keys procedures share by name", () => {
    const target = `${session}/command_gateway`;
    const other = "user:someone-else@example.com";

    it("are READY in a project made by hand, with more in it than is asked for", async () => {
      const answers = gateway();
      // Others hold what they hold on the zone, the build identity holds
      // its role beside one under a condition, and a description, name
      // servers and versions are the zone's and the key's own.
      answers[ZONE_POLICY] = {
        version: 3,
        etag: "BwXyz=",
        bindings: [
          { role: "roles/owner", members: [other] },
          {
            role: "roles/dns.admin",
            members: [builder],
            condition: { title: "t", expression: "true" },
          },
          { role: "roles/dns.admin", members: [other, builder] },
        ],
      };
      Object.assign(answers[ZONE], {
        description: "made by hand",
        nameServers: ["ns-cloud-a1.googledomains.com."],
        dnssecConfig: { state: "on", nonExistence: "nsec3", kind: "x" },
      });
      Object.assign(answers[ACCESS], {
        primary: { state: "ENABLED" },
        labels: { made: "by-hand" },
      });
      Object.assign(answers[JWT], { createTime: "2026-01-01T00:00:00Z" });
      const { by } = await checked(target, { answers });
      for (const what of [
        "DNS zone example-development",
        "build identity administers the zone",
        "key ring jwt",
        "key jwt/access",
      ])
        assert.deepEqual([by[what].status, by[what].detail], ["READY", ""]);
    });

    it("are held to what setup would make, and never called DRIFT for what an answer leaves unsaid", async () => {
      for (const [line, change, what, status, detail] of [
        [
          ZONE,
          (zone) => (zone.visibility = "private"),
          "DNS zone example-development",
          "DRIFT",
          "not public",
        ],
        [
          ZONE,
          (zone) => (zone.dnssecConfig.state = "off"),
          "DNS zone example-development",
          "DRIFT",
          "DNSSEC is not on",
        ],
        [
          ZONE,
          (zone) => delete zone.dnssecConfig,
          "DNS zone example-development",
          "UNKNOWN",
          "the answer does not say its DNSSEC state",
        ],
        [
          ZONE_POLICY,
          (policy) =>
            policy.bindings.push({
              role: "roles/dns.reader",
              members: ["allUsers"],
            }),
          "build identity administers the zone",
          "DRIFT",
          "its policy is open to the public",
        ],
        [
          ZONE_POLICY,
          (policy) =>
            policy.bindings.push({
              role: "roles/dns.peer",
              members: [builder],
            }),
          "build identity administers the zone",
          "DRIFT",
          "the build identity holds roles/dns.peer",
        ],
        [
          ZONE_POLICY,
          (policy) => (policy.bindings = []),
          "build identity administers the zone",
          "MISSING",
          "lacks roles/dns.admin",
        ],
        [
          ZONE_POLICY,
          (policy) => (policy.bindings = "all"),
          "build identity administers the zone",
          "UNKNOWN",
          "the answer is not in the form expected",
        ],
        [
          JWT,
          (ring) =>
            (ring.name = "projects/another/locations/global/keyRings/jwt"),
          "key ring jwt",
          "DRIFT",
          "not this project's key ring",
        ],
        [
          ACCESS,
          (key) => delete key.versionTemplate,
          "key jwt/access",
          "UNKNOWN",
          "the answer does not say its algorithm",
        ],
      ]) {
        const answers = structuredClone(gateway());
        change(answers[line]);
        const { by } = await checked(target, { answers });
        assert.deepEqual([by[what].status, by[what].detail], [status, detail]);
      }
      // A zone that is not there is MISSING, and its policy is not read.
      const { [ZONE]: gone, [ZONE_POLICY]: unread, ...answers } = gateway();
      const { by, ran } = await checked(target, { answers });
      assert.equal(by["DNS zone example-development"].status, "MISSING");
      assert.equal(by["build identity administers the zone"].status, "MISSING");
      assert(
        !ran.some(
          (args) =>
            args.includes("managed-zones") && args.includes("get-iam-policy"),
        ),
      );
      assert(gone && unread);
    });

    it("are reported in one order, the zone first and each ring with its keys after it, however they are declared", async () => {
      const declared = [
        { ring: "zeta", name: "b", use: "sign" },
        { ring: "jwt", name: "challenge", use: "verify" },
        { ring: "audit", name: "z", location: "us-east1", use: "sign" },
        { ring: "zeta", name: "a", use: "verify" },
        { ring: "audit", name: "a", location: "europe-west1", use: "sign" },
        { ring: "jwt", name: "access", use: "sign" },
      ];
      const ORDER = [
        "DNS zone example-development",
        "build identity administers the zone",
        "key ring audit in europe-west1",
        "key audit/a in europe-west1",
        "key ring jwt",
        "key jwt/access",
        "key jwt/challenge",
        "key ring zeta",
        "key zeta/a",
        "key zeta/b",
        "key ring audit in us-east1",
        "key audit/z in us-east1",
      ];
      const reads = [];
      for (const [keys, where] of [
        [declared, "commands/start"],
        [[...declared].reverse(), "commands/start"],
        // Declared by the gateway, which is checked for before its command.
        [[...declared].reverse(), "command_gateway"],
      ]) {
        const cwd = workspace((config, dir) => {
          const start = path.join(dir, session, "commands/start/blossm.yaml");
          const file = path.join(dir, session, where, "blossm.yaml");
          const said = yaml.parse(fs.readFileSync(start, "utf8"));
          delete said.keys;
          fs.writeFileSync(start, yaml.stringify(said));
          fs.writeFileSync(
            file,
            yaml.stringify({
              ...yaml.parse(fs.readFileSync(file, "utf8")),
              keys,
            }),
          );
        });
        const { rows, ran } = await checked(target, {
          answers: gateway(),
          cwd,
        });
        assert.deepEqual(
          rows.map(({ what }) => what).filter((what) => ORDER.includes(what)),
          ORDER,
        );
        // Together, with no row of another kind among them.
        const at = rows.findIndex(({ what }) => what == ORDER[0]);
        assert.deepEqual(
          rows.slice(at, at + ORDER.length).map(({ what }) => what),
          ORDER,
        );
        reads.push(
          ran
            .map((args) => args.join(" "))
            .filter((line) =>
              /^(dns managed-zones|kms (keyrings|keys)) /.test(line),
            )
            .filter((line) => !line.includes("secrets-bucket")),
        );
      }
      // The same reads, in the same order.
      assert.deepEqual(reads[1], reads[0]);
      assert.deepEqual(reads[2], reads[0]);
      assert(reads[0].length >= 4);
    });

    it("are refused, with nothing read, where config.yaml names no zone or a procedure declares a key that is none", async () => {
      for (const [change, message] of [
        [
          (config) => delete config.vendors.cloud.gcp.dnsZones,
          /^config\.yaml vendors\.cloud\.gcp\.dnsZones\.development must name the Cloud DNS zone of development\.example\.network: /,
        ],
        [
          (config) =>
            (config.vendors.cloud.gcp.dnsZones.development = "Not_A_Zone"),
          /^config\.yaml vendors\.cloud\.gcp\.dnsZones\.development must name the Cloud DNS zone of /,
        ],
        [
          (config) => (config.vendors.cloud.gcp.dnsZone = "legacy-zone"),
          /^config\.yaml vendors\.cloud\.gcp\.dnsZone must be replaced with vendors\.cloud\.gcp\.dnsZones\.<env>\.$/,
        ],
        [
          (config, dir) => {
            const file = path.join(dir, session, "commands/start/blossm.yaml");
            fs.writeFileSync(
              file,
              fs
                .readFileSync(file, "utf8")
                .replace("use: sign", "use: Not_A_Use"),
            );
          },
          new RegExp(
            `^${session}/commands/start: keys\\[0\\]\\.use must be one of sign, verify, encrypt, decrypt\\.$`,
          ),
        ],
      ]) {
        const { run, ran } = stand(gateway());
        await assert.rejects(
          check({ target, env: "development", cwd: workspace(change), run }),
          (error) =>
            error instanceof Refusal &&
            message.test(error.message) &&
            !/Not_A/.test(error.message),
        );
        assert.deepEqual(ran, []);
      }
      // A procedure with no gateway among those it calls needs no zone.
      const cwd = workspace(
        (config) => delete config.vendors.cloud.gcp.dnsZones,
      );
      const { by } = await checked(`${session}/event_store`, { cwd });
      assert(!Object.keys(by).some((what) => what.startsWith("DNS zone")));
    });
  });

  describe("the procedures a deployment calls", () => {
    it("are checked for with the one named, each row once", async () => {
      const result = await checked(`${session}/command_gateway`, {
        answers: gateway(),
        account: OPERATOR,
      });
      const whats = result.rows.map(({ what }) => what);
      assert.deepEqual(whats, [...new Set(whats)]);
      // A key the command declares, missing, fails the gateway's check.
      const { [ACCESS]: gone, ...answers } = gateway();
      const without = await checked(`${session}/command_gateway`, { answers });
      assert.equal(without.by["key jwt/access"].status, "MISSING");
      assert.equal(exitCode(without.rows), 1);
      assert(gone);
    });

    it("are MISSING where the workspace does not hold one", async () => {
      const cwd = workspace((config, dir) =>
        fs.renameSync(
          path.join(dir, session, "commands/start/blossm.yaml"),
          path.join(dir, session, "commands/start/elsewhere.yaml"),
        ),
      );
      const { by, rows } = await checked(`${session}/command_gateway`, {
        cwd,
        answers: gateway(),
        account: OPERATOR,
      });
      assert.deepEqual(
        [by["procedures it calls"].status, by["procedures it calls"].detail],
        ["MISSING", "not in this workspace: command start session core"],
      );
      assert.equal(exitCode(rows), 1);
    });
  });

  describe("why a read gave no answer", () => {
    const told = (line, stderr, target = `${session}/event_store`) =>
      checked(target, {
        answers: { ...gateway(), [line]: failure(stderr) },
      });
    it("is a limit on asking, and nothing else, when the words are of a quota", async () => {
      // As Resource Manager says it of the project gcloud charges by default.
      const limited =
        "RESOURCE_EXHAUSTED: Quota exceeded for quota metric 'Read requests' and limit 'Read requests per minute' of service 'cloudresourcemanager.googleapis.com' for consumer 'project_number:1'. reason: RATE_LIMIT_EXCEEDED. Permission to retry is not denied";
      const { by, rows, text } = await told(DESCRIBE, limited);
      assert.deepEqual(
        [by[`project ${P}`].status, by[`project ${P}`].detail],
        ["UNKNOWN", "rate limited: run it again in a minute"],
      );
      assert(!rows.some(({ status }) => status == "MISSING"));
      assert(!text.includes("To read what was refused"));
      for (const stderr of ["RATE_LIMIT_EXCEEDED", "Quota exceeded for it"])
        assert.equal(
          (await told(POLICY, stderr)).by["build identity's project roles"]
            .detail,
          "rate limited: run it again in a minute",
        );
    });

    it("charges Resource Manager's reads, and the quota's, to the project itself", async () => {
      const { issued } = await checked(`${session}/command_gateway`, {
        answers: gateway(),
      });
      const lines = issued.map((args) => args.join(" "));
      const charged = lines.filter((line) =>
        line.includes("--billing-project"),
      );
      assert.deepEqual(charged.sort(), [
        `${QUOTA} --format=json`,
        `${DESCRIBE} --format=json`,
        `${POLICY} --format=json`,
        `${ORG} --format=json`,
      ]);
      // What a row tells a person to run is what was run.
      const { by } = await told(DESCRIBE, "INTERNAL: something else");
      assert.match(
        by[`project ${P}`].detail,
        /run `gcloud projects describe example-network-development --billing-project=example-network-development --format=json` to see why$/,
      );
    });

    it("is a gcloud without the command, said as that", async () => {
      const { by } = await told(
        QUOTA,
        "Invalid choice: 'quotas'. This command is available in one or more alternate release tracks. Try: gcloud beta quotas",
      );
      assert.deepEqual(
        [by["Cloud Run CPU quota"].status, by["Cloud Run CPU quota"].detail],
        ["UNKNOWN", "this gcloud has no such command: update gcloud"],
      );
      assert.equal(reads["quotas info list"], undefined);
    });

    it("names, for a read that was refused, the role that would let it be made", async () => {
      const answers = gateway();
      const refuse = [
        `artifacts repositories get-iam-policy blossm --location=${R} --project=${P}`,
        `storage buckets get-iam-policy gs://${P}-secrets --project=${P}`,
        `sql instances describe blossm-pg --project=${P}`,
        POLICY,
        VERIFIED,
      ];
      for (const line of refuse) answers[line] = denied;
      const { by, text } = await checked(`${session}/command_gateway`, {
        answers,
      });
      for (const [what, detail] of [
        [
          "build identity writes to the registry",
          "roles/artifactregistry.viewer would let it be read",
        ],
        [
          "build identity on the secrets bucket",
          "roles/iam.securityReviewer would let it be read",
        ],
        [
          "Cloud SQL instance blossm-pg",
          "roles/cloudsql.viewer would let it be read",
        ],
        // Charged to the project, which takes leave of its own.
        [
          "build identity's project roles",
          "roles/browser and roles/serviceusage.serviceUsageConsumer would let it be read",
        ],
      ])
        assert.equal(
          by[what].detail,
          `permission denied, or the API is not enabled: ${detail}`,
          what,
        );
      assert.equal(
        by["domain verification"].detail,
        "permission denied, or the API is not enabled: roles/run.viewer would let it be read",
      );
      assert.match(
        text,
        /\nNOT PROVEN\nTo read what was refused: roles\/browser, roles\/serviceusage\.serviceUsageConsumer, roles\/artifactregistry\.viewer, roles\/iam\.securityReviewer, roles\/run\.viewer, roles\/cloudsql\.viewer$/,
      );
      // Nothing is listed when nothing was refused.
      const whole = await checked(`${session}/command_gateway`, {
        answers: gateway(),
      });
      assert(!whole.text.includes("To read what was refused"));
    });

    it("asks for the Cloud Quotas API and for leave to read it", () => {
      assert(apis.baseline.includes("cloudquotas.googleapis.com"));
      assert(grants.operator.project.includes("roles/cloudquotas.viewer"));
    });
  });

  describe("the region's CPU quota", () => {
    const quotaOf = (answer, target = `${session}/event_store`, cwd = dia) =>
      checked(target, {
        cwd,
        answers: { ...gateway(), [QUOTA]: answer },
      }).then(({ by }) => [
        by["Cloud Run CPU quota"].status,
        by["Cloud Run CPU quota"].detail,
      ]);
    it("is MISSING over the limit, and a person's to confirm within it, since the read gives no use", async () => {
      assert.deepEqual(await quotaOf(quota("1000")), [
        "EXTERNAL",
        "1 service counts 1000 thousandths of a CPU in us-east1, of a limit of 1000: confirm that what is already in use leaves room",
      ]);
      assert.deepEqual(await quotaOf(quota("999")), [
        "MISSING",
        "1 service counts 1000 thousandths of a CPU in us-east1, over the limit of 999: lower maxInstances.development or ask Google to raise the quota",
      ]);
      // Counted over every service of the closure, at config.yaml's size.
      const cwd = workspace((config) => {
        config.vendors.cloud.gcp.maxInstances.development = 4;
        config.vendors.cloud.gcp.cpu.development = 2;
      });
      const gatewayOf = (value) =>
        quotaOf(quota(value), `${session}/command_gateway`, cwd);
      assert.equal((await gatewayOf("24000"))[0], "EXTERNAL");
      assert.match(
        (await gatewayOf("23999"))[1],
        /^3 services count 24000 thousandths/,
      );
      // No limit at all, and either shape the list is printed in.
      assert.equal((await quotaOf(quota("-1")))[0], "READY");
      assert.equal(
        (await quotaOf({ quotaInfos: quota("1000") }))[0],
        "EXTERNAL",
      );
      const [{ dimensionsInfos, ...rest }] = quota("1000").slice(1);
      assert.equal(
        (await quotaOf([{ ...rest, dimensionsInfo: dimensionsInfos }]))[0],
        "EXTERNAL",
      );
    });
    it("is UNKNOWN when the read is refused or names no limit for the region", async () => {
      assert.equal((await quotaOf(denied))[0], "UNKNOWN");
      assert.deepEqual(await quotaOf(quota("1000", "europe-west1")), [
        "UNKNOWN",
        "the read names no CPU limit for us-east1",
      ]);
      assert.equal((await quotaOf([]))[0], "UNKNOWN");
    });
    it("is a person's to confirm only where config.yaml sets no bound", async () => {
      const cwd = workspace(
        (config) => delete config.vendors.cloud.gcp.maxInstances,
      );
      const { by, issued } = await checked(`${session}/event_store`, { cwd });
      assert.equal(by["Cloud Run CPU quota"].status, "EXTERNAL");
      assert(!issued.flat().includes("quotas"));
    });
  });

  describe("Google's service agents", () => {
    const agent = (name) => `serviceAccount:${serviceAgents[name].member(N)}`;
    const agents = (target, change) => {
      const answers = gateway();
      answers[POLICY].bindings = change(answers[POLICY].bindings);
      return checked(target, { answers }).then(({ by, rows }) => ({
        by,
        rows,
        of: (name) => by[`Google's service agent for ${name}`],
      }));
    };
    const without = (name) => (bindings) =>
      bindings.filter(({ members }) => !members.includes(agent(name)));

    it("are asked for only where a procedure checked for relies on one", async () => {
      // An event store is pushed nothing, so Pub/Sub's is not looked for.
      const store = await agents(`${session}/event_store`, without("pubsub"));
      assert.equal(store.of("pubsub"), undefined);
      assert.equal(store.of("tasks").status, "READY");
      // A gateway has no queue. The command it routes to has.
      const cwd = workspace((config, dir) =>
        fs.writeFileSync(
          path.join(dir, session, "command_gateway/blossm.yaml"),
          "domain: session\nservice: core\nprocedure: command-gateway\nruntimeServiceAccounts:\n  development: gateway@example-network-development.iam.gserviceaccount.com\n",
        ),
      );
      const { by } = await checked(`${session}/command_gateway`, {
        cwd,
        answers: gateway(),
      });
      assert.equal(by["Google's service agent for tasks"], undefined);
      assert.equal(by["Google's service agent for run"].status, "READY");
    });

    it("are a person's to wait for when not made yet, and MISSING when made without the role", async () => {
      const fresh = await agents(`${session}/event_store`, without("tasks"));
      assert.equal(fresh.of("tasks").status, "EXTERNAL");
      assert.match(fresh.of("tasks").detail, /^not made yet/);
      assert(!fresh.rows.some(({ status }) => status == "MISSING"));

      const stripped = await agents(`${session}/event_store`, (bindings) => [
        ...without("tasks")(bindings),
        { role: "roles/logging.logWriter", members: [agent("tasks")] },
      ]);
      assert.deepEqual(
        [stripped.of("tasks").status, stripped.of("tasks").detail],
        ["MISSING", "without its default role roles/cloudtasks.serviceAgent"],
      );
    });
  });

  describe("what the person deploying holds to store a secret", () => {
    it("is MISSING without leave on the secrets bucket or its key ring", async () => {
      const answers = ready();
      answers[
        `storage buckets get-iam-policy gs://${P}-secrets --project=${P}`
      ] = policy(bind(builder, grants.build.secretsBucket));
      answers[RING] = policy(
        bind(`user:${OPERATOR}`, ["roles/cloudkms.cryptoKeyEncrypter"]),
      );
      const { by } = await checked(`${session}/event_store`, {
        answers,
        account: OPERATOR,
      });
      assert.deepEqual(
        [
          by["operator stores a secret"].status,
          by["operator stores a secret"].detail,
        ],
        ["MISSING", "lacks roles/storage.objectAdmin"],
      );
      assert.deepEqual(
        [
          by["operator makes and uses a secret's key"].status,
          by["operator makes and uses a secret's key"].detail,
        ],
        ["MISSING", "lacks roles/cloudkms.admin"],
      );
    });
  });

  it("asks of the build identity leave over queues, and not over tasks", async () => {
    const roles = [
      "roles/logging.logWriter",
      "roles/run.admin",
      "roles/cloudtasks.queueAdmin",
      "roles/pubsub.admin",
      "roles/cloudscheduler.admin",
      "roles/cloudkms.admin",
    ];
    const answers = ready();
    answers[POLICY] = policy(
      answers[POLICY].bindings.filter(
        ({ members, condition }) => condition || !members.includes(builder),
      ),
      bind(builder, roles),
    );
    const held = await checked(`${session}/event_store`, { answers });
    assert.equal(held.by["build identity's project roles"].status, "READY");
    // Leave to deploy without leave to say who may call is not enough.
    answers[POLICY] = policy(
      answers[POLICY].bindings.filter(({ role }) => role != "roles/run.admin"),
    );
    const lacking = await checked(`${session}/event_store`, { answers });
    assert.equal(
      lacking.by["build identity's project roles"].detail,
      "lacks roles/run.admin",
    );
    // And a role it is not to hold conflicts, whatever else it lacks.
    answers[POLICY].bindings.push(...bind(builder, ["roles/run.developer"]));
    const other = await checked(`${session}/event_store`, { answers });
    assert.deepEqual(
      [
        other.by["build identity's project roles"].status,
        other.by["build identity's project roles"].detail,
      ],
      ["DRIFT", "holds roles/run.developer"],
    );
  });

  describe("what every project holds after the baseline", () => {
    const store = `${session}/event_store`;
    const SOURCE = `storage buckets describe gs://${P}_cloudbuild --raw --project=${P}`;
    const HELD = `storage buckets get-iam-policy gs://${P}_cloudbuild --project=${P}`;
    const BUILD = `iam service-accounts describe blossm-build@${P}.iam.gserviceaccount.com --project=${P}`;
    const ACTS = `iam service-accounts get-iam-policy blossm-build@${P}.iam.gserviceaccount.com --project=${P}`;
    const PUSHED = `iam service-accounts get-iam-policy cloud-run-pubsub-invoker@${P}.iam.gserviceaccount.com --project=${P}`;
    const KEPT = `kms keyrings describe secrets-bucket --location=global --project=${P}`;
    const WRITES = `artifacts repositories get-iam-policy blossm --location=${R} --project=${P}`;
    const changed = async (line, change, options = {}) => {
      const answers = ready();
      answers[line] = change(structuredClone(answers[line]));
      return checked(store, { answers, account: OPERATOR, ...options });
    };
    const said = ({ by }, what) => [by[what].status, by[what].detail];

    it("is DRIFT for a bucket that is another project's, and UNKNOWN for one the answer does not say is anyone's", async () => {
      const source = `source bucket ${P}_cloudbuild`;
      assert.deepEqual(
        said(
          await changed(SOURCE, (found) => ({
            ...found,
            projectNumber: "210987654321",
          })),
          source,
        ),
        ["DRIFT", "not this project's"],
      );
      // One that does not say whose it is is not taken for this project's,
      // and not for another's.
      for (const change of [
        ({ projectNumber, ...found }) => found,
        ({ projectNumber, ...found }) => ({ ...found, project_number: N }),
      ]) {
        const unsaid = await changed(SOURCE, change);
        assert.deepEqual(said(unsaid, source), [
          "UNKNOWN",
          "the answer does not say whose project it is in",
        ]);
        assert.equal(exitCode(unsaid.rows), 2);
      }
      // A number that is not text.
      assert.equal(
        said(
          await changed(SOURCE, (found) => ({
            ...found,
            projectNumber: Number(N),
          })),
          source,
        )[0],
        "READY",
      );
      // It is asked for as the API has it.
      const { ran } = await changed(SOURCE, (found) => found);
      const described = ran.filter(
        (args) => args.slice(0, 3).join(" ") == "storage buckets describe",
      );
      assert.equal(described.length, 3);
      for (const args of described) assert(args.includes("--raw"));
      // Against the number the project's own read gave, and not config.yaml's.
      const other = await changed(DESCRIBE, (found) => ({
        ...found,
        projectNumber: "210987654321",
      }));
      assert.equal(other.by[source].detail, "not this project's");
      const unread = await changed(DESCRIBE, () => denied);
      assert.deepEqual(said(unread, source), [
        "UNKNOWN",
        "the project's number could not be read",
      ]);
    });

    // With an API off, as the read of the project's APIs says: nothing of
    // it is asked for, the thing is still to make, and what is held on it
    // is not held.
    for (const [api, things, held] of [
      [
        "iam.googleapis.com",
        ["build identity", "push identity"],
        // The operator acts as the build identity through the project's
        // policy here, whatever the identity's own would say.
        ["build identity acts as the push identity"],
      ],
      [
        "storage.googleapis.com",
        [
          `source bucket ${P}_cloudbuild`,
          `secrets bucket ${P}-secrets`,
          `roles bucket ${P}-roles`,
        ],
        [
          "build identity on the source bucket",
          "build identity on the secrets bucket",
          "build identity on the roles bucket",
          "operator uploads a build's source",
          "operator stores a secret",
        ],
      ],
      [
        "cloudkms.googleapis.com",
        ["key ring secrets-bucket"],
        ["operator makes and uses a secret's key"],
      ],
    ])
      it(`reads nothing of ${api} while it is off, and takes its things as still to make`, async () => {
        const answers = ready();
        answers[SERVICES] = answers[SERVICES].filter(
          ({ config }) => config.name != api,
        );
        // Whatever would be asked of it is refused, as an API that is off
        // refuses.
        const words = {
          "iam.googleapis.com": "iam service-accounts ",
          "storage.googleapis.com": "storage buckets ",
          "cloudkms.googleapis.com": "kms keyrings ",
        }[api];
        for (const line of Object.keys(answers))
          if (line.startsWith(words)) answers[line] = denied;
        const result = await checked(store, { answers, account: OPERATOR });
        const asked = result.ran.map((args) => args.join(" "));
        assert(!asked.some((line) => line.startsWith(words)), api);
        for (const what of things)
          assert.deepEqual(
            [result.by[what].status, result.by[what].detail],
            ["MISSING", `not read: ${api} is not enabled`],
            what,
          );
        for (const what of held) {
          assert.equal(result.by[what].status, "MISSING", what);
          assert.match(result.by[what].detail, /^lacks roles\//, what);
        }
        // The other two are read as ever.
        for (const [other, row] of [
          ["iam.googleapis.com", "build identity"],
          ["storage.googleapis.com", `roles bucket ${P}-roles`],
          ["cloudkms.googleapis.com", "key ring secrets-bucket"],
        ])
          if (other != api) assert.equal(result.by[row].status, "READY", row);
        assert.equal(result.by.APIs.detail, `not enabled: ${api}`);
        // None of it is UNKNOWN on that API's account, and it is exit 1.
        assert(
          ![...things, ...held].some(
            (what) => result.by[what].status == "UNKNOWN",
          ),
        );
      });

    it("reads them all the same while the read of the project's APIs proves nothing", async () => {
      const result = await checked(store, {
        answers: { ...ready(), [SERVICES]: denied },
        account: OPERATOR,
      });
      assert.equal(result.by.APIs.status, "UNKNOWN");
      for (const what of [
        "build identity",
        `source bucket ${P}_cloudbuild`,
        "key ring secrets-bucket",
        "operator stores a secret",
      ])
        assert.equal(result.by[what].status, "READY", what);
    });

    it("shows no address in a command it gives to run, where the address is the argument or inside a flag", () => {
      const { shown } = reader({ projects: [P], run: async () => "{}" });
      assert.equal(
        shown([
          "iam",
          "service-accounts",
          "describe",
          `blossm-build@${P}.iam.gserviceaccount.com`,
        ]),
        `gcloud iam service-accounts describe <address> --project=${P} --format=json`,
      );
      assert.equal(
        shown([
          "iam",
          "service-accounts",
          "describe",
          "--filter=email=private-sentinel@example.test",
        ]),
        `gcloud iam service-accounts describe --filter=email=<address> --project=${P} --format=json`,
      );
      assert.equal(
        shown([
          "iam",
          "service-accounts",
          "get-iam-policy",
          "--member=user:private-sentinel@example.test,serviceAccount:other@example.test",
        ]),
        `gcloud iam service-accounts get-iam-policy --member=user:<address>,serviceAccount:<address> --project=${P} --format=json`,
      );
      // What is no address is as it was.
      assert.equal(
        shown(["storage", "buckets", "describe", `gs://${P}-roles`, "--raw"]),
        `gcloud storage buckets describe gs://${P}-roles --raw --project=${P} --format=json`,
      );
    });

    it("is DRIFT for an identity that is another project's or disabled, and for a key ring that is not this project's", async () => {
      const build = await changed(BUILD, (found) => ({
        ...found,
        projectId: "another-project",
      }));
      assert.deepEqual(said(build, "build identity"), [
        "DRIFT",
        "of another project",
      ]);
      // One the answer does not say is anyone's is not taken for this
      // project's, nor for another's, disabled or not.
      const PUSH = `iam service-accounts describe cloud-run-pubsub-invoker@${P}.iam.gserviceaccount.com --project=${P}`;
      for (const [line, what] of [
        [BUILD, "build identity"],
        [PUSH, "push identity"],
      ]) {
        for (const change of [
          ({ projectId, ...found }) => found,
          (found) => ({ ...found, projectId: null }),
          ({ projectId, ...found }) => ({ ...found, disabled: true }),
        ]) {
          const unsaid = await changed(line, change);
          assert.deepEqual(
            said(unsaid, what),
            ["UNKNOWN", "the answer does not say whose project it is in"],
            what,
          );
          assert.equal(exitCode(unsaid.rows), 2);
        }
        assert.deepEqual(
          said(
            await changed(line, (found) => ({
              ...found,
              projectId: "another-project",
            })),
            what,
          ),
          ["DRIFT", "of another project"],
        );
      }
      const off = await changed(BUILD, (found) => ({
        ...found,
        disabled: true,
      }));
      assert.deepEqual(said(off, "build identity"), ["DRIFT", "disabled"]);
      // What it is shown as is of no account.
      const shown = await changed(BUILD, (found) => ({
        ...found,
        displayName: "Another name",
      }));
      assert.equal(shown.by["build identity"].status, "READY");
      for (const name of [
        "projects/another-project/locations/global/keyRings/secrets-bucket",
        `projects/${P}/locations/us/keyRings/secrets-bucket`,
        `projects/${P}/locations/global/keyRings/secrets`,
        undefined,
      ])
        assert.deepEqual(
          said(
            await changed(KEPT, () => ({ name })),
            "key ring secrets-bucket",
          ),
          ["DRIFT", "not this project's key ring"],
        );
    });

    it("is DRIFT for a policy of one of its things that is open to everyone, on every row that reads it", async () => {
      for (const everyone of ["allUsers", "allAuthenticatedUsers"])
        for (const [line, rows] of [
          [
            HELD,
            [
              "build identity on the source bucket",
              "operator uploads a build's source",
            ],
          ],
          [RING, ["operator makes and uses a secret's key"]],
          [ACTS, ["operator acts as the build identity"]],
          [PUSHED, ["build identity acts as the push identity"]],
          [WRITES, ["build identity writes to the registry"]],
        ]) {
          const result = await changed(line, (found) => ({
            bindings: [
              ...(found.bindings ?? []),
              {
                role: "roles/viewer",
                members: ["user:a@example.test", everyone],
              },
            ],
          }));
          for (const what of rows)
            assert.deepEqual(
              said(result, what),
              ["DRIFT", "its policy is open to the public"],
              `${line} ${what}`,
            );
          assert(!result.text.includes(everyone));
          assert.equal(exitCode(result.rows), 1);
        }
      // Another's binding that is no one's business here is left alone.
      const others = await changed(HELD, (found) => ({
        bindings: [
          ...found.bindings,
          { role: "roles/storage.admin", members: ["user:a@example.test"] },
          {
            role: "roles/storage.legacyBucketOwner",
            members: [`projectOwner:${P}`],
          },
        ],
      }));
      assert.equal(
        others.by["build identity on the source bucket"].status,
        "READY",
      );
    });

    it("is DRIFT for a role the build identity holds where it is to hold another, under a condition or not", async () => {
      const condition = { title: "for a while", expression: "true" };
      for (const [line, role, what, detail] of [
        [
          HELD,
          "roles/storage.admin",
          "build identity on the source bucket",
          "the build identity holds roles/storage.admin",
        ],
        [
          HELD,
          "roles/storage.admin",
          "operator uploads a build's source",
          "the build identity holds roles/storage.admin",
        ],
        [
          RING,
          "roles/cloudkms.admin",
          "operator makes and uses a secret's key",
          "the build identity holds roles/cloudkms.admin",
        ],
        [
          ACTS,
          "roles/iam.serviceAccountUser",
          "operator acts as the build identity",
          "the build identity holds roles/iam.serviceAccountUser",
        ],
        [
          PUSHED,
          "roles/iam.serviceAccountTokenCreator",
          "build identity acts as the push identity",
          "the build identity holds roles/iam.serviceAccountTokenCreator",
        ],
        [
          WRITES,
          "roles/artifactregistry.admin",
          "build identity writes to the registry",
          "the build identity holds roles/artifactregistry.admin",
        ],
        [
          POLICY,
          "roles/cloudtasks.admin",
          "build identity's project roles",
          "holds roles/cloudtasks.admin",
        ],
        [
          POLICY,
          "roles/storage.admin",
          "build identity's project roles",
          "holds roles/storage.admin",
        ],
      ])
        for (const given of [{}, { condition }]) {
          const result = await changed(line, (found) => ({
            bindings: [
              ...(found.bindings ?? []),
              { role, members: [builder], ...given },
            ],
          }));
          assert.deepEqual(said(result, what), ["DRIFT", detail], what);
        }
      // Its leave to grant, held to anything but the one role, is one.
      for (const given of [{}, { condition }]) {
        const result = await changed(POLICY, (found) => ({
          bindings: [
            ...found.bindings.filter(
              ({ role }) => role != grants.build.projectIam.role,
            ),
            {
              role: grants.build.projectIam.role,
              members: [builder],
              ...given,
            },
          ],
        }));
        assert.deepEqual(said(result, "build identity's project roles"), [
          "DRIFT",
          "holds roles/resourcemanager.projectIamAdmin",
        ]);
      }
      // A load balancer's roles are, where config.yaml names none.
      const balancing = (found) => ({
        bindings: [
          ...found.bindings,
          ...bind(builder, grants.build.loadBalancer),
        ],
      });
      assert.deepEqual(
        said(
          await changed(POLICY, balancing),
          "build identity's project roles",
        ),
        [
          "DRIFT",
          "holds roles/compute.loadBalancerAdmin, roles/certificatemanager.editor",
        ],
      );
      const cwd = workspace((config) => {
        config.vendors.cloud.gcp.loadBalancers = {
          development: {
            urlMap: "gateways",
            certificateMap: "gateways",
            securityPolicy: "gateways",
            address: "203.0.113.7",
          },
        };
      });
      const named = await changed(POLICY, balancing, { cwd });
      assert.equal(named.by["build identity's project roles"].status, "READY");
      // And a role it is to hold, held under a condition as well, is none:
      // the binding is left as it is.
      const also = await changed(POLICY, (found) => ({
        bindings: [
          ...found.bindings,
          { role: "roles/run.admin", members: [builder], condition },
        ],
      }));
      assert.equal(also.by["build identity's project roles"].status, "READY");
      // Nor is what another holds.
      const another = await changed(HELD, (found) => ({
        bindings: [
          ...found.bindings,
          {
            role: "roles/storage.admin",
            members: [`serviceAccount:other@${P}.iam.gserviceaccount.com`],
          },
        ],
      }));
      assert.equal(
        another.by["build identity on the source bucket"].status,
        "READY",
      );
    });

    it("is READY with the read a deployment gives the build identity on the secrets and roles buckets, held or not, and not with anything more there", async () => {
      const read = "roles/storage.objectViewer";
      const admin = "roles/storage.admin";
      const KEEPS = `storage buckets get-iam-policy gs://${P}-secrets --project=${P}`;
      const ROLES = `storage buckets get-iam-policy gs://${P}-roles --project=${P}`;
      const builds = [
        "build identity on the secrets bucket",
        "build identity on the roles bucket",
      ];
      const rows = [...builds, "operator stores a secret"];
      const reading = (line, more = {}) =>
        ready()[line].bindings.filter(
          ({ role, members, condition }) =>
            role == read &&
            members.includes(builder) &&
            !condition == !more.condition,
        ).length;
      // A deployed project has it on both, as the real one has.
      assert.deepEqual([reading(KEEPS), reading(ROLES)], [1, 1]);
      const statuses = (result, among) =>
        among.map((what) => result.by[what].status);
      // All three with the operator's account, and the two that need none
      // without it.
      const deployed = await checked(store, { account: OPERATOR });
      assert.deepEqual(statuses(deployed, rows), ["READY", "READY", "READY"]);
      const unnamed = await checked(store);
      assert.deepEqual(statuses(unnamed, builds), ["READY", "READY"]);
      assert(!("operator stores a secret" in unnamed.by));
      // Held on both, each way.
      const both = async (change) => {
        const answers = ready();
        for (const line of [KEEPS, ROLES])
          answers[line] = change(structuredClone(answers[line]));
        return checked(store, { answers, account: OPERATOR });
      };
      const without = ({ bindings }, gone) => ({
        bindings: bindings.filter(
          ({ role, members }) => !(role == gone && members.includes(builder)),
        ),
      });
      const condition = { title: "for a while", expression: "true" };
      for (const change of [
        // Before a first deployment.
        (found) => without(found, read),
        // Under a condition instead, or as well.
        (found) => ({
          bindings: [
            ...without(found, read).bindings,
            { role: read, members: [builder], condition },
          ],
        }),
        (found) => ({
          bindings: [
            ...found.bindings,
            { role: read, members: [builder], condition },
          ],
        }),
      ])
        assert.deepEqual(
          statuses(await both(change), rows),
          ["READY", "READY", "READY"],
          String(change),
        );
      // It is not what setup gives: without that, only that is missing.
      const lacks = await both((found) => without(found, admin));
      for (const what of builds)
        assert.deepEqual(said(lacks, what), ["MISSING", `lacks ${admin}`]);
      assert.equal(lacks.by["operator stores a secret"].status, "READY");
      assert.doesNotMatch(lacks.text, /objectViewer/);
      // And no other role stands beside it.
      const more = await both((found) => ({
        bindings: [
          ...found.bindings,
          { role: "roles/storage.objectAdmin", members: [builder] },
        ],
      }));
      for (const what of rows)
        assert.deepEqual(said(more, what), [
          "DRIFT",
          "the build identity holds roles/storage.objectAdmin",
        ]);
      // Nor does it stand where a deployment does not give it.
      for (const [line, what, detail] of [
        [
          RING,
          "operator makes and uses a secret's key",
          `the build identity holds ${read}`,
        ],
        [
          PUSHED,
          "build identity acts as the push identity",
          `the build identity holds ${read}`,
        ],
        [
          WRITES,
          "build identity writes to the registry",
          `the build identity holds ${read}`,
        ],
        [POLICY, "build identity's project roles", `holds ${read}`],
      ])
        assert.deepEqual(
          said(
            await changed(line, (found) => ({
              bindings: [
                ...(found.bindings ?? []),
                { role: read, members: [builder] },
              ],
            })),
            what,
          ),
          ["DRIFT", detail],
          what,
        );
    });

    it("counts a role held under a condition, or through a group, as not held", async () => {
      const condition = { title: "for a while", expression: "true" };
      for (const held of [
        (role) => ({ role, members: [builder], condition }),
        (role) => ({ role, members: ["group:builders@example.test"] }),
      ]) {
        const result = await changed(HELD, () => ({
          bindings: grants.build.sourceBucket.map(held),
        }));
        assert.deepEqual(said(result, "build identity on the source bucket"), [
          "MISSING",
          "lacks roles/storage.objectViewer",
        ]);
      }
    });

    it("asks of the person deploying leave to see the project's buckets", async () => {
      const result = await changed(POLICY, (found) => ({
        bindings: found.bindings.map((binding) =>
          binding.members.includes(`user:${OPERATOR}`) &&
          binding.role == "roles/storage.bucketViewer"
            ? { ...binding, members: [] }
            : binding,
        ),
      }));
      assert.deepEqual(said(result, "operator's project roles"), [
        "MISSING",
        "lacks roles/storage.bucketViewer",
      ]);
      assert.deepEqual(grants.operator.project, [
        "roles/cloudbuild.builds.editor",
        "roles/serviceusage.serviceUsageConsumer",
        "roles/logging.viewer",
        "roles/iam.serviceAccountAdmin",
        "roles/cloudquotas.viewer",
        "roles/storage.bucketViewer",
      ]);
    });

    it("does not read the policy of a thing that is not there, and says what would be held on it is not", async () => {
      const { [SOURCE]: gone, [HELD]: policy_, ...answers } = ready();
      // A read of it would be refused, and is not made.
      answers[HELD] = denied;
      const result = await checked(store, { answers, account: OPERATOR });
      assert(gone && policy_);
      assert(!result.issued.some((args) => args.join(" ").startsWith(HELD)));
      assert.deepEqual(said(result, `source bucket ${P}_cloudbuild`), [
        "MISSING",
        "not there",
      ]);
      assert.deepEqual(said(result, "build identity on the source bucket"), [
        "MISSING",
        "lacks roles/storage.objectViewer",
      ]);
      assert.deepEqual(said(result, "operator uploads a build's source"), [
        "MISSING",
        "lacks roles/storage.objectAdmin",
      ]);
      assert.equal(exitCode(result.rows), 1);
      // One that is there and could not be read still has its policy read.
      const refused = await checked(store, {
        answers: { ...ready(), [SOURCE]: denied },
        account: OPERATOR,
      });
      assert(refused.issued.some((args) => args.join(" ").startsWith(HELD)));
      assert.equal(
        refused.by["build identity on the source bucket"].status,
        "READY",
      );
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
    // The APIs were asked for first, and with them refused the project's
    // own reads were not charged to it.
    assert.match(
      fs.readFileSync(asked, "utf8"),
      /^services list --enabled --project=example-network-development --format=json --account=\S+\nprojects describe example-network-development --format=json --account=\S+\nbilling projects describe example-network-development --format=json --account=\S+\nprojects get-iam-policy example-network-development --format=json --account=\S+\n/,
    );
    // The verdict, then what would let the refused reads be made.
    assert.match(
      result.stdout,
      /\nNOT PROVEN\nTo read what was refused: roles\/browser, roles\/serviceusage\.serviceUsageViewer, [a-zA-Z/., ]+, roles\/serviceusage\.serviceUsageConsumer\n$/,
    );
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
    // The same for a parent or an account given twice, empty or not in its
    // form: refused before anything is asked, and never said back.
    for (const [flags, message] of [
      [
        ["--parent", "projects/123"],
        /^Refused: --parent must be organizations\/<id> or folders\/<id>\.\n$/,
      ],
      [["--parent="], /^Refused: --parent must be/],
      [
        ["--parent", PARENT, "--parent", PARENT],
        /^Refused: --parent is given once\.\n$/,
      ],
      [
        ["--billing-account", "not-an-account"],
        /^Refused: --billing-account must be a billing account id\.\n$/,
      ],
      [["--billing-account="], /^Refused: --billing-account must be/],
      [
        ["--billing-account", BILLING, "--billing-account", BILLING],
        /^Refused: --billing-account is given once\.\n$/,
      ],
    ]) {
      const wrong = blossm(
        ...["-e", "development", "--for", `${session}/event_store`],
        ...flags,
      );
      assert.equal(wrong.status, 64, flags.join(" "));
      assert.match(wrong.stderr, message);
      assert.equal(wrong.stdout, "");
      assert(!/123|0A1B2C|not-an-account/.test(wrong.stderr));
      assert.equal(fs.readFileSync(asked, "utf8"), "");
    }
    // Either with nothing after it is turned away as any flag of the
    // check's is, with 1, and still before anything is asked.
    for (const flag of ["--parent", "--billing-account"]) {
      const bare = blossm(
        ...["-e", "development", "--for", `${session}/event_store`],
        flag,
      );
      assert.equal(bare.status, 1, flag);
      assert.equal(bare.stdout, "");
      assert.equal(fs.readFileSync(asked, "utf8"), "");
    }
    // Given rightly they are read as any other flag, and are never handed
    // to gcloud.
    const given = blossm(
      ...["-e", "development", "--for", `${session}/event_store`],
      ...["--parent", PARENT, "--billing-account", BILLING],
    );
    assert.equal(given.status, 2, given.stderr);
    for (const id of [BILLING, "987654321098"])
      assert(
        !(
          given.stdout +
          given.stderr +
          fs.readFileSync(asked, "utf8")
        ).includes(id),
      );

    // A gcloud that answers what no read expects: the check stops on a
    // fault of its own, says only its kind, and does not call it a refusal.
    fs.writeFileSync(
      path.join(bin, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${asked}"\necho '{"leak":"${LEAK}"}'\n`,
      { mode: 0o755 },
    );
    const failed = blossm(
      "-e",
      "development",
      "--for",
      `${session}/event_store`,
    );
    assert.equal(failed.status, 70);
    assert.equal(
      failed.stderr,
      "Failed: the check stopped on a fault of its own (TypeError), and proved nothing.\n",
    );
    assert.equal(failed.stdout, "");
    assert.notEqual(fs.readFileSync(asked, "utf8"), "");
    // The command is started three times over.
  }).timeout(20000);

  it("reports on every capability setup or a person owns", async () => {
    const cwd = workspace((config, dir) => {
      const gcp = config.vendors.cloud.gcp;
      gcp.loadBalancers = {
        development: {
          urlMap: "gateways",
          certificateMap: "gateways",
          securityPolicy: "gateways",
          address: "203.0.113.7",
        },
      };
      config.network = "satellite.test";
      config.core = {
        network: "core.test",
        registries: {
          development: `${R}-docker.pkg.dev/example-core-development/blossm`,
        },
      };
      const file = path.join(dir, session, "commands/start/blossm.yaml");
      fs.writeFileSync(
        file,
        yaml.stringify({
          ...yaml.parse(fs.readFileSync(file, "utf8")),
          // Run on an event, so pushed by Pub/Sub.
          events: [{ domain: "session", service: "core", action: "start" }],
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
      // Reported only where config.yaml has the switches of the service
      // network, which these workspaces do not: see project_network.js.
      ["serviceNetwork", "redisCache", "redisSecrets", "fixedEgress"],
    );
  });

  describe("what a store kept in PostgreSQL has", () => {
    const store = `${session}/event_store`;
    const INSTANCE = `sql instances describe blossm-pg --project=${P}`;
    const SECRET = `secrets describe blossm-postgres-password --project=${P}`;
    const GRANTED = `secrets get-iam-policy blossm-postgres-password --project=${P}`;
    const instance = "Cloud SQL instance blossm-pg";
    const version = "password secret blossm-postgres-password, version 1";
    const with_ = async (line, change, options = {}) => {
      const answers = ready();
      const found = structuredClone(answers[line]);
      answers[line] = change(found) ?? found;
      const result = await checked(store, {
        answers,
        account: OPERATOR,
        ...options,
      });
      return { ...result, statuses: statusOf(result) };
    };
    const told = ({ by }, what) => [by[what].status, by[what].detail];

    it("adopts the development project's instance, as its owner read it on 2026-12-14", async () => {
      const real = {
        connectionName: `${P}:${R}:blossm-pg`,
        state: "RUNNABLE",
        databaseVersion: "POSTGRES_17",
        region: R,
        settings: {
          activationPolicy: "ALWAYS",
          availabilityType: "ZONAL",
          backupConfiguration: {
            enabled: true,
            pointInTimeRecoveryEnabled: true,
            startTime: "06:00",
          },
          connectorEnforcement: "REQUIRED",
          dataDiskSizeGb: "10",
          dataDiskType: "PD_SSD",
          deletionProtectionEnabled: true,
          edition: "ENTERPRISE",
          // No authorizedNetworks at all.
          ipConfiguration: { ipv4Enabled: true, sslMode: "ENCRYPTED_ONLY" },
          storageAutoResize: true,
          // A shared-core tier, which names no cpu and no memory.
          tier: "db-f1-micro",
        },
      };
      const unlabelled = () => {
        const answers = { ...ready(), [INSTANCE]: real };
        const { labels, ...secret } = answers[SECRET];
        assert(labels);
        return { ...answers, [SECRET]: secret };
      };
      const profileless = () =>
        workspace((config) => delete config.vendors.cloud.gcp.projectSetup);
      for (const [cwd, row] of [
        // As Dia's config.yaml is: with no projectSetup, nothing of its
        // profile is compared.
        [profileless(), ["READY", ""]],
        // And where one is chosen, a difference is a person's to confirm.
        [
          undefined,
          [
            "EXTERNAL",
            "not as project setup would make it: not the machine config.yaml chooses, smaller than the storage config.yaml chooses, not backed up at the time config.yaml chooses. Setup leaves it as it is: confirm it is as intended",
          ],
        ],
      ]) {
        const options = { account: OPERATOR, ...(cwd && { cwd }) };
        // Its secret carries no label: that one row is in DRIFT.
        const bare = await checked(store, {
          answers: unlabelled(),
          ...options,
        });
        assert.deepEqual(told(bare, instance), row);
        assert.deepEqual(told(bare, version), [
          "DRIFT",
          "its blossm-password-state label is not one setup gives",
        ]);
        assert.deepEqual(
          bare.rows
            .filter(({ status }) => ["DRIFT", "UNKNOWN"].includes(status))
            .map(({ what }) => what),
          [version],
        );
        assert.equal(exitCode(bare.rows), 1);
        // Labelled paired-v1 by its owner, nothing is.
        const labelled = await checked(store, {
          answers: { ...ready(), [INSTANCE]: real },
          ...options,
        });
        assert.deepEqual(told(labelled, instance), row);
        assert.deepEqual(told(labelled, version), ["READY", ""]);
        assert(
          labelled.rows.every(({ status }) =>
            ["READY", "EXTERNAL"].includes(status),
          ),
        );
        assert.equal(exitCode(labelled.rows), 3);
      }
    });

    it("holds any instance to what keeps it safe, and leaves how it was made to a person", async () => {
      const PROFILE = [
        "not the Enterprise edition",
        "not the machine config.yaml chooses",
        "not the availability config.yaml chooses",
        "not on SSD",
        "smaller than the storage config.yaml chooses",
        "not backed up at the time config.yaml chooses",
      ];
      for (const [change, detail] of [
        [
          (found) => (found.settings.activationPolicy = "NEVER"),
          "it is stopped: its activation policy is not ALWAYS",
        ],
        [
          (found) => (found.databaseVersion = "POSTGRES_16"),
          "not PostgreSQL 17",
        ],
        [
          (found) => (found.settings.edition = "ENTERPRISE_PLUS"),
          "not the Enterprise edition",
        ],
        [
          (found) => (found.settings.tier = "db-custom-4-16384"),
          "not the machine config.yaml chooses",
        ],
        [
          (found) => (found.settings.availabilityType = "REGIONAL"),
          "not the availability config.yaml chooses",
        ],
        [(found) => (found.settings.dataDiskType = "PD_HDD"), "not on SSD"],
        [
          (found) => (found.settings.dataDiskSizeGb = "10"),
          "smaller than the storage config.yaml chooses",
        ],
        [
          (found) => (found.settings.storageAutoResize = false),
          "its storage does not increase by itself",
        ],
        [
          (found) => (found.settings.backupConfiguration.enabled = false),
          "backups are off",
        ],
        [
          (found) => (found.settings.backupConfiguration.startTime = "08:00"),
          "not backed up at the time config.yaml chooses",
        ],
        [
          (found) =>
            (found.settings.backupConfiguration.pointInTimeRecoveryEnabled = false),
          "point-in-time recovery is off",
        ],
        [
          (found) => (found.settings.deletionProtectionEnabled = false),
          "deletion protection is off",
        ],
        [
          (found) => (found.settings.ipConfiguration.ipv4Enabled = false),
          "has no public IPv4 address",
        ],
        [
          (found) =>
            (found.settings.ipConfiguration.authorizedNetworks = [
              { value: "0.0.0.0/0" },
            ]),
          "networks are authorized to reach it",
        ],
        [(found) => (found.state = "FAILED"), "it is FAILED"],
      ]) {
        const result = await with_(INSTANCE, (found) => void change(found));
        // The check makes no instance, so none is held to its profile.
        if (PROFILE.includes(detail)) {
          assert.deepEqual(told(result, instance), [
            "EXTERNAL",
            `not as project setup would make it: ${detail}. Setup leaves it as it is: confirm it is as intended`,
          ]);
          assert.equal(exitCode(result.rows), 3);
        } else {
          assert.deepEqual(told(result, instance), ["DRIFT", detail]);
          assert.equal(exitCode(result.rows), 1);
        }
      }
      // What is unsafe is not made less so by how it was made.
      const both = await with_(INSTANCE, (found) => {
        found.settings.edition = "ENTERPRISE_PLUS";
        found.settings.deletionProtectionEnabled = false;
      });
      assert.deepEqual(told(both, instance), [
        "DRIFT",
        "deletion protection is off",
      ]);
      // A disk that has grown, and a memory chosen in GiB, are as chosen.
      const grown = await with_(
        INSTANCE,
        (found) => {
          found.settings.dataDiskSizeGb = "250";
          found.settings.tier = "db-custom-2-8192";
        },
        {
          cwd: workspace(
            (config) =>
              (config.vendors.cloud.gcp.projectSetup.development.cloudSql.memory =
                "8GiB"),
          ),
        },
      );
      assert.equal(grown.statuses[instance], "READY");
    });

    it("is UNKNOWN, never DRIFT, where the instance's answer leaves a setting unsaid, and MISSING while it is on its way", async () => {
      const unsaid = await with_(INSTANCE, (found) => {
        delete found.settings.deletionProtectionEnabled;
        delete found.settings.edition;
      });
      assert.deepEqual(told(unsaid, instance), [
        "UNKNOWN",
        "the answer does not say its deletion protection",
      ]);
      assert.equal(exitCode(unsaid.rows), 2);
      // Nor is a thing that is said, in a form it is never said in.
      const coerced = await with_(INSTANCE, (found) => {
        found.settings.deletionProtectionEnabled = "true";
      });
      assert.deepEqual(told(coerced, instance), [
        "UNKNOWN",
        "the answer does not say its deletion protection",
      ]);
      // How it was made, unsaid, is a person's to confirm.
      const profile = await with_(INSTANCE, (found) => {
        delete found.settings.edition;
      });
      assert.deepEqual(told(profile, instance), [
        "EXTERNAL",
        "not as project setup would make it: its edition is not said. Setup leaves it as it is: confirm it is as intended",
      ]);
      const stateless = await with_(
        INSTANCE,
        (found) => void delete found.state,
      );
      assert.deepEqual(told(stateless, instance), [
        "UNKNOWN",
        "the answer does not say it is RUNNABLE",
      ]);
      const pending = await with_(
        INSTANCE,
        (found) => void (found.state = "PENDING_CREATE"),
      );
      assert.deepEqual(told(pending, instance), [
        "MISSING",
        "not RUNNABLE yet: it is PENDING_CREATE",
      ]);
      // Nothing is read of a database on an instance that is on its way.
      assert.deepEqual(told(pending, "database blossm"), [
        "MISSING",
        "not there",
      ]);
      assert(
        !pending.ran.some((args) => args.join(" ").startsWith("sql databases")),
      );
    });

    it("compares nothing of the instance's size that config.yaml does not choose", async () => {
      const result = await checked(store, {
        account: OPERATOR,
        cwd: workspace((config) => {
          const { cloudSql } =
            config.vendors.cloud.gcp.projectSetup.development;
          cloudSql.cpu = null;
          cloudSql.backupStartTime = null;
        }),
      });
      assert.deepEqual(told(result, instance), ["READY", ""]);
      // What is not of its size is compared all the same.
      const none = await checked(store, {
        answers: {
          ...ready(),
          [INSTANCE]: {
            ...ready()[INSTANCE],
            databaseVersion: "POSTGRES_15",
          },
        },
        cwd: workspace(
          (config) => delete config.vendors.cloud.gcp.projectSetup,
        ),
      });
      assert.deepEqual(told(none, instance), ["DRIFT", "not PostgreSQL 17"]);
    });

    it("does not read what needs the Cloud SQL Admin or Secret Manager API while it is off", async () => {
      for (const [api, words, things, held] of [
        ["sqladmin.googleapis.com", "sql ", [instance], ["database blossm"]],
        [
          "secretmanager.googleapis.com",
          "secrets ",
          ["password secret blossm-postgres-password"],
          [
            version,
            "build identity grants the password secret blossm-postgres-password",
          ],
        ],
      ]) {
        const answers = ready();
        answers[SERVICES] = answers[SERVICES].filter(
          ({ config }) => config.name != api,
        );
        for (const line of Object.keys(answers))
          if (line.startsWith(words)) answers[line] = denied;
        const result = await checked(store, { answers, account: OPERATOR });
        assert(
          !result.ran.some((args) => args.join(" ").startsWith(words)),
          api,
        );
        for (const what of things)
          assert.deepEqual(told(result, what), [
            "MISSING",
            `not read: ${api} is not enabled`,
          ]);
        for (const what of held)
          assert.equal(result.by[what].status, "MISSING", what);
        assert(!result.rows.some(({ status }) => status == "UNKNOWN"));
      }
    });

    it("takes a password secret as paired only with version 1 alone, enabled, and its label saying so", async () => {
      const one = ready()[VERSIONS][0];
      const second = { ...one, name: one.name.replace(/1$/, "2") };
      for (const [label, versions, expected] of [
        ["empty", [], ["MISSING", "holds no password yet"]],
        [
          "writing-v1",
          [],
          [
            "MISSING",
            "marked as being given a password, and holds none: another run may be at work. If none is, label it blossm-password-state=empty and run setup again",
          ],
        ],
        // The name of the label is not one of its values.
        [
          "blossm-password-state",
          [],
          ["DRIFT", "its blossm-password-state label is not one setup gives"],
        ],
        [
          "writing-v1",
          [one],
          [
            "UNKNOWN",
            "a run stopped while it gave the password: nothing shows whether the login has it, and it is not tried again",
          ],
        ],
        [
          "empty",
          [one],
          ["DRIFT", "holds a version it is not marked as holding"],
        ],
        ["paired-v1", [], ["DRIFT", "marked as paired without version 1"]],
        [
          "paired-v1",
          [second, one],
          ["DRIFT", "it does not hold version 1 alone, enabled"],
        ],
        [
          "paired-v1",
          [{ ...one, state: "DESTROYED" }],
          ["DRIFT", "it does not hold version 1 alone, enabled"],
        ],
        [
          undefined,
          [one],
          ["DRIFT", "its blossm-password-state label is not one setup gives"],
        ],
        [
          "paired",
          [one],
          ["DRIFT", "its blossm-password-state label is not one setup gives"],
        ],
        [
          "paired-v1",
          [{ state: "ENABLED" }],
          ["UNKNOWN", "the answer does not say what its versions are"],
        ],
      ]) {
        const answers = ready();
        answers[SECRET] = {
          ...answers[SECRET],
          labels: label ? { "blossm-password-state": label } : undefined,
        };
        answers[VERSIONS] = versions;
        const result = await checked(store, { answers, account: OPERATOR });
        assert.deepEqual(told(result, version), expected, `${label}`);
        // The check has no part in giving a password: it plans none.
        assert.equal(result.by[version].actions, undefined);
      }
      // One config.yaml pins at another version is not the one setup makes.
      const pinned = await checked(store, {
        account: OPERATOR,
        cwd: workspace(
          (config) =>
            (config.vendors.eventStore.postgres.connections.development.passwordSecret.version =
              "2"),
        ),
      });
      assert.deepEqual(told(pinned, `${version.slice(0, -1)}2`), [
        "DRIFT",
        "config.yaml pins a version that is not 1, the only one project setup makes",
      ]);
      // A secret that is not there holds no password, and no version or
      // policy of it is read.
      const { [SECRET]: gone, ...answers } = ready();
      const absent = await checked(store, { answers, account: OPERATOR });
      assert.deepEqual(told(absent, version), [
        "MISSING",
        "holds no password yet",
      ]);
      assert(
        !absent.ran.some((args) =>
          /^secrets (versions|get-iam-policy)/.test(args.join(" ")),
        ),
      );
    });

    it("is DRIFT for a secret kept elsewhere or open to everyone, and for leave to grant held any way but the one", async () => {
      for (const replication of [
        { automatic: {} },
        { userManaged: { replicas: [{ location: "us-west1" }] } },
        {
          userManaged: {
            replicas: [{ location: R }, { location: "us-west1" }],
          },
        },
      ])
        assert.deepEqual(
          told(
            await with_(SECRET, (found) => ({ ...found, replication })),
            "password secret blossm-postgres-password",
          ),
          ["DRIFT", `not kept in ${R} alone`],
        );
      assert.deepEqual(
        told(
          await with_(SECRET, (found) => void delete found.replication),
          "password secret blossm-postgres-password",
        ),
        ["UNKNOWN", "the answer does not say where it is kept"],
      );
      const open = await with_(GRANTED, (found) => {
        found.bindings.push({
          role: "roles/secretmanager.secretAccessor",
          members: ["allAuthenticatedUsers"],
        });
      });
      assert.deepEqual(
        told(
          open,
          "build identity grants the password secret blossm-postgres-password",
        ),
        ["DRIFT", "its policy is open to the public"],
      );
      const role = grants.build.projectIam.role;
      const what = "build identity grants the Cloud SQL client role";
      for (const wrong of [
        { role, members: [builder] },
        {
          role,
          members: [builder],
          condition: {
            ...grants.build.projectIam.condition,
            expression: "true",
          },
        },
      ]) {
        const result = await with_(POLICY, (found) => {
          found.bindings.push(wrong);
        });
        assert.deepEqual(told(result, what), [
          "DRIFT",
          `holds ${role} without the grant-cloudsql-client-only condition`,
        ]);
      }
      // What the condition is called enforces nothing: it is held by what
      // it says.
      const renamed = await with_(POLICY, (found) => {
        found.bindings.find((binding) => binding.condition).condition.title =
          "made-by-hand";
      });
      assert.equal(renamed.statuses[what], "READY");
    });

    it("asks of the person deploying leave to read the database and what is said of its secrets", async () => {
      const result = await with_(POLICY, (found) => {
        found.bindings = found.bindings.filter(
          ({ role }) => role != "roles/secretmanager.viewer",
        );
      });
      assert.deepEqual(
        told(result, "operator reads the database and its secrets"),
        ["MISSING", "lacks roles/secretmanager.viewer"],
      );
      // Not asked of one whose procedure keeps nothing in PostgreSQL.
      const gateway_ = await checked(`${session}/command_gateway`, {
        answers: gateway(),
        account: OPERATOR,
      });
      assert.equal(
        Object.hasOwn(
          gateway_.by,
          "operator reads the database and its secrets",
        ),
        gateway_.rows.some(({ capability }) => capability == "sqlInstance"),
      );
    });
  });
});
