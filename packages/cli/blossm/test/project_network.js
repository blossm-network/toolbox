import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import { apis, capabilities } from "@blossm/gcp-project-contract";

import { check, report } from "../src/project/check/index.js";
import { Refusal } from "../src/project/load.js";
import preflight from "../src/project/preflight.js";
import { spawned } from "../src/project/setup/gcloud.js";
import { flags, setup } from "../src/project/setup/index.js";
import { cliDir } from "./load.js";
import { PARENT, denied } from "./project_check_stand_in.js";
import {
  ALLOW,
  AUTH,
  CACHE,
  COMPUTE,
  CONNECTION,
  DENY,
  NETWORKING,
  PSA,
  RANGE,
  REDIS,
  SERVICES_RANGE,
  VPC,
  cached,
} from "./project_network_stand_in.js";
import {
  BILLING,
  BUILD,
  LEAK,
  N,
  OPERATOR,
  P,
  R,
  gcloud,
  made,
  member,
  settled,
  silent,
} from "./project_setup_stand_in.js";

// `blossm project setup` and `blossm project check` for the network a
// project's services may share, with its Redis switch. gcloud is stood in
// for by a made-up project. No test runs gcloud: every one hands the
// command the stand-in, and while this file runs the first `gcloud` on the
// PATH is one that only writes down that it was reached, which the last
// test holds to never having happened.
const bin = path.join(cliDir, "blossm/bin/blossm");
const store = "services/animals/domains/bird/event_store";
const ON = { redis: true, fixedEgress: false };
const OFF = { redis: false, fixedEgress: false };
const ACCEPT = `CREATE ${CACHE} IN ${P}`;
const builder = `serviceAccount:${BUILD}`;

// Every change the Redis switch has setup make, each as it is run but for
// its account, in the order it makes them: written out here and not worked
// out from the contract, so that the two can be held against each other.
const of = (line) => `${line} --project=${P}`;
const VIEWERS = [
  "roles/compute.networkViewer",
  "roles/redis.viewer",
  "roles/secretmanager.viewer",
  "roles/servicenetworking.viewer",
];
const viewer = (role) =>
  `projects add-iam-policy-binding ${P} --member=${member} --role=${role} --condition=None --format=none`;
const ENABLE = `${of(`services enable ${COMPUTE} ${REDIS} ${NETWORKING}`)} --format=none`;
const AUTH_READ = `${of(`redis instances get-auth-string ${CACHE} --region=${R}`)} --format=get[private](authString)`;
const MAKES = [
  `compute networks create ${VPC} --subnet-mode=custom`,
  `compute networks subnets create ${VPC} --network=${VPC} --region=${R} --range=${RANGE} --enable-private-ip-google-access`,
  `compute addresses create ${PSA} --global --purpose=VPC_PEERING --prefix-length=24 --network=${VPC}`,
  `services vpc-peerings connect --network=${VPC} --service=${NETWORKING} --ranges=${PSA}`,
  `compute firewall-rules create ${ALLOW} --network=${VPC} --direction=EGRESS --priority=900 --target-tags=blossm-redis --destination-ranges=${SERVICES_RANGE}/24 --action=ALLOW --rules=tcp:6378`,
  `compute firewall-rules create ${DENY} --network=${VPC} --direction=EGRESS --priority=1000 --target-tags=blossm-redis --destination-ranges=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10,240.0.0.0/4 --action=DENY --rules=all`,
  `secrets create ${CONNECTION} --replication-policy=automatic`,
  `secrets create ${AUTH} --replication-policy=automatic`,
  `secrets add-iam-policy-binding ${CONNECTION} --member=${builder} --role=roles/secretmanager.admin --condition=None`,
  `secrets add-iam-policy-binding ${AUTH} --member=${builder} --role=roles/secretmanager.admin --condition=None`,
  `redis instances create ${CACHE} --region=${R} --tier=basic --size=1 --redis-version=redis_7_2 --network=projects/${P}/global/networks/${VPC} --connect-mode=private-service-access --enable-auth --transit-encryption-mode=server-authentication --persistence-mode=disabled --async`,
  `secrets versions add ${CONNECTION} --data-file=-`,
].map((line) => `${of(line)} --format=none`);
const LAST = `${of(`secrets versions add ${AUTH} --data-file=-`)} --format=none`;
const CHANGES = [ENABLE, ...VIEWERS.map(viewer), ...MAKES, AUTH_READ, LAST];
// The actions, in their order, by the names the contract has them under.
const ACTIONS = [
  "network:apis",
  ...VIEWERS.map((role) => `operatorNetworkRoles:${role}`),
  "network:services-vpc",
  "network:services-subnet",
  "network:psa-range",
  "network:psa-connection",
  "network:redis-allow",
  "network:private-deny",
  `cache:redis-secret:${CONNECTION}`,
  `cache:redis-secret:${AUTH}`,
  `cache:redis-secret-admin:${CONNECTION}:roles/secretmanager.admin`,
  `cache:redis-secret-admin:${AUTH}:roles/secretmanager.admin`,
  "cache:redis",
  "cache:redis:ready",
  "cache:redis-material:connection",
  "cache:redis-material:auth",
];
const ROWS = [
  "network:apis",
  "operatorNetworkRoles",
  "network:services-vpc",
  "network:services-subnet",
  "network:psa-range",
  "network:psa-connection",
  "network:redis-allow",
  "network:private-deny",
  `cache:redis-secret:${CONNECTION}`,
  `cache:redis-secret:${AUTH}`,
  `cache:redis-secret-admin:${CONNECTION}`,
  `cache:redis-secret-admin:${AUTH}`,
  "cache:redis",
  "cache:redis-material",
  "serviceNetworkAuthority",
];
const slice7 = ({ id }) =>
  /^(network:|cache:|operatorNetworkRoles|serviceNetworkAuthority)/.test(
    `${id}`,
  );
