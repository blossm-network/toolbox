import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

import { apis, capabilities } from "@blossm/gcp-project-contract";
import procedureConfigs from "@blossm/merge-cli-template/src/procedure_configs.js";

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
  EGRESS,
  EGRESS_ADDRESS,
  NETWORKING,
  PSA,
  RANGE,
  REDIS,
  SERVICES_RANGE,
  VPC,
  cached,
  egressed,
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
// What an off fixed outbound switch may have left, which is looked for
// whenever the block is there and the switch is off.
const EGRESS_AUDIT = ["network:egress-address", "network:egress-nat"];
const EGRESS_READS = [
  `compute addresses describe ${EGRESS}`,
  `compute routers nats describe ${EGRESS}`,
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
  ...EGRESS_AUDIT,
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
  const { wrap = (run) => run, ...given } = options;
  const result = await setup({
    target: store,
    env: "development",
    project: P,
    account: OPERATOR,
    parent: PARENT,
    billingAccount: BILLING,
    cwd,
    run: wrap(stand.run),
    sleep: async () => {},
    ask: async () => ACCEPT,
    log: (line) => logs.push(line),
    ...given,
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

    it("two procedures of the workspace that run as one account, named by where they are and no more", async () => {
      for (const block of [undefined, OFF, ON]) {
        const cwd = workspace(block);
        const [one, other] = procedureConfigs(cwd);
        const shared = one.config.runtimeServiceAccounts.development;
        fs.writeFileSync(
          other.file,
          yaml.stringify({
            ...other.config,
            runtimeServiceAccounts: { development: shared },
          }),
        );
        const stand = gcloud(based());
        const at = ({ file }) => path.relative(cwd, path.dirname(file));
        for (const command of [check, setup])
          await assert.rejects(
            command({
              target: store,
              env: "development",
              project: P,
              account: OPERATOR,
              parent: PARENT,
              billingAccount: BILLING,
              cwd,
              run: stand.run,
            }),
            (error) =>
              error instanceof Refusal &&
              error.message ==
                `${at(one)} and ${at(other)} name the same runtime service account for development. Each procedure names the one it alone runs as under runtimeServiceAccounts in its own blossm.yaml.` &&
              !error.message.includes(shared),
          );
        assert.deepEqual(stand.ran, []);
      }
    });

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
        [
          `secrets describe ${CONNECTION}`,
          `secrets describe ${AUTH}`,
          // What fixed outbound may have left: not proved while its API
          // is off, which holds nothing back.
          ...EGRESS_READS,
        ],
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

    // A command that changes anything, as the stand-in counts them.
    const changing = (args) =>
      !/ (describe|list|get-iam-policy)( |$)/.test(args.join(" "));
    const resumed = async (state) => {
      const second = await ran(state, ON, {
        ...applying,
        ...(state.subnets[`${R}/${VPC}`] ? {} : { serviceSubnetRange: RANGE }),
      });
      // 3 where one secret was written by the run before, which only a
      // service can then show.
      assert([0, 3].includes(second.code), second.text);
      assert(second.seven.every(({ status }) => status != "DRIFT"));
      return second;
    };

    it("told to stop as any step begins, the viewer roles too, lets it finish, takes none after it, and when run again makes only what is left", async () => {
      for (let at = 0; at < CHANGES.length; at++) {
        const state = based();
        const stopping = new AbortController();
        let begun = 0;
        const first = await ran(state, ON, {
          ...flipping,
          signal: stopping.signal,
          wrap:
            (run) =>
            (args, ...rest) => {
              if (changing(args) && begun++ == at) stopping.abort();
              return run(args, ...rest);
            },
        });
        // The step that had begun is finished: the AUTH string, once read,
        // is stored by the same step.
        const done = at + 1 + (CHANGES[at] == AUTH_READ ? 1 : 0);
        assert.deepEqual(first.changes(), CHANGES.slice(0, done), CHANGES[at]);
        assert.equal(first.code, done == CHANGES.length ? 0 : 1, CHANGES[at]);
        const stopped = first.applied.findIndex(({ skipped }) => skipped);
        assert(
          stopped == -1 ||
            first.applied.slice(stopped).every(({ skipped }) => skipped),
          CHANGES[at],
        );
        const second = await resumed(state);
        // Between them, every change once and none twice.
        assert.deepEqual(
          [...first.changes(), ...second.changes()],
          CHANGES,
          CHANGES[at],
        );
        assert.deepEqual(
          state.materials.map(({ right }) => right),
          [true, true],
          CHANGES[at],
        );
      }
    });

    it("told to stop while it waits for the instance, stops waiting and stores nothing, and when run again waits on", async () => {
      const state = based();
      state.caching = 5;
      const stopping = new AbortController();
      const slept = [];
      const first = await ran(state, ON, {
        ...flipping,
        signal: stopping.signal,
        sleep: async (time) => {
          slept.push(time);
          if (slept.length == 2) stopping.abort();
        },
      });
      assert.equal(first.code, 1);
      const at = CHANGES.findIndex((line) => line.includes("instances create"));
      assert.deepEqual(first.changes(), CHANGES.slice(0, at + 1));
      assert.deepEqual(
        first.applied
          .slice(-3)
          .map(({ id, failed, skipped }) => [id, failed ?? skipped]),
        [
          ["cache:redis:ready", "creation still in progress"],
          ["cache:redis-material:connection", true],
          ["cache:redis-material:auth", true],
        ],
      );
      assert.deepEqual(state.materials, []);
      const second = await resumed(state);
      assert.deepEqual(second.changes(), CHANGES.slice(at + 1));
    });

    it("told to stop at the question of the billed instance, changes nothing whatever is typed", async () => {
      for (const typed of [ACCEPT, "", null]) {
        const state = based();
        const kept = JSON.stringify(state);
        const stopping = new AbortController();
        const result = await ran(state, ON, {
          ...flipping,
          signal: stopping.signal,
          ask: async () => {
            stopping.abort();
            return typed;
          },
        });
        assert.equal(result.code, 1);
        assert.deepEqual(result.changes(), []);
        assert.equal(JSON.stringify(state), kept);
      }
    });

    it("stops, and adds no other version, where a version's answer was lost and what is read afterwards proves nothing", async () => {
      for (const secret of [CONNECTION, AUTH]) {
        const state = whole();
        for (const each of [CONNECTION, AUTH])
          state.secrets[each].versions = [];
        state.faults[`secrets versions add ${secret}`] = (project, make) => {
          make();
          state.faults[`secrets versions list ${secret}`] = denied;
          throw silent();
        };
        const first = await ran(state, ON, applying);
        assert.equal(first.code, 2, first.text);
        assert.equal(first.by["cache:redis-material"].status, "UNKNOWN");
        const adds = (result) =>
          result.changes().filter((line) => line.includes("versions add"));
        assert.equal(adds(first).length, secret == CONNECTION ? 1 : 2);
        // After the connection's, the AUTH string is not even asked for.
        if (secret == CONNECTION) {
          assert(!first.lines.some((l) => l.includes("get-auth-string")));
          assert.deepEqual(state.secrets[AUTH].versions, []);
        }
        assert.equal(state.secrets[secret].versions.length, 1);
        // Run again while it still cannot be read: nothing is tried.
        delete state.faults[`secrets versions add ${secret}`];
        const again = await ran(state, ON, applying);
        assert.equal(again.code, 2);
        assert.deepEqual(again.changes(), []);
        assert.equal(state.secrets[secret].versions.length, 1);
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
    const blocked = async (taint, id, detail, state = whole()) => {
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
          (state) => (state.addresses[PSA].address = "192.0.2.0"),
          /^its range is not a private one$/,
        ],
        // Held against every range in the project, whoever chose it: the
        // service subnet's, another subnet's own or secondary range, and
        // another range set apart for a service.
        [
          "network:psa-range",
          (state) => (state.addresses[PSA].address = "10.20.0.0"),
          /^its range overlaps another in use in the project$/,
        ],
        [
          "network:psa-range",
          (state) =>
            (state.subnets[`${R}/other`] = {
              network: "other",
              range: "10.99.0.0/24",
              secondary: ["10.240.0.0/16"],
              access: false,
            }),
          /^its range overlaps another in use in the project$/,
        ],
        [
          "network:psa-range",
          (state) =>
            (state.addresses.other = {
              address: "10.240.0.0",
              prefixLength: 16,
              type: "INTERNAL",
              purpose: "VPC_PEERING",
              network: "other",
            }),
          /^its range overlaps another in use in the project$/,
        ],
        [
          "network:services-subnet",
          (state) =>
            (state.subnets["another-region/other"] = {
              network: "other",
              range: "10.20.0.128/25",
              access: false,
            }),
          /^its range overlaps another in use in the project$/,
        ],
        [
          "network:services-subnet",
          (state) =>
            (state.subnets[`${R}/other`] = {
              network: "other",
              range: "10.99.0.0/24",
              secondary: ["10.20.0.0/16"],
              access: false,
            }),
          /^its range overlaps another in use in the project$/,
        ],
        [
          "network:services-subnet",
          (state) =>
            (state.addresses.other = {
              address: "10.20.0.0",
              prefixLength: 20,
              type: "INTERNAL",
              purpose: "VPC_PEERING",
              network: "other",
            }),
          /^its range overlaps another in use in the project$/,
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

    it("a range, while any other range in the project cannot be read", async () => {
      for (const id of ["network:services-subnet", "network:psa-range"]) {
        const state = whole();
        delete state.firewalls[DENY];
        state.subnets[`${R}/other`] = {
          network: "other",
          range: "not a range",
          access: false,
        };
        const result = await ran(state, ON, applying);
        assert.equal(result.by[id].status, "UNKNOWN");
        assert.equal(
          result.by[id].detail,
          "the ranges in use in the project were not read",
        );
        assert.deepEqual(result.changes(), []);
      }
      // A range that is clear of every other is READY beside them.
      const clear = whole();
      clear.subnets["another-region/blossm-services"] = {
        network: "other",
        range: "10.30.0.0/24",
        secondary: ["10.31.0.0/24"],
        access: false,
      };
      clear.addresses.other = {
        address: "10.250.0.0",
        prefixLength: 24,
        type: "INTERNAL",
        purpose: "VPC_PEERING",
        network: "other",
      };
      const result = await ran(clear, ON);
      assert.equal(result.by["network:services-subnet"].status, "READY");
      assert.equal(result.by["network:psa-range"].status, "READY");
    });

    it("a secret whose version 1 was destroyed: it is a person's to remove, and no instance is made first", async () => {
      const spent = () => ({
        labels: {},
        etag: 1,
        versions: [{ number: 1, state: "DESTROYED" }],
        bindings: [],
      });
      for (const held of [[AUTH], [CONNECTION], [CONNECTION, AUTH]]) {
        const state = based();
        for (const secret of held) state.secrets[secret] = spent();
        const result = await ran(state, ON, flipping);
        assert.equal(result.by["cache:redis-material"].status, "DRIFT", held);
        assert.match(
          result.by["cache:redis-material"].detail,
          /^a secret's version 1 was destroyed, and its next would not be version 1: delete the secret by hand, and setup makes it again$/,
        );
        assert.equal(result.code, 1);
        // Nothing billed is made, and no version is ever added.
        assert.deepEqual(state.caches, {});
        for (const line of result.changes())
          assert(!/redis instances create|versions add/.test(line), line);
        for (const secret of held)
          assert.deepEqual(state.secrets[secret].versions, spent().versions);
      }
      // With the instance there, it is the same: version 2 is never made.
      const late = whole();
      late.secrets[AUTH].versions = [{ number: 1, state: "DESTROYED" }];
      await blocked(() => {}, "cache:redis-material", /was destroyed/, late);
    });

    it("a secret whose answer does not say exactly that Google chooses where it is kept", async () => {
      for (const [replication, status] of [
        [{ automatic: null }, "UNKNOWN"],
        [{ automatic: "yes" }, "UNKNOWN"],
        [{ automatic: {}, another: {} }, "UNKNOWN"],
        [{ automatic: {}, userManaged: { replicas: [] } }, "DRIFT"],
        [{ userManaged: { replicas: [{ location: R }] } }, "DRIFT"],
        [{ another: {} }, "DRIFT"],
      ]) {
        const state = whole();
        delete state.firewalls[DENY];
        state.secrets[CONNECTION].replication = replication;
        const result = await ran(state, ON, applying);
        assert.equal(
          result.by[`cache:redis-secret:${CONNECTION}`].status,
          status,
          JSON.stringify(replication),
        );
        assert.deepEqual(result.changes(), []);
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

    it("is both roles for the AUTH string alone, which is read from the instance and written to the secret", async () => {
      for (const role of ["roles/redis.admin", "roles/secretmanager.admin"]) {
        const state = whole();
        state.secrets[AUTH].versions = [];
        state.roles = state.roles.filter((held) => held != role);
        const result = await ran(state, ON, applying);
        assert.deepEqual(result.planned, ["cache:redis-material:auth"]);
        assert.equal(result.by.serviceNetworkAuthority.status, "MISSING");
        assert.equal(result.by.serviceNetworkAuthority.detail, `lacks ${role}`);
        // The string is not asked for by a run that could not store it.
        assert.deepEqual(result.changes(), []);
        assert(!result.lines.some((line) => line.includes("get-auth-string")));
      }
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
        ...Object.fromEntries(
          [...audit, ...EGRESS_AUDIT].map((id) => [id, "READY"]),
        ),
        serviceNetworkAuthority: "READY",
      });
      assert.deepEqual(reads(result), [
        `redis instances describe ${CACHE}`,
        `secrets describe ${CONNECTION}`,
        `secrets describe ${AUTH}`,
        ...EGRESS_READS,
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
      // Of Compute Engine, only what fixed outbound may have left.
      assert.deepEqual(
        [
          ...new Set(
            reads(result).filter((line) => line.startsWith("compute ")),
          ),
        ],
        EGRESS_READS,
      );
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

  describe("with fixed outbound off in a block that is there", () => {
    // The address and the NAT an earlier time on left behind.
    const left = () => egressed(whole());

    it("says the address and the NAT it left may still bill, and holds back neither setup nor a deployment", async () => {
      for (const block of [ON, OFF]) {
        const state = left();
        if (!block.redis) state.roles.push(...VIEWERS.slice(0, 3));
        const result = await ran(state, block, applying);
        assert.deepEqual(
          EGRESS_AUDIT.map((id) => result.by[id].status),
          ["EXTERNAL", "EXTERNAL"],
        );
        assert.match(
          result.by["network:egress-address"].detail,
          /may still be billed: remove it by hand/,
        );
        assert.equal(result.code, 3, result.text);
        assert.deepEqual(result.changes(), []);
        assert.match(result.text, /^RETAINED RESOURCES MAY STILL BILL$/m);
        // Neither the router nor the route is read while it is off.
        assert(
          !result.lines.some((line) => /routes list|routers list/.test(line)),
        );
      }
      // A deployment with the Redis switch on reads none of it.
      const stand = gcloud(left(), { ordered: false });
      await preflight({
        config: yaml.parse(
          fs.readFileSync(path.join(workspace(ON), "config.yaml"), "utf8"),
        ),
        env: "development",
        account: OPERATOR,
        run: stand.run,
        sleep: async () => {},
      });
      assert(!stand.ran.some((args) => args.includes(EGRESS)));
    });

    it("is READY where none of it is there, and proves nothing where it cannot be read", async () => {
      const none = await ran(whole(), ON);
      assert.deepEqual(
        EGRESS_AUDIT.map((id) => none.by[id].status),
        ["READY", "READY"],
      );
      assert(!none.text.includes("RETAINED"));
      const unread = left();
      unread.faults[`compute routers nats describe ${EGRESS}`] = denied;
      const result = await ran(unread, ON, applying);
      assert.equal(result.by["network:egress-nat"].status, "UNKNOWN");
      // It holds nothing back.
      assert.deepEqual(result.blocking, []);
      assert.equal(result.code, 2);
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
        // An event store is not attached, and holds nothing on either.
        [`cache:redis-access:${CONNECTION}:${store}`]: "READY",
        [`cache:redis-access:${AUTH}:${store}`]: "READY",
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

    // What the runtime identity of a procedure that is not attached still
    // holds on the cache's two secrets: given by a build while it was
    // attached, taken back by none, and a person's to remove.
    describe("of a procedure that is not attached to the cache", () => {
      const runtime = () =>
        `serviceAccount:${
          yaml.parse(
            fs.readFileSync(path.join(starter, store, "blossm.yaml"), "utf8"),
          ).runtimeServiceAccounts.development
        }`;
      const reading = (members, condition) => ({
        role: "roles/secretmanager.secretAccessor",
        members,
        ...(condition && { condition }),
      });
      const access = ({ seven }) =>
        Object.fromEntries(
          seven
            .filter(({ id }) => id.startsWith("cache:redis-access:"))
            .map(({ id, status }) => [id, status]),
        );
      const rows = (status) => ({
        [`cache:redis-access:${CONNECTION}:${store}`]: status,
        [`cache:redis-access:${AUTH}:${store}`]: status,
      });

      it("says its runtime identity still reads a secret, for a person to remove, whichever way the switch is, and never says who", async () => {
        for (const block of [OFF, ON]) {
          const state = whole();
          for (const secret of [CONNECTION, AUTH])
            state.secrets[secret].bindings.push(reading([runtime()]));
          const kept = JSON.stringify(state);
          const found = await checked(state, block);
          assert.deepEqual(access(found), rows("EXTERNAL"));
          const row = found.seven.find(
            ({ id }) => id == `cache:redis-access:${AUTH}:${store}`,
          );
          assert.equal(row.what, `access of ${store} to Redis secret ${AUTH}`);
          assert.equal(
            row.detail,
            "its runtime identity may still read this secret: remove that by hand once no revision of it receives traffic",
          );
          assert.equal(row.actions, undefined);
          assert(!found.text.includes(runtime().split(":")[1]));
          // Read, and nothing changed.
          assert.equal(JSON.stringify(state), kept);
        }
      });

      it("is READY where it holds nothing, another holds it, it holds it only under a condition, or the secret is not there, and says absent only of a secret", async () => {
        const other = "serviceAccount:other@example-project.test";
        const conditional = reading([runtime()], {
          expression: "false",
          title: "never",
        });
        const details = async (state) => {
          const found = await checked(state, OFF);
          assert.deepEqual(access(found), rows("READY"));
          // Neither who holds it nor under what is said.
          assert(!found.text.includes("never"));
          return [
            ...new Set(
              found.seven
                .filter(({ id }) => id.startsWith("cache:redis-access:"))
                .map(({ detail }) => detail),
            ),
          ];
        };
        // Not held, and held only under a condition: READY by the same
        // rule, which says only what it looked for and never "none".
        for (const bindings of [[], [reading([other])], [conditional]]) {
          const state = whole();
          for (const secret of [CONNECTION, AUTH])
            state.secrets[secret].bindings.push(...bindings);
          assert.deepEqual(await details(state), [
            "no unconditional binding given by a deployment remains",
          ]);
        }
        const none = based();
        none.roles.push(...VIEWERS);
        assert.deepEqual(await details(none), [
          "none: the secret is not there",
        ]);
      });

      it("proves nothing where the secret's policy cannot be read", async () => {
        const state = whole();
        state.faults[`secrets get-iam-policy ${AUTH}`] = denied;
        const found = await checked(state, OFF);
        assert.equal(
          access(found)[`cache:redis-access:${AUTH}:${store}`],
          "UNKNOWN",
        );
      });

      it("has no row for a procedure that is attached", async () => {
        const cwd = workspace(ON);
        const attached = procedureConfigs(cwd).find(
          ({ config }) => config.procedure == "command",
        );
        const at = path.relative(cwd, path.dirname(attached.file));
        const stand = gcloud(whole(), { ordered: false });
        const found = await check({
          target: at,
          env: "development",
          account: OPERATOR,
          cwd,
          run: stand.run,
          sleep: async () => {},
        });
        const of = found.rows
          .filter(({ id }) => `${id}`.startsWith("cache:redis-access:"))
          .map(({ id }) => id.split(":").pop());
        assert(of.length);
        assert(!of.includes(at));
      });

      it("has no row with no block in config.yaml, and reads no secret's policy for it", async () => {
        const state = whole();
        for (const secret of [CONNECTION, AUTH])
          state.secrets[secret].bindings.push(reading([runtime()]));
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
        assert(
          !stand.ran.some((args) => args.join(" ").includes("blossm-redis-")),
        );
      });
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
    const flown = async (state, block, account = OPERATOR) => {
      const stand = gcloud(state, { ordered: false });
      const kept = JSON.stringify(state);
      const result = await preflight({
        config: config(block),
        env: "development",
        account,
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
      // Every read names the account it is made as.
      assert(lines.length > 10);
      for (const line of lines)
        assert(line.endsWith(` --account=${OPERATOR}`), line);
    });

    it("refuses, with nothing read, where the switch is on and no account is named to read as", async () => {
      for (const account of ["", null]) {
        const { result, lines } = await flown(whole(), ON, account);
        assert.equal(
          result,
          "Nothing was deployed: config.yaml has the Redis switch on, so the project is read first, and no account was named to read it as. Deploy with --account <operator>.",
        );
        assert.deepEqual(lines, []);
      }
    });

    it("refuses where setup has not run, or what it made has changed or cannot be read, by the row and nothing it holds", async () => {
      const guidance =
        /^Nothing was deployed: config\.yaml has the Redis switch on, and the project is not ready for it\. .*\. Run "\$\(yarn --silent bin blossm\)" project setup --apply, then deploy again\.$/;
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

    it("clears what a command that carries the AUTH string had printed before it failed, however it failed", async () => {
      const cleared = (printed) => printed.every((byte) => byte == 0);
      // It printed some of the string and then failed.
      const partial = Buffer.from("0f0e0d0c-0b0a-49");
      await assert.rejects(
        spawned(
          ["a"],
          (file, args, options, done) => {
            setImmediate(() =>
              done(
                Object.assign(new Error("exit 1"), { code: 1 }),
                partial,
                "",
              ),
            );
            return { stdin: { on: () => {}, end: () => {} } };
          },
          undefined,
          { secret: true },
        ),
        /^Error: exit 1$/,
      );
      assert(cleared(partial));
      // It answered, and its input had not been written whole.
      for (const fails of ["error", undefined]) {
        const printed = Buffer.from("0f0e0d0c-0b0a-4908-8706-050403020100\n");
        await assert.rejects(
          spawned(
            ["b"],
            (file, args, options, done) => ({
              stdin: {
                on: (event, heard) => event == fails && heard(new Error()),
                end: () => setImmediate(() => done(null, printed, "")),
              },
            }),
            Buffer.from("input"),
            { secret: true },
          ),
          /^Error: The command's input was not written whole\.$/,
        );
        assert(cleared(printed), `${fails}`);
      }
      // What an ordinary command printed is text, and is left as it was.
      await assert.rejects(
        spawned(["c"], (file, args, options, done) => {
          setImmediate(() => done(new Error("exit 1"), "text", ""));
          return { stdin: { on: () => {}, end: () => {} } };
        }),
      );
    });
  });

  describe("fixed outbound", () => {
    // Every change the fixed outbound switch has setup make on its own,
    // written out here apart from the contract, in its order.
    const EGRESS_ON = { redis: false, fixedEgress: true };
    const BOTH = { redis: true, fixedEgress: true };
    const ACCEPT_EGRESS = `CREATE ${EGRESS} IN ${P}`;
    const accepting = async (question) =>
      question.includes(EGRESS) ? ACCEPT_EGRESS : ACCEPT;
    const line = (words) => `${of(words)} --format=none`;
    const ENABLE_EGRESS = line(`services enable ${COMPUTE} ${REDIS}`);
    const ROUTER = line(
      `compute routers create ${EGRESS} --region=${R} --network=${VPC}`,
    );
    const ADDRESS = line(
      `compute addresses create ${EGRESS} --region=${R} --network-tier=PREMIUM`,
    );
    const NAT = line(
      `compute routers nats create ${EGRESS} --router=${EGRESS} --region=${R} --nat-external-ip-pool=${EGRESS} --nat-custom-subnet-ip-ranges=${VPC}:ALL --endpoint-types=ENDPOINT_TYPE_VM --min-ports-per-vm=64`,
    );
    const OUTBOUND = [ROUTER, ADDRESS, NAT];
    const EGRESS_CHANGES = [
      ENABLE_EGRESS,
      ...VIEWERS.slice(0, 3).map(viewer),
      ...MAKES.slice(0, 2),
      ...OUTBOUND,
    ];
    const OUTBOUND_ACTIONS = [
      "network:egress-router",
      "network:egress-address",
      "network:egress-nat",
    ];
    const EGRESS_ACTIONS = [
      "network:apis",
      ...VIEWERS.slice(0, 3).map((role) => `operatorNetworkRoles:${role}`),
      "network:services-vpc",
      "network:services-subnet",
      ...OUTBOUND_ACTIONS,
    ];
    const EGRESS_ROWS = [
      "network:internet-route",
      ...OUTBOUND_ACTIONS,
      "network:egress-observation",
    ];
    const REDIS_AUDIT = [
      "cache:redis",
      `cache:redis-secret:${CONNECTION}`,
      `cache:redis-secret:${AUTH}`,
    ];
    const egress = (state) =>
      ran(state, EGRESS_ON, { ...flipping, ask: accepting });
    // The whole of what fixed outbound asks for, the operator able to read
    // it, and nothing of Redis.
    const outbound = () => {
      const state = egressed(based());
      state.roles.push(...VIEWERS.slice(0, 3));
      return state;
    };
    const ready = (result, also = {}) =>
      assert.deepEqual(statuses(result), {
        ...Object.fromEntries(result.seven.map(({ id }) => [id, "READY"])),
        "network:egress-observation": "EXTERNAL",
        ...also,
      });

    it("plans every step at once on its own, says no address, and asks for the address to be accepted before it is reserved", async () => {
      const state = based();
      const kept = JSON.stringify(state);
      const result = await ran(state, EGRESS_ON);
      assert.equal(result.code, 1, result.text);
      assert.deepEqual(result.planned, EGRESS_ACTIONS);
      assert.deepEqual(
        result.seven.map(({ id }) => id),
        [
          "network:apis",
          "operatorNetworkRoles",
          "network:services-vpc",
          "network:services-subnet",
          ...REDIS_AUDIT,
          ...EGRESS_ROWS,
          "serviceNetworkAuthority",
        ],
      );
      // The route comes with the network, and is not made.
      assert.deepEqual(result.by["network:internet-route"].actions, [
        "network:services-vpc",
      ]);
      assert.deepEqual(result.changes(), []);
      assert.equal(JSON.stringify(state), kept);
      for (const said of [
        `gcloud compute routers create ${EGRESS} --region=${R} --network=${VPC} --project=${P} --account=<selected-account> --format=none`,
        `gcloud compute addresses create ${EGRESS} --region=${R} --network-tier=PREMIUM --project=${P} --account=<selected-account> --format=none`,
        `gcloud compute routers nats create ${EGRESS} --router=${EGRESS} --region=${R} --nat-external-ip-pool=${EGRESS} --nat-custom-subnet-ip-ranges=${VPC}:ALL --endpoint-types=ENDPOINT_TYPE_VM --min-ports-per-vm=64 --project=${P} --account=<selected-account> --format=none`,
        "A regional external address begins billing as soon as it is reserved, and bills until it is released. Cloud NAT adds charges for what it serves.",
        `Apply will require: ${ACCEPT_EGRESS}`,
      ])
        assert(result.text.includes(said), `${said}\n${result.text}`);
      assert(!result.text.includes("Memorystore"));
    });

    it("makes it all in order, reading the project afresh after each step, and leaves only the address's use to a person", async () => {
      const state = based();
      const questions = [];
      const result = await ran(state, EGRESS_ON, {
        ...flipping,
        ask: async (question) => {
          questions.push(question);
          return accepting(question);
        },
      });
      assert.equal(result.code, 3, result.text);
      assert.deepEqual(result.changes(), EGRESS_CHANGES);
      assert.deepEqual(
        result.applied.map(({ id, failed, skipped }) => [id, failed, skipped]),
        EGRESS_ACTIONS.map((id) => [id, undefined, undefined]),
      );
      ready(result);
      assert.equal(questions.length, 1);
      assert(questions[0].includes(ACCEPT_EGRESS));
      assert.deepEqual(state.caches, {});
      assert.deepEqual(state.regional[`${R}/${EGRESS}`].users.length, 1);
      // Again, there is nothing to do.
      for (const options of [{}, applying]) {
        const again = await ran(state, EGRESS_ON, options);
        assert.equal(again.code, 3, again.text);
        assert.deepEqual(again.changes(), []);
        ready(again);
      }
    });

    it("applies nothing where the address is not accepted", async () => {
      for (const typed of [ACCEPT, "yes", null]) {
        const state = based();
        const kept = JSON.stringify(state);
        const result = await ran(state, EGRESS_ON, {
          ...flipping,
          ask: async () => typed,
        });
        assert.equal(result.code, 1);
        assert.match(
          result.text,
          new RegExp(
            `^Nothing was changed: the address was not accepted\\. It is accepted at a terminal, by typing exactly: CREATE blossm-egress IN ${P}$`,
            "m",
          ),
        );
        assert.deepEqual(result.changes(), []);
        assert.equal(JSON.stringify(state), kept);
      }
    });

    it("with both switches on at once, makes the cache's part and then outbound's, each billed thing accepted first", async () => {
      const state = based();
      const questions = [];
      const result = await ran(state, BOTH, {
        ...flipping,
        ask: async (question) => {
          questions.push(question);
          return accepting(question);
        },
      });
      // The address's use is left to a person.
      assert.equal(result.code, 3, result.text);
      assert.deepEqual(result.changes(), [...CHANGES, ...OUTBOUND]);
      assert.deepEqual(
        result.applied.map(({ id }) => id),
        [...ACTIONS, ...OUTBOUND_ACTIONS],
      );
      assert.deepEqual(
        questions.map((question) => question.includes(EGRESS)),
        [false, true],
      );
      // Run again, both are whole, and what is left is a person's.
      const again = await ran(state, BOTH, applying);
      assert.equal(again.code, 3, again.text);
      assert.deepEqual(again.changes(), []);
      ready(again, { "cache:redis-material": "EXTERNAL" });
    });

    it("turned on after Redis, makes only its own part, on the network Redis made", async () => {
      const state = whole();
      const result = await ran(state, BOTH, {
        ...applying,
        ask: accepting,
      });
      assert.equal(result.code, 3, result.text);
      assert.deepEqual(result.changes(), OUTBOUND);
      ready(result, { "cache:redis-material": "EXTERNAL" });
      // No range is taken: the subnet is there.
      const ranged = await ran(state, BOTH, flipping);
      assert.match(ranged.text, /--service-subnet-range is given only when/);
    });

    it("with Redis turned on after it, makes only Redis's part, on the network it made", async () => {
      const state = outbound();
      const result = await ran(state, BOTH, applying);
      assert.equal(result.code, 3, result.text);
      assert.deepEqual(result.changes(), [
        ENABLE,
        viewer(VIEWERS[3]),
        ...MAKES.slice(2),
        AUTH_READ,
        LAST,
      ]);
      ready(result);
      assert.deepEqual(Object.keys(state.networks), [VPC]);
    });

    it("turning either off leaves the other as it was, and says what the one turned off left", async () => {
      const both = () => {
        const state = egressed(whole());
        return state;
      };
      const redisOff = await ran(both(), EGRESS_ON, applying);
      assert.deepEqual(redisOff.changes(), []);
      assert.deepEqual(
        REDIS_AUDIT.map((id) => redisOff.by[id].status),
        ["EXTERNAL", "EXTERNAL", "EXTERNAL"],
      );
      for (const id of EGRESS_ROWS.slice(0, -1))
        assert.equal(redisOff.by[id].status, "READY", id);
      assert.equal(redisOff.by["network:services-subnet"].status, "READY");
      assert.match(redisOff.text, /^RETAINED RESOURCES MAY STILL BILL$/m);
      const egressOff = await ran(both(), ON, applying);
      assert.deepEqual(egressOff.changes(), []);
      assert.deepEqual(
        ["network:egress-address", "network:egress-nat"].map(
          (id) => egressOff.by[id].status,
        ),
        ["EXTERNAL", "EXTERNAL"],
      );
      assert.equal(egressOff.by["cache:redis"].status, "READY");
      assert.match(egressOff.text, /^RETAINED RESOURCES MAY STILL BILL$/m);
      // The router, free, is not looked for once its switch is off.
      assert(
        !egressOff.lines.some((line) => /routers list|routes list/.test(line)),
      );
    });

    it("says, once it has made its part, what Redis left behind and what it could not read of it", async () => {
      const state = whole();
      const result = await ran(state, EGRESS_ON, {
        ...applying,
        ask: accepting,
      });
      assert.deepEqual(result.changes(), OUTBOUND);
      assert.match(result.text, /^Changed:$/m);
      assert.match(result.text, /^RETAINED RESOURCES MAY STILL BILL$/m);
      assert(!/^Every row is READY\.$/m.test(result.text), result.text);
      // And where what Redis left cannot be read after the changes.
      const unread = whole();
      unread.faults[`redis instances describe ${CACHE}`] = (
        state,
        make,
        usual,
      ) => {
        if (state.routers[`${R}/${EGRESS}`]?.nats[EGRESS]) throw denied;
        return usual();
      };
      const after = await ran(unread, EGRESS_ON, {
        ...applying,
        ask: accepting,
      });
      assert.equal(after.by["cache:redis"].status, "UNKNOWN", after.text);
      assert.equal(after.code, 2);
      assert.match(
        after.text,
        /^Not every row is READY: some could not be read, as said above\.$/m,
      );
      assert(!/^Every row is READY\.$/m.test(after.text), after.text);
    });

    describe("a run that is interrupted", () => {
      const words = (line) =>
        line
          .split(" ")
          .filter((word) => !word.startsWith("--"))
          .join(" ");
      const resume = async (state) => {
        const second = await ran(state, EGRESS_ON, {
          ...applying,
          ask: accepting,
          ...(state.subnets[`${R}/${VPC}`]
            ? {}
            : { serviceSubnetRange: RANGE }),
        });
        assert.equal(second.code, 3, second.text);
        assert(second.seven.every(({ status }) => status != "DRIFT"));
        return second;
      };
      const once = (state) =>
        assert.deepEqual(
          [Object.keys(state.regional), Object.keys(state.routers)],
          [[`${R}/${EGRESS}`], [`${R}/${EGRESS}`]],
        );

      it("at any step, changes nothing after it, and when run again makes only what is left, each thing once", async () => {
        for (const target of [
          ...new Set(
            EGRESS_CHANGES.filter((line) => !line.startsWith("projects ")).map(
              words,
            ),
          ),
        ]) {
          const state = based();
          state.faults[target] = denied;
          const first = await egress(state);
          assert.notEqual(first.code, 3, target);
          const failed = first.applied.findIndex(({ failed }) => failed);
          assert(failed != -1, target);
          assert(
            first.applied.slice(failed + 1).every(({ skipped }) => skipped),
            target,
          );
          delete state.faults[target];
          const second = await resume(state);
          const all = [...first.changes(), ...second.changes()];
          assert.deepEqual(
            all.filter((line, at) => all.indexOf(line) == at),
            EGRESS_CHANGES,
            target,
          );
          once(state);
        }
      });

      it("takes a step whose answer was lost as done, by what is read afterwards, and never makes it twice", async () => {
        for (const target of OUTBOUND.map(words)) {
          const state = based();
          state.faults[target] = (project, make) => {
            make();
            throw silent();
          };
          const result = await egress(state);
          assert.equal(result.code, 3, `${target}\n${result.text}`);
          assert.deepEqual(
            result.applied.filter(({ failed, skipped }) => failed || skipped),
            [],
            target,
          );
          assert.deepEqual(result.changes(), EGRESS_CHANGES, target);
        }
      });

      it("told to stop as any step begins, lets it finish, takes none after it, and when run again makes only what is left", async () => {
        const changing = (args) =>
          !/ (describe|list|get-iam-policy)( |$)/.test(args.join(" "));
        for (let at = 0; at < EGRESS_CHANGES.length; at++) {
          const state = based();
          const stopping = new AbortController();
          let begun = 0;
          const first = await ran(state, EGRESS_ON, {
            ...flipping,
            ask: accepting,
            signal: stopping.signal,
            wrap:
              (run) =>
              (args, ...rest) => {
                if (changing(args) && begun++ == at) stopping.abort();
                return run(args, ...rest);
              },
          });
          assert.deepEqual(
            first.changes(),
            EGRESS_CHANGES.slice(0, at + 1),
            EGRESS_CHANGES[at],
          );
          const second =
            at + 1 == EGRESS_CHANGES.length ? first : await resume(state);
          assert.deepEqual(
            [...first.changes(), ...(second == first ? [] : second.changes())],
            EGRESS_CHANGES,
            EGRESS_CHANGES[at],
          );
          once(state);
        }
      });

      it("told to stop at the question of the address, changes nothing whatever is typed", async () => {
        for (const typed of [ACCEPT_EGRESS, "", null]) {
          const state = based();
          const kept = JSON.stringify(state);
          const stopping = new AbortController();
          const result = await ran(state, EGRESS_ON, {
            ...flipping,
            signal: stopping.signal,
            ask: async () => {
              stopping.abort();
              return typed;
            },
          });
          assert.equal(result.code, 1);
          assert.deepEqual(result.changes(), []);
          assert.equal(JSON.stringify(state), kept);
        }
      });

      it("stops before the NAT where the address's answer was lost and it cannot then be read, and never reserves another", async () => {
        const state = based();
        const read = `compute addresses describe ${EGRESS}`;
        state.faults[words(ADDRESS)] = (project, make) => {
          make();
          state.faults[read] = denied;
          throw silent();
        };
        const first = await egress(state);
        assert.equal(first.code, 2, first.text);
        assert.equal(first.by["network:egress-address"].status, "UNKNOWN");
        assert.deepEqual(first.changes(), EGRESS_CHANGES.slice(0, -1));
        // Again while it still cannot be read: nothing is tried.
        delete state.faults[words(ADDRESS)];
        const again = await ran(state, EGRESS_ON, {
          ...applying,
          ask: accepting,
        });
        assert.equal(again.code, 2, again.text);
        assert.deepEqual(again.changes(), []);
        // Once it can, only the NAT is left.
        delete state.faults[read];
        const last = await ran(state, EGRESS_ON, {
          ...applying,
          ask: accepting,
        });
        assert.equal(last.code, 3, last.text);
        assert.deepEqual(last.changes(), [NAT]);
        once(state);
      });
    });

    describe("what it never changes, and reserves no address over", () => {
      // Only the network and subnet there, and something in the way.
      const blocked = async (taint, id, detail) => {
        const state = egressed(based());
        state.roles.push(...VIEWERS.slice(0, 3));
        delete state.regional[`${R}/${EGRESS}`];
        state.routers[`${R}/${EGRESS}`].nats = {};
        taint(state);
        const result = await ran(state, EGRESS_ON, {
          ...applying,
          ask: accepting,
        });
        assert.equal(result.by[id].status, "DRIFT", result.text);
        assert.match(result.by[id].detail, detail);
        assert.equal(result.code, 1);
        assert.deepEqual(result.changes(), []);
        assert.equal(state.regional[`${R}/${EGRESS}`], undefined);
      };

      it("a route, a router or a NAT that conflicts", async () => {
        const router = (state) => state.routers[`${R}/${EGRESS}`];
        for (const [id, taint, detail] of [
          [
            "network:internet-route",
            (state) => (state.routes = []),
            /no untagged default route to the internet/,
          ],
          [
            "network:internet-route",
            (state) =>
              state.routes.push({
                name: "elsewhere",
                network: VPC,
                destRange: "0.0.0.0/0",
                priority: 10,
                hop: "10.20.0.9",
              }),
            /another default route is taken before/,
          ],
          [
            "network:egress-router",
            (state) => (router(state).network = "other"),
            /not of the network blossm-services/,
          ],
          // Another NAT, of another name, that already translates the
          // subnet: no room for ours.
          [
            "network:egress-router",
            (state) =>
              (state.routers[`${R}/theirs`] = {
                network: VPC,
                nats: {
                  "their-nat": {
                    pool: ["theirs"],
                    ranges: "ALL_SUBNETWORKS_ALL_IP_RANGES",
                    endpoints: ["ENDPOINT_TYPE_VM"],
                    ports: 64,
                  },
                },
              }),
            /another Public NAT already translates blossm-services: theirs\/their-nat/,
          ],
          [
            "network:egress-router",
            (state) =>
              (router(state).nats.other = {
                pool: ["other"],
                subnets: [VPC],
                endpoints: ["ENDPOINT_TYPE_VM"],
                ports: 64,
              }),
            /another Public NAT already translates blossm-services: blossm-egress\/other/,
          ],
          [
            "network:egress-nat",
            (state) =>
              (router(state).nats[EGRESS] = {
                pool: ["other"],
                subnets: [VPC],
                endpoints: ["ENDPOINT_TYPE_VM"],
                ports: 64,
              }),
            /its address is not blossm-egress alone/,
          ],
        ])
          await blocked(taint, id, detail);
      });

      it("but a NAT of another network is no matter", async () => {
        const state = based();
        state.routers[`${R}/theirs`] = {
          network: "another",
          nats: {
            "their-nat": {
              pool: ["theirs"],
              ranges: "ALL_SUBNETWORKS_ALL_IP_RANGES",
              endpoints: ["ENDPOINT_TYPE_VM"],
              ports: 64,
            },
          },
        };
        const result = await egress(state);
        assert.equal(result.code, 3, result.text);
        assert.deepEqual(result.changes(), EGRESS_CHANGES);
      });

      it("an address that is in another tier or used by something else", async () => {
        for (const [taint, detail] of [
          [{ tier: "STANDARD", users: [] }, /not of the Premium tier/],
          [
            {
              tier: "PREMIUM",
              users: [
                `https://www.googleapis.com/compute/v1/projects/${P}/zones/${R}-b/instances/vm`,
              ],
            },
            /not used by the router blossm-egress alone/,
          ],
        ]) {
          const state = outbound();
          state.routers[`${R}/${EGRESS}`].nats = {};
          Object.assign(state.regional[`${R}/${EGRESS}`], taint);
          const result = await ran(state, EGRESS_ON, applying);
          assert.equal(result.by["network:egress-address"].status, "DRIFT");
          assert.match(result.by["network:egress-address"].detail, detail);
          assert.deepEqual(result.changes(), []);
        }
      });
    });

    it("asks only for the network admin role while only the NAT is left", async () => {
      const state = outbound();
      state.routers[`${R}/${EGRESS}`].nats = {};
      state.regional[`${R}/${EGRESS}`].users = [];
      state.roles = state.roles.filter(
        (role) => role != "roles/compute.networkAdmin",
      );
      const result = await ran(state, EGRESS_ON, applying);
      assert.deepEqual(result.planned, ["network:egress-nat"]);
      assert.equal(result.by.serviceNetworkAuthority.status, "MISSING");
      assert.equal(
        result.by.serviceNetworkAuthority.detail,
        "lacks roles/compute.networkAdmin",
      );
      assert.deepEqual(result.changes(), []);
    });

    it("is read by the check, which leaves the address's use to a person", async () => {
      const stand = gcloud(outbound(), { ordered: false });
      const found = await check({
        target: store,
        env: "development",
        account: OPERATOR,
        cwd: workspace(EGRESS_ON),
        run: stand.run,
        sleep: async () => {},
      });
      const text = report(found.rows, found);
      said.push(text, JSON.stringify(found.rows));
      everyRun.push(...stand.ran.map((args) => args.join(" ")));
      const seven = found.rows.filter(slice7);
      assert.deepEqual(
        Object.fromEntries(
          seven
            .filter(({ id }) => /^network:/.test(id))
            .map(({ id, status }) => [id, status]),
        ),
        {
          "network:apis": "READY",
          "network:services-vpc": "READY",
          "network:services-subnet": "READY",
          "network:internet-route": "READY",
          "network:egress-router": "READY",
          "network:egress-address": "READY",
          "network:egress-nat": "READY",
          "network:egress-observation": "EXTERNAL",
        },
      );
      assert.equal(capabilities.fixedEgress, "bootstrap");
    });

    describe("a deployment, before it changes anything", () => {
      const flown = async (state, block, account = OPERATOR) => {
        const stand = gcloud(state, { ordered: false });
        const result = await preflight({
          config: yaml.parse(
            fs.readFileSync(path.join(workspace(block), "config.yaml"), "utf8"),
          ),
          env: "development",
          account,
          run: stand.run,
          sleep: async () => {},
        }).then(
          () => undefined,
          (error) => error.message,
        );
        const lines = stand.ran.map((args) => args.join(" "));
        everyRun.push(...lines);
        if (result) said.push(result);
        assert.deepEqual(stand.changes(), []);
        return { result, lines };
      };

      it("goes ahead where setup has run, and reads nothing of what Redis may have left", async () => {
        const { result, lines } = await flown(outbound(), EGRESS_ON);
        assert.equal(result, undefined);
        assert(
          lines.some((line) =>
            line.startsWith("compute routers nats describe"),
          ),
        );
        assert(!lines.some((line) => line.includes(CACHE)));
        for (const line of lines)
          assert(line.endsWith(` --account=${OPERATOR}`), line);
        const both = await flown(egressed(whole()), BOTH);
        assert.equal(both.result, undefined);
      });

      it("refuses where setup has not run, or what it made has changed, and where no account is named", async () => {
        const none = await flown(based(), EGRESS_ON);
        assert.match(
          none.result,
          /^Nothing was deployed: config\.yaml has the fixed outbound switch on, and the project is not ready for it\. .*Cloud NAT blossm-egress is MISSING.*\. Run "\$\(yarn --silent bin blossm\)" project setup --apply, then deploy again\.$/,
        );
        const drifted = outbound();
        drifted.regional[`${R}/${EGRESS}`].tier = "STANDARD";
        assert.match(
          (await flown(drifted, EGRESS_ON)).result,
          /outbound address blossm-egress is DRIFT: not of the Premium tier/,
        );
        assert.match(
          (await flown(whole(), BOTH)).result,
          /^Nothing was deployed: config\.yaml has the Redis and fixed outbound switches on/,
        );
        const unnamed = await flown(outbound(), EGRESS_ON, "");
        assert.equal(
          unnamed.result,
          "Nothing was deployed: config.yaml has the fixed outbound switch on, so the project is read first, and no account was named to read it as. Deploy with --account <operator>.",
        );
        assert.deepEqual(unnamed.lines, []);
      });
    });
  });

  describe("across every test above", () => {
    it("ran every command as the operator, and none as whichever account gcloud is set to", () => {
      for (const line of everyRun)
        assert.equal(
          line
            .split(" ")
            .filter((arg) => arg.startsWith("--account="))
            .join(),
          `--account=${OPERATOR}`,
          line,
        );
      // Fixed outbound's own changes among them.
      for (const verb of [
        "compute routers create",
        "compute addresses create",
        "compute routers nats create",
      ])
        assert(
          everyRun.some((line) => line.startsWith(verb)),
          verb,
        );
    });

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
        EGRESS_ADDRESS,
        "203.0.113.",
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