// A read of anything the service network holds.
const networked = (line) =>
  /^(compute|redis|services vpc-peerings) |blossm-redis-/.test(line);

const made_ = [];
const temporary = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made_.push(dir);
  return dir;
};
let starter;
// A workspace as init writes it, with no store kept in PostgreSQL, the
// project's number written and the block given, where one is.
const workspace = (block, change = () => {}) => {
  const dir = temporary("blossm-project-network-");
  fs.cpSync(starter, dir, { recursive: true });
  const file = path.join(dir, "config.yaml");
  const config = yaml.parse(
    fs
      .readFileSync(file, "utf8")
      .replace("  eventStore: postgres", "  eventStore: mongodb")
      .replace("  viewStore: postgres", "  viewStore: mongodb"),
  );
  config.vendors.cloud.gcp.computeUrlIds.development = Number(N);
  if (block !== undefined)
    config.vendors.cloud.gcp.projectSetup.development.serviceNetworking = block;
  change(config);
  fs.writeFileSync(file, yaml.stringify(config));
  return dir;
};
// A project that holds everything setup sees to but the service network.
const based = () =>
  settled({
    ...made(),
    apis: [...apis.baseline],
    repositories: { [`${R}/blossm`]: { format: "DOCKER", bindings: [] } },
  });
// And one with the whole of what the Redis switch asks for, the operator
// able to read it.
const kept = () => {
  const state = cached(based());
  for (const secret of [CONNECTION, AUTH])
    state.secrets[secret].bindings.push({
      role: "roles/secretmanager.admin",
      members: [builder],
    });
  return state;
};
const whole = () => {
  const state = kept();
  state.roles.push(...VIEWERS);
  return state;
};

// Everything said in any test, and every project a test ran against, to
// look through at the end for what must never be said or run.
const said = [];
const states = [];
const everyRun = [];
const ran = async (state, block, options = {}) => {
  states.push(state);
  const stand = gcloud(state);
  const logs = [];
  const cwd = options.cwd ?? workspace(block);
  const result = await setup({
    target: store,
    env: "development",
    project: P,
    account: OPERATOR,
    parent: PARENT,
    billingAccount: BILLING,
    cwd,
    run: stand.run,
    sleep: async () => {},
    ask: async () => ACCEPT,
    log: (line) => logs.push(line),
    ...options,
  }).finally(() => {
    said.push(...logs);
    everyRun.push(...stand.ran.map((args) => args.join(" ")));
  });
  said.push(result.text, JSON.stringify(result.rows));
  const lines = stand.ran.map((args) =>
    args.filter((arg) => !arg.startsWith("--account=")).join(" "),
  );
  return {
    ...result,
    ...stand,
    logs,
    lines,
    by: Object.fromEntries(result.rows.map((row) => [row.id, row])),
    seven: result.rows.filter(slice7),
  };
};
const applying = { apply: true, adopt: P };
const flipping = { ...applying, serviceSubnetRange: RANGE };
const statuses = ({ seven }) =>
  Object.fromEntries(seven.map(({ id, status }) => [id, status]));

describe("blossm project setup and check, for the service network and Redis", () => {
  let reached_, path_;
  before(function () {
    this.timeout(30000);
    const guard = temporary("blossm-no-gcloud-");
    reached_ = path.join(guard, "reached");
    fs.writeFileSync(
      path.join(guard, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${reached_}"\nexit 1\n`,
      { mode: 0o755 },
    );
    path_ = process.env.PATH;
    process.env.PATH = `${guard}${path.delimiter}${path_}`;
    const root = temporary("blossm-project-network-init-");
    const result = spawnSync(
      process.execPath,
      [
        ...[bin, "init", "starter", "--network", "example.test"],
        ...["--kind", "core", "--project", P, "--region", R],
        ...["--environment-prefix", "development."],
      ],
      { cwd: root, encoding: "utf8", env: { PATH: "" } },
    );
    assert.equal(result.status, 0, result.stderr);
    starter = path.join(root, "starter");
  });
  after(function () {
    this.timeout(60000);
    process.env.PATH = path_;
    for (const dir of made_) fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("with no block in config.yaml", () => {
    it("is what init writes", () => {
      const config = yaml.parse(
        fs.readFileSync(path.join(starter, "config.yaml"), "utf8"),
      );
      assert(
        !Object.hasOwn(
          config.vendors.cloud.gcp.projectSetup.development,
          "serviceNetworking",
        ),
      );
    });

    it("has no row, makes no read, asks for no role and plans no action, whatever the project holds", async () => {
      for (const state of [based(), whole(), kept()]) {
        const kept = JSON.stringify(state);
        for (const options of [{}, applying]) {
          const result = await ran(state, undefined, options);
          assert.equal(result.code, 0, result.text);
          assert.deepEqual(result.seven, []);
          assert.deepEqual(result.lines.filter(networked), []);
          assert.deepEqual(result.changes(), []);
          assert.deepEqual(result.planned, []);
          assert.equal(JSON.stringify(state), kept);
        }
      }
    });

    it("leaves the check as it was: no row and no read", async () => {
      const state = whole();
      const stand = gcloud(state, { ordered: false });
      const found = await check({
        target: store,
        env: "development",
        account: OPERATOR,
        cwd: workspace(undefined),
        run: stand.run,
        sleep: async () => {},
      });
      assert.deepEqual(found.rows.filter(slice7), []);
      assert.deepEqual(
        stand.ran.map((args) => args.join(" ")).filter(networked),
        [],
      );
      assert(!report(found.rows, found).includes("RETAINED"));
    });
  });

  describe("what is refused before anything is read", () => {
    const refused = async (block, message, options = {}) => {
      const state = based();
      const kept = JSON.stringify(state);
      const stand = gcloud(state);
      const cwd = workspace(block);
      for (const command of [
        () =>
          setup({
            target: store,
            env: "development",
            project: P,
            account: OPERATOR,
            parent: PARENT,
            billingAccount: BILLING,
            cwd,
            run: stand.run,
            ...options,
          }),
        ...(Object.keys(options).length
          ? []
          : [
              () =>
                check({
                  target: store,
                  env: "development",
                  cwd,
                  run: stand.run,
                }),
            ]),
      ])
        await assert.rejects(
          command,
          (error) =>
            error instanceof Refusal &&
            message.test(error.message) &&
            !error.message.includes("Sentinel"),
          JSON.stringify(block),
        );
      assert.deepEqual(stand.ran, []);
      assert.equal(JSON.stringify(state), kept);
    };
    const both =
      /^config\.yaml vendors\.cloud\.gcp\.projectSetup\.development\.serviceNetworking must hold exactly redis and fixedEgress, each true or false\.$/;

    it("a block that is not exactly the two switches, each true or false", async () => {
      for (const block of [
        null,
        [],
        [true, false],
        "Sentinel",
        true,
        {},
        { redis: true },
        { fixedEgress: false },
        { redis: true, fixedEgress: false, Sentinel: true },
        { redis: true, fixedEgress: false, vpcConnector: null },
        { redis: "Sentinel", fixedEgress: false },
        { redis: 1, fixedEgress: 0 },
        { redis: null, fixedEgress: false },
        { redis: true, fixedEgress: null },
      ])
        await refused(block, both);
    });

    it("fixed outbound turned on, which this release sets up and deploys nothing for", async () => {
      for (const redis of [true, false])
        await refused(
          { redis, fixedEgress: true },
          /^config\.yaml vendors\.cloud\.gcp\.projectSetup\.development\.serviceNetworking\.fixedEgress must be false: fixed outbound is not in this release of the CLI, which sets up and deploys nothing for it\. Leave it false until a release that has it\.$/,
        );
    });

    it("a subnet range that is not a private range of /26 or larger as it begins, or is given twice, and is never said back", async () => {
      const form =
        /^--service-subnet-range must be a private IPv4 range of \/26 or larger, within 10\.0\.0\.0\/8, 172\.16\.0\.0\/12, 192\.168\.0\.0\/16, written as the range begins: 10\.20\.0\.0\/24, say\.$/;
      for (const serviceSubnetRange of [
        "Sentinel",
        "10.20.0.0",
        "10.20.0.0/27",
        "10.20.0.0/28",
        "10.20.0.1/24",
        "192.0.2.0/24",
        "172.32.0.0/24",
        "10.20.0.0/33",
        "010.20.0.0/24",
        "",
      ])
        await refused(ON, form, { serviceSubnetRange });
      await refused(ON, /^--service-subnet-range is given once\.$/, {
        serviceSubnetRange: [RANGE, RANGE],
      });
      assert.deepEqual(
        flags(["--service-subnet-range", RANGE]).serviceSubnetRange,
        [RANGE],
      );
    });
  });

  describe("the first time the Redis switch is on", () => {
    it("plans every step at once, though nothing can yet be read, and says no range, address or member", async () => {
      const state = based();
      const kept = JSON.stringify(state);
      const result = await ran(state, ON);
      assert.equal(result.code, 1, result.text);
      assert.deepEqual(result.planned, ACTIONS);
      assert.deepEqual(result.actions, ACTIONS);
      assert.deepEqual(
        result.seven.map(({ id }) => id),
        ROWS,
      );
      // Nothing of an API that is off is read: only the two secrets.
      assert.deepEqual(
        result.lines.filter(networked).map((line) => line.split(" --")[0]),
        [`secrets describe ${CONNECTION}`, `secrets describe ${AUTH}`],
      );
      assert.deepEqual(result.changes(), []);
      assert.equal(JSON.stringify(state), kept);
      for (const line of [
        `gcloud services enable ${COMPUTE} ${REDIS} ${NETWORKING} --project=${P} --account=<selected-account> --format=none`,
        `gcloud projects add-iam-policy-binding ${P} --member=<selected-account> --role=roles/redis.viewer --condition=None --account=<selected-account> --format=none`,
        `gcloud compute networks subnets create ${VPC} --network=${VPC} --region=${R} --range=<service-subnet-range> --enable-private-ip-google-access --project=${P} --account=<selected-account> --format=none`,
        `gcloud compute firewall-rules create ${ALLOW} --network=${VPC} --direction=EGRESS --priority=900 --target-tags=blossm-redis --destination-ranges=<validated-PSA-CIDR> --action=ALLOW --rules=tcp:6378 --project=${P} --account=<selected-account> --format=none`,
        `gcloud secrets add-iam-policy-binding ${AUTH} --member=<build-identity> --role=roles/secretmanager.admin --condition=None --project=${P} --account=<selected-account> --format=none`,
        `gcloud secrets versions add ${AUTH} --data-file=- --project=${P} --account=<selected-account> --format=none`,
        "Memorystore for Redis begins billing as soon as this instance is created, and bills until it is deleted.",
        `Apply will require: ${ACCEPT}`,
        `Nothing was changed. To make these changes: --apply --adopt ${P} --service-subnet-range=<an unused private range of /26 or larger>`,
      ])
        assert(result.text.includes(line), `${line}\n${result.text}`);
      // The same plan with a range given says nothing of the range.
      const ranged = await ran(based(), ON, { serviceSubnetRange: RANGE });
      assert.deepEqual(ranged.planned, ACTIONS);
      assert(!ranged.text.includes(RANGE));
    });

    it("applies nothing without a range for the subnet, or without the instance accepted", async () => {
      for (const [options, said] of [
        [applying, /^Nothing was changed: the service subnet is to be made/m],
        [
          { ...flipping, ask: async () => "yes" },
          /^Nothing was changed: the instance was not accepted\./m,
        ],
        [
          { ...flipping, ask: async () => null },
          /^Nothing was changed: the instance was not accepted\./m,
        ],
      ]) {
        const state = based();
        const kept = JSON.stringify(state);
        const result = await ran(state, ON, options);
        assert.equal(result.code, 1);
        assert.match(result.text, said);
        assert.deepEqual(result.changes(), []);
        assert.equal(JSON.stringify(state), kept);
      }
    });

    it("makes everything in order, reading the project afresh after each step, and leaves every row READY", async () => {
      const state = based();
      const result = await ran(state, ON, flipping);
      assert.equal(result.code, 0, result.text);
      assert.deepEqual(result.changes(), CHANGES);
      assert.deepEqual(
        result.applied.map(({ id, failed, skipped }) => [id, failed, skipped]),
        ACTIONS.map((id) => [id, undefined, undefined]),
      );
      assert(result.seven.every(({ status }) => status == "READY"));
      assert.match(result.text, /^Every row is READY\.$/m);
      // The instance was accepted once, before anything was changed.
      assert.equal(
        result.logs.filter((line) => line.includes(`Apply will require`))
          .length,
        1,
      );
      // One look at the whole project before, and one after every step
      // but the wait, which reads the one row alone.
      const looks = result.lines.filter((line) =>
        line.startsWith("services list --enabled"),
      ).length;
      assert.equal(looks, ACTIONS.length + 1);
      // Each secret was handed what it is to hold, and holds one version.
      assert.deepEqual(state.materials, [
        { secret: CONNECTION, right: true },
        { secret: AUTH, right: true },
      ]);
      for (const secret of [CONNECTION, AUTH]) {
        assert.deepEqual(state.secrets[secret].versions, [
          { number: 1, state: "ENABLED" },
        ]);
        assert.equal(state.secrets[secret].locations, undefined);
        assert.deepEqual(state.secrets[secret].bindings, [
          { role: "roles/secretmanager.admin", members: [builder] },
        ]);
      }
      assert.deepEqual(Object.keys(state.networks), [VPC]);
      assert.equal(state.subnets[`${R}/${VPC}`].range, RANGE);

      // Run again, there is nothing to do: what the secrets hold is then
      // a person's to confirm, and holds nothing back.
      for (const options of [{}, applying]) {
        const again = await ran(state, ON, options);
        assert.equal(again.code, 3, again.text);
        assert.deepEqual(again.changes(), []);
        assert.deepEqual(again.planned, []);
        assert.deepEqual(statuses(again), {
          ...Object.fromEntries(ROWS.map((id) => [id, "READY"])),
          "cache:redis-material": "EXTERNAL",
        });
      }
      // And a range is refused once there is no subnet to make.
      const ranged = await ran(state, ON, flipping);
      assert.equal(ranged.code, 1);
      assert.match(
        ranged.text,
        /^Nothing was changed: --service-subnet-range is given only when the service subnet is to be made, and it is not\.$/m,
      );
      assert.deepEqual(ranged.changes(), []);
    });

    it("refuses a range that overlaps a subnet or a range set apart, having read both, and makes no subnet", async () => {
      for (const taint of [
        (state) =>
          (state.subnets[`${R}/other`] = {
            network: "other",
            range: "10.20.0.128/25",
            access: false,
          }),
        (state) =>
          (state.subnets[`${R}/other`] = {
            network: "other",
            range: "10.99.0.0/24",
            secondary: ["10.20.0.0/16"],
            access: false,
          }),
        (state) =>
          (state.addresses.other = {
            address: "10.20.0.0",
            prefixLength: 20,
            type: "INTERNAL",
            purpose: "VPC_PEERING",
            network: "other",
          }),
      ]) {
        const state = based();
        state.apis.push(COMPUTE, REDIS, NETWORKING);
        taint(state);
        const result = await ran(state, ON, flipping);
        const subnet = result.applied.find(
          ({ id }) => id == "network:services-subnet",
        );
        assert.equal(subnet.failed, "the range given overlaps one in use");
        assert(
          result.lines.some((line) =>
            line.startsWith("compute networks subnets list"),
          ),
        );
        assert(
          result.lines.some((line) =>
            line.startsWith("compute addresses list --global"),
          ),
        );
        assert(
          !result.changes().some((line) => line.includes("subnets create")),
        );
        assert(
          !result.changes().some((line) => line.includes("instances create")),
        );
        assert.deepEqual(state.caches, {});
      }
    });
  });

  describe("a run that is interrupted", () => {
    // The words each change begins with, for a fault to be put on.
    const words = (line) =>
      line
        .split(" ")
        .filter((word) => !word.startsWith("--"))
        .join(" ");
    const targets = [
      ...new Set(
        CHANGES.filter((line) => !line.startsWith("projects ")).map(words),
      ),
    ];

    it("at any step, changes nothing after it, and when run again makes only what is left, each thing once", async () => {
      for (const target of targets) {
        const state = based();
        state.faults[target] = denied;
        const first = await ran(state, ON, flipping);
        assert.notEqual(first.code, 0, target);
        const failed = first.applied.findIndex(({ failed }) => failed);
        assert(failed != -1, target);
        assert(
          first.applied.slice(failed + 1).every(({ skipped }) => skipped),
          target,
        );
        delete state.faults[target];
        const second = await ran(
          state,
          ON,
          flipping.serviceSubnetRange && {
            ...applying,
            ...(state.subnets[`${R}/${VPC}`]
              ? {}
              : { serviceSubnetRange: RANGE }),
          },
        );
        assert(
          second.seven.every(({ status }) => status != "DRIFT"),
          target,
        );
        // Together, the two runs made every change once, but the one the
        // fault was on, which was asked for twice.
        const all = [...first.changes(), ...second.changes()].filter(
          (line) => line != AUTH_READ,
        );
        const expected = CHANGES.filter((line) => line != AUTH_READ);
        assert.deepEqual(
          all.filter((line, at) => all.indexOf(line) == at),
          expected,
          target,
        );
        assert.deepEqual(
          Object.values(state.secrets).map(({ versions }) => versions.length),
          [1, 1],
          target,
        );
        assert.deepEqual(Object.keys(state.caches), [`${R}/${CACHE}`], target);
        assert(
          state.materials.every(({ right }) => right),
          target,
        );
        assert.equal(state.materials.length, 2, target);
      }
    });

    it("takes a step whose answer was lost as done, by what is read afterwards, and never makes it twice", async () => {
      for (const target of targets.filter(
        (target) => !target.includes("get-auth-string"),
      )) {
        const state = based();
        state.faults[target] = (project, make) => {
          make();
          throw silent();
        };
        const result = await ran(state, ON, flipping);
        // A version whose answer was lost is there, and is not the one
        // this run can say it wrote: that alone is left to a person.
        assert.equal(
          result.code,
          target.startsWith("secrets versions add") ? 3 : 0,
          `${target}\n${result.text}`,
        );
        assert.deepEqual(
          result.applied.filter(({ failed, skipped }) => failed || skipped),
          [],
          target,
        );
        assert.deepEqual(result.changes(), CHANGES, target);
      }
    });

    it("waits for an instance another run asked for, and never asks for it twice", async () => {
      const state = whole();
      for (const secret of [CONNECTION, AUTH])
        state.secrets[secret].versions = [];
      Object.assign(state.caches[`${R}/${CACHE}`], {
        state: "CREATING",
        pending: 3,
      });
      const result = await ran(state, ON, applying);
      assert.equal(result.code, 0, result.text);
      assert.deepEqual(
        result.applied.map(({ id }) => id),
        ACTIONS.slice(-3),
      );
      assert(!result.changes().some((line) => line.includes("create")));
      assert.deepEqual(
        state.materials.map(({ right }) => right),
        [true, true],
      );
    });
  });

  describe("what it never changes", () => {
    const blocked = async (taint, id, detail) => {
      const state = whole();
      taint(state);
      const kept = JSON.stringify(state.secrets);
      const result = await ran(state, ON, applying);
      assert.equal(result.by[id].status, "DRIFT", result.text);
      if (detail) assert.match(result.by[id].detail, detail);
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), []);
      assert.equal(JSON.stringify(state.secrets), kept);
      return result;
    };

    it("a network, a subnet, a range, a rule or an instance that conflicts", async () => {
      const cache = (state) => state.caches[`${R}/${CACHE}`];
      for (const [id, taint, detail] of [
        [
          "network:services-vpc",
          (state) => (state.networks[VPC].auto = true),
          /not in custom mode/,
        ],
        [
          "network:services-subnet",
          (state) => (state.subnets[`${R}/${VPC}`].access = false),
          /^Private Google Access is off$/,
        ],
        [
          "network:services-subnet",
          (state) => (state.subnets[`${R}/${VPC}`].range = "10.20.0.0/28"),
          /^its range is not a private one of \/26 or larger$/,
        ],
        [
          "network:psa-range",
          (state) => (state.addresses[PSA].prefixLength = 20),
          /not a \/24/,
        ],
        [
          "network:psa-range",
          (state) => (state.addresses[PSA].address = "10.20.0.0"),
          /^its range is not private, or overlaps the service subnet's$/,
        ],
        [
          "network:psa-connection",
          (state) => state.connections[0].ranges.push("another"),
          /^its ranges are not blossm-private-services alone$/,
        ],
        [
          "network:redis-allow",
          (state) => (state.firewalls[ALLOW].priority = 1100),
          /^its priority is not 900$/,
        ],
        [
          "network:redis-allow",
          (state) => (state.firewalls[ALLOW].ranges = ["10.0.0.0/8"]),
          /^its destinations are not the ones it is to have$/,
        ],
        [
          "network:private-deny",
          (state) => (state.firewalls[DENY].action = "ALLOW"),
          /^it does not allow or deny what it is to$/,
        ],
        [
          "cache:redis",
          (state) => (cache(state).tier = "STANDARD_HA"),
          /Basic/,
        ],
        ["cache:redis", (state) => (cache(state).auth = false), /AUTH is off/],
        [
          "cache:redis",
          (state) => (cache(state).transit = "DISABLED"),
          /TLS is not required/,
        ],
        [
          "cache:redis",
          (state) => (cache(state).host = "10.99.0.3"),
          /^its host is not inside the private services range$/,
        ],
        [
          "cache:redis",
          (state) => (cache(state).state = "DELETING"),
          /DELETING/,
        ],
      ]) {
        const result = await blocked(taint, id, detail);
        // What it found wrong is said without the range or the address.
        for (const secret of [SERVICES_RANGE, "10.99.0.3", RANGE])
          assert(!JSON.stringify(result.rows).includes(secret), id);
      }
    });

    it("a secret kept elsewhere, open to the public, with a role the build identity is not to hold, or with any version but 1 alone", async () => {
      await blocked(
        (state) => (state.secrets[AUTH].locations = [R]),
        `cache:redis-secret:${AUTH}`,
      );
      await blocked(
        (state) =>
          state.secrets[CONNECTION].bindings.push({
            role: "roles/secretmanager.secretAccessor",
            members: ["allUsers"],
          }),
        `cache:redis-secret-admin:${CONNECTION}`,
        /open to the public/,
      );
      await blocked(
        (state) =>
          state.secrets[AUTH].bindings.push({
            role: "roles/secretmanager.secretAccessor",
            members: [builder],
          }),
        `cache:redis-secret-admin:${AUTH}`,
        /the build identity holds roles\/secretmanager\.secretAccessor/,
      );
      for (const versions of [
        [
          { number: 1, state: "ENABLED" },
          { number: 2, state: "ENABLED" },
        ],
        [
          { number: 1, state: "DESTROYED" },
          { number: 2, state: "ENABLED" },
        ],
        [{ number: 1, state: "DISABLED" }],
      ])
        await blocked(
          (state) => (state.secrets[CONNECTION].versions = versions),
          "cache:redis-material",
          /does not hold version 1 alone, enabled/,
        );
    });

    it("a version left by an instance that is gone: no instance is made over it", async () => {
      const result = await blocked(
        (state) => delete state.caches[`${R}/${CACHE}`],
        "cache:redis-material",
        /there is no Redis instance/,
      );
      assert(result.planned.includes("cache:redis"));
      assert.deepEqual(result.actions, []);
    });

    it("anything, while a read of it proves nothing", async () => {
      for (const [words, id] of [
        [`compute networks describe ${VPC}`, "network:services-vpc"],
        [`redis instances describe ${CACHE}`, "cache:redis"],
        ["services vpc-peerings list", "network:psa-connection"],
        [`secrets versions list ${AUTH}`, "cache:redis-material"],
      ])
        for (const fault of [denied, () => JSON.stringify([{ leak: LEAK }])]) {
          const state = whole();
          delete state.firewalls[DENY];
          state.faults[words] = fault;
          const result = await ran(state, ON, applying);
          assert.equal(result.by[id].status, "UNKNOWN", `${words}`);
          // 2, or 1 where a row that hangs on the one unread is MISSING.
          assert([1, 2].includes(result.code), `${words}\n${result.text}`);
          assert.deepEqual(result.changes(), []);
        }
    });
  });

  describe("the authority it asks for", () => {
    it("is only what the planned steps need", async () => {
      const state = whole();
      delete state.firewalls[DENY];
      state.roles = state.roles.filter(
        (role) =>
          ![
            "roles/redis.admin",
            "roles/compute.networkAdmin",
            "roles/secretmanager.admin",
          ].includes(role),
      );
      const result = await ran(state, ON, applying);
      assert.equal(result.code, 3, result.text);
      assert.deepEqual(result.changes(), [MAKES[5]]);
      const lacking = whole();
      delete lacking.firewalls[DENY];
      lacking.roles = lacking.roles.filter(
        (role) => role != "roles/compute.securityAdmin",
      );
      const held = await ran(lacking, ON, applying);
      assert.equal(held.by.serviceNetworkAuthority.status, "MISSING");
      assert.equal(
        held.by.serviceNetworkAuthority.detail,
        "lacks roles/compute.securityAdmin",
      );
      assert.deepEqual(held.changes(), []);
    });
  });

  describe("with the Redis switch off in a block that is there", () => {
    const audit = [
      "cache:redis",
      `cache:redis-secret:${CONNECTION}`,
      `cache:redis-secret:${AUTH}`,
    ];
    const reads = (result) =>
      result.lines.filter(networked).map((line) => line.split(" --")[0]);

    it("reads only what may still be billed, and is READY where none of it is there", async () => {
      const state = based();
      state.apis.push(COMPUTE, REDIS, NETWORKING);
      state.roles.push(...VIEWERS.slice(0, 3));
      const result = await ran(state, OFF);
      assert.equal(result.code, 0, result.text);
      assert.deepEqual(statuses(result), {
        operatorNetworkRoles: "READY",
        ...Object.fromEntries(audit.map((id) => [id, "READY"])),
        serviceNetworkAuthority: "READY",
      });
      assert.deepEqual(reads(result), [
        `redis instances describe ${CACHE}`,
        `secrets describe ${CONNECTION}`,
        `secrets describe ${AUTH}`,
      ]);
      assert(!result.text.includes("RETAINED"));
    });

    it("says what is retained may still bill, without holding anything back, and reads nothing of the free network", async () => {
      const state = kept();
      const result = await ran(state, OFF, applying);
      assert.deepEqual(
        audit.map((id) => result.by[id].status),
        ["EXTERNAL", "EXTERNAL", "EXTERNAL"],
      );
      assert(!reads(result).some((line) => line.startsWith("compute ")));
      assert(!reads(result).some((line) => line.includes("vpc-peerings")));
      // What the operator lacks to read it is still given.
      assert.deepEqual(result.changes(), VIEWERS.slice(0, 3).map(viewer));
      assert.equal(result.code, 3);
      const plan = await ran(kept(), OFF);
      assert.match(plan.text, /^RETAINED RESOURCES MAY STILL BILL$/m);
      // An empty secret is not billed.
      const emptied = kept();
      delete emptied.caches[`${R}/${CACHE}`];
      for (const secret of [CONNECTION, AUTH])
        emptied.secrets[secret].versions = [{ number: 1, state: "DESTROYED" }];
      emptied.roles.push(...VIEWERS.slice(0, 3));
      const none = await ran(emptied, OFF);
      assert.equal(none.code, 0, none.text);
      assert.match(
        none.by[`cache:redis-secret:${AUTH}`].detail,
        /^an empty secret, which is not billed$/,
      );
    });

    it("proves nothing with the API off or a read refused, and still holds nothing back", async () => {
      const off = based();
      const first = await ran(off, OFF, applying);
      assert.equal(first.by["cache:redis"].status, "UNKNOWN");
      assert.deepEqual(first.changes(), VIEWERS.slice(0, 3).map(viewer));
      const refused = kept();
      refused.faults[`secrets versions list ${AUTH}`] = denied;
      const second = await ran(refused, OFF, applying);
      assert.equal(second.by[`cache:redis-secret:${AUTH}`].status, "UNKNOWN");
      assert.equal(second.code, 2);
      assert.deepEqual(second.changes(), VIEWERS.slice(0, 3).map(viewer));
    });
  });

  describe("the check", () => {
    const checked = async (state, block) => {
      const stand = gcloud(state, { ordered: false });
      const found = await check({
        target: store,
        env: "development",
        account: OPERATOR,
        cwd: workspace(block),
        run: stand.run,
        sleep: async () => {},
      });
      const text = report(found.rows, found);
      said.push(text, JSON.stringify(found.rows));
      everyRun.push(...stand.ran.map((args) => args.join(" ")));
      return { ...found, text, seven: found.rows.filter(slice7) };
    };

    it("reads the same rows, leaves what the secrets hold to a person, and reports every capability of the network", async () => {
      const found = await checked(whole(), ON);
      assert.deepEqual(statuses(found), {
        ...Object.fromEntries(ROWS.slice(0, -1).map((id) => [id, "READY"])),
        "cache:redis-material": "EXTERNAL",
      });
      for (const capability of [
        "serviceNetwork",
        "redisCache",
        "redisSecrets",
      ]) {
        assert.equal(capabilities[capability], "bootstrap");
        assert(found.seven.some((row) => row.capability == capability));
      }
    });

    it("says what is missing with the switch on, and what is retained with it off", async () => {
      const missing = await checked(based(), ON);
      assert.equal(
        missing.seven.find(({ id }) => id == "network:services-vpc").status,
        "MISSING",
      );
      const retained = await checked(kept(), OFF);
      assert.match(retained.text, /^RETAINED RESOURCES MAY STILL BILL$/m);
    });
  });

  describe("a deployment, before it changes anything", () => {
    const config = (block) =>
      yaml.parse(
        fs.readFileSync(path.join(workspace(block), "config.yaml"), "utf8"),
      );
    const flown = async (state, block) => {
      const stand = gcloud(state, { ordered: false });
      const kept = JSON.stringify(state);
      const result = await preflight({
        config: config(block),
        env: "development",
        run: stand.run,
        sleep: async () => {},
      }).then(
        () => undefined,
        (error) => error.message,
      );
      const lines = stand.ran.map((args) => args.join(" "));
      everyRun.push(...lines);
      if (result) said.push(result);
      // It only reads.
      assert.deepEqual(stand.changes(), []);
      assert.equal(JSON.stringify(state), kept);
      return { result, lines };
    };

    it("reads nothing with the switch off or no switches at all", async () => {
      for (const block of [undefined, OFF]) {
        const { result, lines } = await flown(based(), block);
        assert.equal(result, undefined);
        assert.deepEqual(lines, []);
      }
    });

    it("goes ahead where setup has run, whatever the secrets hold being a service's to show", async () => {
      const { result, lines } = await flown(whole(), ON);
      assert.equal(result, undefined);
      assert(lines.some((line) => line.startsWith("redis instances describe")));
      assert(
        !lines.some((line) => /get-auth-string|versions access/.test(line)),
      );
    });

    it("refuses where setup has not run, or what it made has changed or cannot be read, by the row and nothing it holds", async () => {
      const guidance =
        /^Nothing was deployed: config\.yaml has the Redis switch on, and the project is not ready for it\. .*\. Run blossm project setup --apply, then deploy again\.$/;
      const none = await flown(based(), ON);
      assert.match(none.result, guidance);
      assert.match(none.result, /VPC network blossm-services is MISSING/);
      const drifted = whole();
      drifted.caches[`${R}/${CACHE}`].auth = false;
      const drift = await flown(drifted, ON);
      assert.match(drift.result, guidance);
      assert.match(drift.result, /is DRIFT: .*AUTH is off/);
      const unread = whole();
      unread.faults[`redis instances describe ${CACHE}`] = denied;
      const unknown = await flown(unread, ON);
      assert.match(unknown.result, guidance);
      assert.match(unknown.result, /is UNKNOWN/);
      const emptied = whole();
      emptied.secrets[AUTH].versions = [];
      assert.match((await flown(emptied, ON)).result, /version 1 is MISSING/);
    });
  });

  describe("how gcloud is run", () => {
    it("is told to keep no log of a command that carries the AUTH string, and gives its output as bytes", async () => {
      const calls = [];
      const exec = (file, args, options, done) => {
        calls.push({ file, args, options });
        setImmediate(() => done(null, Buffer.from("out"), Buffer.from("")));
        return { stdin: { on: () => {}, end: () => {} } };
      };
      const out = await spawned(["a"], exec, undefined, { secret: true });
      assert(Buffer.isBuffer(out));
      assert.equal(calls[0].options.encoding, "buffer");
      assert.equal(
        calls[0].options.env.CLOUDSDK_CORE_DISABLE_FILE_LOGGING,
        "1",
      );
      assert.equal(calls[0].options.env.CLOUDSDK_CORE_LOG_HTTP, "false");
      assert.equal(calls[0].options.env.CLOUDSDK_CORE_DISABLE_PROMPTS, "0");
      await spawned(["b"], exec, undefined, { timeout: 1_800_000 });
      assert.equal(calls[1].options.timeout, 1_800_000);
      assert.equal(calls[1].options.encoding, undefined);
      await spawned(["c"], exec);
      assert.equal(calls[2].options.timeout, 60_000);
    });
  });

  describe("across every test above", () => {
    it("ran no connector command, no delete, update or force, and read nothing a secret holds", () => {
      assert(everyRun.length > 500);
      for (const line of everyRun)
        assert(
          !/vpc-access|vpcaccess| delete| update|--force|--quiet|versions access|set-iam-policy| remove| replace/.test(
            line,
          ),
          line,
        );
      // The AUTH string is asked for only while applying, and only as
      // the one command.
      assert(
        everyRun
          .filter((line) => line.includes("get-auth-string"))
          .every((line) => line.endsWith("--format=get[private](authString)")),
      );
    });

    it("said no address, range, authority, AUTH string or member", () => {
      const everything = said.join("\n");
      assert(everything.length > 10000);
      for (const state of states)
        for (const secret of [
          state.endpoint.auth,
          state.endpoint.host,
          ...state.endpoint.authorities,
          ...state.endpoint.authorities.map((pem) => pem.split("\n")[1]),
        ])
          assert(!everything.includes(secret));
      for (const secret of [
        RANGE,
        SERVICES_RANGE,
        "10.240.",
        "10.20.",
        OPERATOR,
        BUILD,
        ...LEAK.split(" "),
      ])
        assert(!everything.includes(secret), secret);
    });

    it("never reached a gcloud on the PATH", () => {
      assert(!fs.existsSync(reached_));
    });
  });
});
