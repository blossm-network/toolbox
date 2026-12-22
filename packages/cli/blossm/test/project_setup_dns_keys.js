import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import yaml from "yaml";

import { apis, changes, changesFor, names } from "@blossm/gcp-project-contract";
import hash from "@blossm/operation-hash";
import operationShortName from "@blossm/operation-short-name";

import { Refusal } from "../src/project/load.js";
import mutator from "../src/project/setup/gcloud.js";
import { check } from "../src/project/check/index.js";
import { setup } from "../src/project/setup/index.js";
import writeBuild from "../../utils/merge_cli_template/src/write_build/index.js";
import { cliDir } from "./load.js";
import { PARENT, denied, failure } from "./project_check_stand_in.js";
import {
  BILLING,
  BUILD,
  LEAK,
  N,
  OPERATOR,
  P,
  POLICY,
  R,
  SIGNING,
  aborted,
  builder,
  gcloud,
  keyExists,
  looks,
  made,
  member,
  reached,
  settled,
  silent,
  zoneEtag,
  zoneExists,
  zoned,
} from "./project_setup_stand_in.js";

// `blossm project setup` for a gateway whose procedures declare keys they
// sign with: the DNS zone of the environment's domain, the build
// identity's role on it, and the key rings and signing keys, with gcloud
// stood in for by a made-up project. No test runs gcloud: every one hands
// setup the stand-in, and while this file runs the first `gcloud` on the
// PATH is one that only writes down that it was reached, which the last
// test holds to never having happened. No zone, ring or key is made
// anywhere but in the stand-in.
const bin = path.join(cliDir, "blossm/bin/blossm");
const bird = "services/animals/domains/bird";
const gateway = `${bird}/command_gateway`;
const chirp = `${bird}/commands/chirp`;
const ZONE = "development-example-test";
const DOMAIN = "development.example.test";
// What the workspace's procedures sign with, by location, ring and name,
// in the order setup sees to them.
const KEYS = [
  "global/jwt/access",
  "global/jwt/challenge",
  "us-east1/audit/access",
];
const REACH = { zone: ZONE, keys: KEYS };
const DESCRIBED = `dns managed-zones describe ${ZONE}`;
const ZONE_POLICY = `dns managed-zones get-iam-policy ${ZONE}`;
const SET = `dns managed-zones set-iam-policy ${ZONE}`;
const JWT = "kms keyrings describe jwt --location=global";
const ACCESS = "kms keys describe access --keyring=jwt --location=global";
const made_ = [];
const temporary = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made_.push(dir);
  return dir;
};

// Every change setup may make here, each as the command that does it
// without its account, written out and not worked out from the contract.
// The policy is set from a file whose place only a run has.
const SIGNED =
  "--purpose=asymmetric-signing --default-algorithm=pq-sign-ml-dsa-65";
const whole = (line) => `${line} --project=${P} --format=none`;
const ZONED = whole(
  `dns managed-zones create ${ZONE} --dns-name=${DOMAIN}. --visibility=public --dnssec-state=on`,
);
const GRANTED =
  /^dns managed-zones set-iam-policy development-example-test --policy-file=\S+ --project=example-network-development --format=none$/;
const RINGED = {
  jwt: whole("kms keyrings create jwt --location=global"),
  audit: whole("kms keyrings create audit --location=us-east1"),
};
const KEYED = {
  "global/jwt/access": whole(
    `kms keys create access --keyring=jwt --location=global ${SIGNED}`,
  ),
  "global/jwt/challenge": whole(
    `kms keys create challenge --keyring=jwt --location=global ${SIGNED}`,
  ),
  "us-east1/audit/access": whole(
    `kms keys create access --keyring=audit --location=us-east1 ${SIGNED}`,
  ),
};
const AFTER_ZONE = [
  RINGED.jwt,
  KEYED["global/jwt/access"],
  KEYED["global/jwt/challenge"],
  RINGED.audit,
  KEYED["us-east1/audit/access"],
];
const MANIFEST = [
  "Permanent KMS resources:",
  `  ring projects/${P}/locations/global/keyRings/jwt`,
  `  key  projects/${P}/locations/global/keyRings/jwt/cryptoKeys/access purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65`,
  `  key  projects/${P}/locations/global/keyRings/jwt/cryptoKeys/challenge purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65`,
  `  ring projects/${P}/locations/us-east1/keyRings/audit`,
  `  key  projects/${P}/locations/us-east1/keyRings/audit/cryptoKeys/access purpose ASYMMETRIC_SIGN algorithm PQ_SIGN_ML_DSA_65`,
].join("\n");
const ROWS = [
  `DNS zone ${ZONE}`,
  "build identity administers the zone",
  "key ring jwt",
  "key jwt/access",
  "key jwt/challenge",
  "key ring audit in us-east1",
  "key audit/access in us-east1",
];

// The workspace, as init writes it, with no store kept in PostgreSQL, its
// number written, and the keys its procedures declare: the gateway
// verifies with the key its command signs with, the command signs with
// two more, one of them elsewhere than `global`, and encrypts and reads a
// stored secret besides. A gateway the one named does not call signs with
// a key of its own.
let starter;
const DECLARED = {
  [gateway]: [{ ring: "jwt", name: "access", use: "verify" }],
  [chirp]: [
    { ring: "jwt", name: "challenge", use: "sign" },
    { ring: "audit", name: "access", location: "us-east1", use: "sign" },
    { ring: "jwt", name: "access", use: "sign" },
    { ring: "jwt", name: "access", use: "verify" },
    { ring: "email", name: "address", use: "encrypt" },
    { ring: "secrets-bucket", name: "mail-key", use: "decrypt" },
  ],
  "views/view_gateway": [{ ring: "views", name: "outside", use: "sign" }],
};
const workspace = ({ keys = DECLARED, change = () => {} } = {}) => {
  const dir = temporary("blossm-project-dns-keys-");
  fs.cpSync(starter, dir, { recursive: true });
  const file = path.join(dir, "config.yaml");
  const config = yaml.parse(
    fs
      .readFileSync(file, "utf8")
      .replace("  eventStore: postgres", "  eventStore: mongodb")
      .replace("  viewStore: postgres", "  viewStore: mongodb"),
  );
  config.vendors.cloud.gcp.computeUrlIds.development = Number(N);
  change(config.vendors.cloud.gcp, config);
  fs.writeFileSync(file, yaml.stringify(config));
  for (const [at, declared] of Object.entries(keys))
    fs.appendFileSync(
      path.join(dir, at, "blossm.yaml"),
      `\n${yaml.stringify({ keys: declared })}`,
    );
  return dir;
};

// A project that holds everything before the zone and the keys.
const based = () =>
  settled({
    ...made(),
    apis: [...apis.baseline],
    repositories: { [`${R}/blossm`]: { format: "DOCKER", bindings: [] } },
  });
// And one setup has finished with, for the workspace above.
const done = () => reached(based(), { ...REACH, dnsName: `${DOMAIN}.` });

// Everything setup said, in any test, to look through for what it must not.
const said = [];
// Every argument any test had it hand gcloud.
const issued = [];
const reading = (line) => / (describe|list|get-iam-policy)( |$)/.test(line);
const ran = async (
  state,
  { cwd = workspace(), reach = REACH, target = gateway, ...options } = {},
) => {
  const stand = gcloud(state);
  const logs = [];
  // What had been said by the time gcloud was first asked anything.
  let before;
  // The reads made between one change and the next, with every read a look
  // at the project as it then was would make. The read a policy is set
  // from is setup's own, and is told from a look's by how it ends.
  const between = [{ expected: looks(state, [], reach), made: [] }];
  const fresh = [];
  // The file each policy was set from: where it was, what it held and
  // who could read it, as it was when the command was given.
  const files = [];
  const run = async (args) => {
    before ??= [...logs];
    const line = args.join(" ");
    const own = reading(line) && line.endsWith(" --format=json");
    if (own) fresh.push(line);
    else if (reading(line)) between.at(-1).made.push(line);
    const file = args
      .find((arg) => arg.startsWith("--policy-file="))
      ?.slice("--policy-file=".length);
    if (file)
      files.push({
        file,
        mode: fs.statSync(file).mode & 0o777,
        folder: fs.statSync(path.dirname(file)).mode & 0o777,
        text: fs.readFileSync(file, "utf8"),
      });
    try {
      return await stand.run(args);
    } finally {
      if (!reading(line))
        between.push({ expected: looks(state, [], reach), made: [] });
    }
  };
  const result = await setup({
    target,
    env: "development",
    project: P,
    account: OPERATOR,
    parent: PARENT,
    billingAccount: BILLING,
    cwd,
    run,
    sleep: async () => {},
    log: (line) => logs.push(line),
    ...options,
  }).finally(() => {
    issued.push(...stand.ran.flat());
    said.push(...logs);
    // Whatever became of it, no file a policy was set from is left.
    for (const { file } of files) {
      assert(!fs.existsSync(file), "the policy's file is left");
      assert(!fs.existsSync(path.dirname(file)), "its folder is left");
    }
  });
  said.push(result.text, JSON.stringify(result.rows));
  return {
    ...result,
    ...stand,
    logs,
    before,
    between,
    fresh,
    files,
    cwd,
    by: Object.fromEntries(result.rows.map((row) => [row.what, row])),
    statuses: Object.fromEntries(
      result.rows.map(({ what, status }) => [what, status]),
    ),
  };
};
const applied = (state, options = {}) =>
  ran(state, { apply: true, adopt: P, ...options });
const read = (line) => `${line} --format=json --account=${OPERATOR}`;
// That every look at the project made exactly the reads of one, in their
// order, for what the project then held.
const looked = ({ between }, name) => {
  for (const { expected, made: reads_ } of between)
    assert.deepEqual(reads_, expected.map(read), name);
};
const each = (rows, status) =>
  Object.fromEntries(rows.map((what) => [what, status]));
const slice6 = ({ statuses }) =>
  Object.fromEntries(
    Object.entries(statuses).filter(
      ([what]) => ROWS.includes(what) || what == "slice 6 setup authority",
    ),
  );
// What was done about a policy's file, as nothing but what it held.
const policyOf = ({ text }) => JSON.parse(text);

describe("blossm project setup, for a zone and the keys procedures sign with", () => {
  let reached_, path_;
  before(function () {
    this.timeout(20000);
    const guard = temporary("blossm-no-gcloud-");
    reached_ = path.join(guard, "reached");
    fs.writeFileSync(
      path.join(guard, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${reached_}"\nexit 1\n`,
      { mode: 0o755 },
    );
    path_ = process.env.PATH;
    process.env.PATH = `${guard}${path.delimiter}${path_}`;

    const root = temporary("blossm-project-dns-keys-init-");
    const result = spawnSync(
      process.execPath,
      [
        bin,
        "init",
        "starter",
        ...["--network", "example.test", "--kind", "core"],
        ...["--project", P, "--region", R],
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

  describe("a plan", () => {
    it("says every ring and key before anything is asked, and what it would do in order, and changes nothing", async () => {
      const state = based();
      const kept = JSON.stringify(state);
      const result = await ran(state);
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), []);
      assert.equal(JSON.stringify(state) == kept, true);
      // Said once, with nothing yet asked of gcloud.
      assert.deepEqual(result.before, [MANIFEST]);
      assert.deepEqual(result.logs, [MANIFEST]);
      assert.deepEqual(slice6(result), {
        ...each(ROWS, "MISSING"),
        "slice 6 setup authority": "READY",
      });
      assert.deepEqual(result.actions, [
        "dns:zone",
        "dns:zoneAdmin",
        "kms:ring:global/jwt",
        "kms:key:global/jwt/access",
        "kms:key:global/jwt/challenge",
        "kms:ring:us-east1/audit",
        "kms:key:us-east1/audit/access",
      ]);
      const shown = (line) =>
        `gcloud ${line.replace(/ --format=none$/, " --account=<selected-account> --format=none")}`;
      assert(
        result.text.endsWith(
          [
            "",
            "Plan:",
            `  1. create the public DNS zone ${ZONE} of ${DOMAIN}, with DNSSEC on`,
            `     ${shown(ZONED)}`,
            `  2. give the build identity roles/dns.admin on the DNS zone ${ZONE}: its policy is read again and set under the etag just read, with <build-identity> added and nothing else changed`,
            `     gcloud ${SET} --policy-file=<mode-0600-temporary-policy> --project=${P} --account=<selected-account> --format=none`,
            "  3. create the key ring jwt, which is permanent",
            `     ${shown(RINGED.jwt)}`,
            "  4. create the signing key jwt/access, which is permanent",
            `     ${shown(KEYED["global/jwt/access"])}`,
            "  5. create the signing key jwt/challenge, which is permanent",
            `     ${shown(KEYED["global/jwt/challenge"])}`,
            "  6. create the key ring audit in us-east1, which is permanent",
            `     ${shown(RINGED.audit)}`,
            "  7. create the signing key audit/access in us-east1, which is permanent",
            `     ${shown(KEYED["us-east1/audit/access"])}`,
            "",
            `Nothing was changed. To make these changes: --apply --adopt ${P}`,
          ].join("\n"),
        ),
        result.text,
      );
      looked(result, "a plan");
      // The policy of a zone that is not there is not read, nor a key of
      // a ring that is not.
      const reads = result.between[0].made.join("\n");
      assert(reads.includes(`${DESCRIBED} `));
      assert(!reads.includes("managed-zones get-iam-policy"));
      assert(reads.includes(`${JWT} `));
      assert(!reads.includes("kms keys describe"));
    });

    it("says them again, with no changes, for a project that holds them all", async () => {
      const state = done();
      const kept = JSON.stringify(state);
      const result = await ran(state);
      assert.equal(result.code, 0);
      assert.deepEqual(result.changes(), []);
      assert.equal(JSON.stringify(state) == kept, true);
      assert.deepEqual(result.logs, [MANIFEST]);
      assert.deepEqual(slice6(result), {
        ...each(ROWS, "READY"),
        "slice 6 setup authority": "READY",
      });
      assert(result.text.endsWith("\n\nNo changes."));
      looked(result, "a settled project");
      // Applying to it does nothing either.
      const again = await applied(done());
      assert.equal(again.code, 0);
      assert.deepEqual(again.changes(), []);
      assert.deepEqual(again.logs, [MANIFEST]);
    });

    it("has no row of them, and says nothing, for a procedure that shares neither a zone nor a key", async () => {
      const result = await ran(based(), {
        target: `${bird}/event_store`,
        reach: {},
      });
      assert.equal(result.code, 0);
      assert.deepEqual(slice6(result), {});
      assert.deepEqual(result.logs, []);
      // A command has its keys, and no zone.
      const command = await ran(based(), {
        target: chirp,
        reach: { keys: KEYS },
      });
      assert.deepEqual(Object.keys(slice6(command)), [
        ...ROWS.slice(2),
        "slice 6 setup authority",
      ]);
      assert.deepEqual(command.logs, [MANIFEST]);
    });
  });

  describe("applying", () => {
    it("makes the zone, gives the role, and makes each ring and then its keys, reading everything afresh after each", async () => {
      const state = based();
      const result = await applied(state);
      assert.equal(result.code, 0, result.text);
      const changes_ = result.changes();
      assert.equal(changes_[0], ZONED);
      assert.match(changes_[1], GRANTED);
      assert.deepEqual(changes_.slice(2), AFTER_ZONE);
      assert.equal(changes_.length, 7);
      // Every change as the one account, with nothing to answer for it.
      for (const args of result.ran.filter(
        (args) => !reading(args.join(" ")),
      )) {
        assert.equal(args.at(-2), `--account=${OPERATOR}`);
        assert.equal(args.at(-1), "--format=none");
        assert(!args.includes("--quiet"));
      }
      // The manifest came before the first thing asked of gcloud.
      assert.deepEqual(result.before, [MANIFEST]);
      looked(result, "applying");
      // Eight looks: one before, and one after each change.
      assert.equal(result.between.length, 8);
      assert.deepEqual(slice6(result), {
        ...each(ROWS, "READY"),
        "slice 6 setup authority": "READY",
      });
      assert.deepEqual(state.zones, {
        [ZONE]: {
          ...zoned(`${DOMAIN}.`),
          bindings: [{ role: "roles/dns.admin", members: [builder] }],
          etag: 2,
          version: 1,
          more: {},
        },
      });
      assert.deepEqual(state.keys, each(KEYS, SIGNING));
      assert.deepEqual(Object.keys(state.rings).sort(), [
        "global/jwt",
        "global/secrets-bucket",
        "us-east1/audit",
      ]);
      assert(result.text.endsWith("\n\nEvery row is READY."));
      assert.match(
        result.text,
        /^Changed:\n {2}done {5}create the public DNS zone development-example-test of development\.example\.test, with DNSSEC on\n {2}done {5}give the build identity roles\/dns\.admin on the DNS zone/,
      );
      // And nothing is left for another run.
      const again = await ran(state);
      assert.equal(again.code, 0);
      assert.deepEqual(again.changes(), []);
    });

    it("sets the zone's policy as it was just read, with the build identity added once and all else as it was", async () => {
      const state = based();
      const other = "user:someone-else@example.test";
      const conditional = {
        role: "roles/dns.admin",
        members: [builder, other],
        condition: {
          title: "until",
          expression: "request.time < timestamp('2030-01-01T00:00:00Z')",
        },
      };
      state.zones[ZONE] = {
        ...zoned(`${DOMAIN}.`),
        bindings: [
          { role: "roles/dns.reader", members: [other] },
          conditional,
          { role: "roles/dns.admin", members: [other] },
        ],
        etag: 7,
        version: 3,
        more: {
          auditConfigs: [
            {
              service: "dns.googleapis.com",
              auditLogConfigs: [{ logType: "ADMIN_READ" }],
            },
          ],
        },
      };
      // Held under a condition alone, it is not held.
      const plan = await ran(state, { reach: REACH });
      assert.deepEqual(
        [
          plan.by["build identity administers the zone"].status,
          plan.by["build identity administers the zone"].detail,
        ],
        ["MISSING", "lacks roles/dns.admin"],
      );
      const result = await applied(state);
      assert.equal(result.code, 0, result.text);
      // Read afresh, the very read the row is decided by, just before.
      assert.deepEqual(result.fresh, [
        `${ZONE_POLICY} --project=${P} --account=${OPERATOR} --format=json`,
      ]);
      const at = result.ran.findIndex((args) => args.join(" ").startsWith(SET));
      assert.equal(result.ran[at - 1].join(" "), result.fresh[0]);
      const [file] = result.files;
      assert.equal(result.files.length, 1);
      assert.equal(file.mode, 0o600);
      assert.equal(file.folder, 0o700);
      // Outside the workspace.
      assert(path.relative(result.cwd, file.file).startsWith(".."));
      assert(!path.relative(os.tmpdir(), file.file).startsWith(".."));
      assert.deepEqual(policyOf(file), {
        auditConfigs: [
          {
            service: "dns.googleapis.com",
            auditLogConfigs: [{ logType: "ADMIN_READ" }],
          },
        ],
        bindings: [
          { role: "roles/dns.reader", members: [other] },
          conditional,
          { role: "roles/dns.admin", members: [other, builder] },
        ],
        etag: "ZETAG7",
        version: 3,
      });
      assert.equal(state.zones[ZONE].etag, 8);
      assert.deepEqual(
        state.files.map(({ mode }) => mode),
        [0o600],
      );
      // With no binding of the role to add to, it is given one of its own.
      const bare = based();
      bare.zones[ZONE] = {
        ...zoned(`${DOMAIN}.`),
        bindings: [conditional],
      };
      const lone = await applied(bare);
      assert.deepEqual(policyOf(lone.files[0]).bindings, [
        conditional,
        { role: "roles/dns.admin", members: [builder] },
      ]);
      assert.equal(lone.code, 0);
    });

    it("makes only what is not there, whichever that is", async () => {
      for (const [gone, expected] of [
        [(state) => delete state.zones[ZONE], [ZONED, GRANTED]],
        [(state) => (state.zones[ZONE].bindings = []), [GRANTED]],
        [
          (state) => {
            delete state.rings["global/jwt"];
            delete state.keys["global/jwt/access"];
            delete state.keys["global/jwt/challenge"];
          },
          AFTER_ZONE.slice(0, 3),
        ],
        [
          (state) => delete state.keys["global/jwt/challenge"],
          [KEYED["global/jwt/challenge"]],
        ],
        [
          (state) => delete state.keys["us-east1/audit/access"],
          [KEYED["us-east1/audit/access"]],
        ],
        [
          (state) => {
            delete state.rings["us-east1/audit"];
            delete state.keys["us-east1/audit/access"];
          },
          AFTER_ZONE.slice(3),
        ],
      ]) {
        const state = done();
        gone(state);
        const plan = await ran(state);
        assert.equal(plan.code, 1);
        assert.deepEqual(plan.changes(), []);
        const result = await applied(state);
        assert.equal(result.code, 0, result.text);
        const changes_ = result.changes();
        assert.equal(changes_.length, expected.length, `${expected}`);
        expected.forEach((line, at) =>
          line instanceof RegExp
            ? assert.match(changes_[at], line)
            : assert.equal(changes_[at], line),
        );
        looked(result, `${expected}`);
        assert.deepEqual(
          { ...state, zones: { [ZONE]: { ...state.zones[ZONE], etag: 2 } } }
            .keys,
          done().keys,
        );
      }
    });

    it("stops at a change that fails, leaves what it made, and goes on from there the next time", async () => {
      const state = based();
      state.faults["kms keys create challenge"] = denied;
      const result = await applied(state);
      assert.equal(result.code, 1);
      assert.equal(result.changes().length, 5);
      assert.deepEqual(
        result.applied.map(({ id, failed, skipped }) => [
          id,
          failed ?? (skipped ? "not run" : "done"),
        ]),
        [
          ["dns:zone", "done"],
          ["dns:zoneAdmin", "done"],
          ["kms:ring:global/jwt", "done"],
          ["kms:key:global/jwt/access", "done"],
          [
            "kms:key:global/jwt/challenge",
            "permission denied, or the API is not enabled",
          ],
          ["kms:ring:us-east1/audit", "not run"],
          ["kms:key:us-east1/audit/access", "not run"],
        ],
      );
      // Nothing it made was taken back.
      assert(state.zones[ZONE] && state.rings["global/jwt"]);
      assert.deepEqual(Object.keys(state.keys), ["global/jwt/access"]);
      state.faults = {};
      const next = await applied(state);
      assert.equal(next.code, 0, next.text);
      assert.deepEqual(next.changes(), [
        KEYED["global/jwt/challenge"],
        ...AFTER_ZONE.slice(3),
      ]);
    });

    it("takes a thing as made by what is read afterwards, and never by what the command said", async () => {
      // Made, with the answer lost: taken as done.
      const lost = based();
      lost.faults["dns managed-zones create"] = (project, make) => {
        make();
        throw silent();
      };
      lost.faults["kms keys create access --keyring=jwt"] = (project, make) => {
        make();
        throw keyExists;
      };
      const kept = await applied(lost);
      assert.equal(kept.code, 0, kept.text);
      assert.equal(kept.changes().length, 7);
      // Made by another first: the same.
      const raced = based();
      raced.faults["dns managed-zones create"] = (project) => {
        project.zones[ZONE] = zoned(`${DOMAIN}.`);
        throw zoneExists;
      };
      assert.equal((await applied(raced)).code, 0);
      // Made by another first, as another kind of key: in DRIFT for good,
      // and nothing after it is run.
      const other = based();
      other.faults["kms keys create access --keyring=jwt"] = (project) => {
        project.keys["global/jwt/access"] = {
          purpose: "ASYMMETRIC_SIGN",
          algorithm: "EC_SIGN_P256_SHA256",
        };
        throw keyExists;
      };
      const drifted = await applied(other);
      assert.equal(drifted.code, 1);
      assert.equal(drifted.by["key jwt/access"].status, "DRIFT");
      assert.equal(drifted.changes().length, 4);
      assert.deepEqual(Object.keys(other.keys), ["global/jwt/access"]);
      const stays = await applied(other);
      assert.equal(stays.code, 1);
      assert.deepEqual(stays.changes(), []);
      // Said to be made, and not: not done.
      const idle = based();
      idle.faults["kms keyrings create jwt"] = () => "";
      const unmade = await applied(idle);
      assert.equal(unmade.code, 1);
      assert.equal(
        unmade.applied.find(({ id }) => id == "kms:ring:global/jwt").failed,
        "not shown by what was read afterwards",
      );
      assert.equal(unmade.changes().length, 3);
      // Unanswered, and nothing then to be read of it: nothing proved.
      const dark = based();
      dark.faults["dns managed-zones create"] = (project) => {
        project.faults[DESCRIBED] = denied;
        throw silent();
      };
      const unknown = await applied(dark);
      assert.equal(unknown.code, 2);
      assert.equal(unknown.changes().length, 1);
    });

    it("stops where it is told to, before the next change", async () => {
      const state = based();
      const stopping = new AbortController();
      state.faults["dns managed-zones create"] = (project, make) => {
        make();
        stopping.abort();
      };
      const result = await applied(state, { signal: stopping.signal });
      assert.equal(result.code, 1);
      assert.deepEqual(result.changes(), [ZONED]);
      assert(
        result.text.endsWith(
          "Stopped: it was told to stop, and did nothing further.",
        ),
      );
    });
  });

  describe("the zone's policy, set under its etag", () => {
    const granted = (state) =>
      state.zones[ZONE].bindings.some(
        ({ role, members, condition }) =>
          role == "roles/dns.admin" && !condition && members.includes(builder),
      );
    const zonedOnly = () => {
      const state = done();
      state.zones[ZONE].bindings = [];
      return state;
    };
    const setting = ({ ran }) =>
      ran.filter((args) => args.join(" ").startsWith(SET)).length;

    it("is not set where another has given the role since the row was read", async () => {
      const state = zonedOnly();
      let reads = 0;
      state.faults[ZONE_POLICY] = (project, make, usual) => {
        // The row's read, and then the action's own.
        if (++reads == 2)
          project.zones[ZONE].bindings.push({
            role: "roles/dns.admin",
            members: [builder],
          });
        return usual();
      };
      const result = await applied(state);
      assert.equal(result.code, 0, result.text);
      assert.equal(setting(result), 0);
      assert.deepEqual(result.files, []);
    });

    it("is refused where the policy has changed since it was read, and is not set again", async () => {
      // Changed by another, who gave something else: stopped, for a run
      // that reads it again.
      const state = zonedOnly();
      state.faults[SET] = (project, make, usual) => {
        project.zones[ZONE].bindings.push({
          role: "roles/dns.reader",
          members: ["user:someone-else@example.test"],
        });
        project.zones[ZONE].etag++;
        return usual();
      };
      const result = await applied(state);
      assert.equal(result.code, 1);
      assert.equal(setting(result), 1);
      assert(!granted(state));
      assert.equal(
        result.applied.find(({ id }) => id == "dns:zoneAdmin").failed,
        "gcloud did not do it",
      );
      assert.deepEqual(state.zones[ZONE].bindings, [
        {
          role: "roles/dns.reader",
          members: ["user:someone-else@example.test"],
        },
      ]);
      // Rerun, it reads the policy as it now is and keeps what was added.
      state.faults = {};
      const next = await applied(state);
      assert.equal(next.code, 0);
      assert.deepEqual(policyOf(next.files[0]).bindings, [
        {
          role: "roles/dns.reader",
          members: ["user:someone-else@example.test"],
        },
        { role: "roles/dns.admin", members: [builder] },
      ]);
      // Changed by another, who gave this very role: taken as done.
      const won = zonedOnly();
      won.faults[SET] = (project) => {
        project.zones[ZONE].bindings.push({
          role: "roles/dns.admin",
          members: [builder],
        });
        project.zones[ZONE].etag++;
        throw aborted;
      };
      const settled_ = await applied(won);
      assert.equal(settled_.code, 0);
      assert.equal(setting(settled_), 1);
    });

    it("is done only by what is read afterwards: set and unanswered, or answered and not set", async () => {
      const lost = zonedOnly();
      lost.faults[SET] = (project, make) => {
        make();
        throw silent();
      };
      assert.equal((await applied(lost)).code, 0);
      assert(granted(lost));
      const idle = zonedOnly();
      idle.faults[SET] = () => "";
      const unset = await applied(idle);
      assert.equal(unset.code, 1);
      assert.equal(
        unset.applied.find(({ id }) => id == "dns:zoneAdmin").failed,
        "not shown by what was read afterwards",
      );
      assert.equal(setting(unset), 1);
      const refused = zonedOnly();
      refused.faults[SET] = denied;
      const failed = await applied(refused);
      assert.equal(failed.code, 1);
      assert(!granted(refused));
      // Each had its file, and none is left: `ran` holds that.
      for (const { files } of [unset, failed]) assert.equal(files.length, 1);
    });

    it("is not set from a read that gives no policy, or one with no etag", async () => {
      for (const answer of [
        () => JSON.stringify({ bindings: [] }),
        () => JSON.stringify({ bindings: [], etag: "" }),
        () => JSON.stringify({ bindings: "all", etag: "ZETAG2" }),
        () =>
          JSON.stringify({
            bindings: [{ role: "roles/dns.admin", members: builder }],
            etag: "ZETAG2",
          }),
        () => JSON.stringify([]),
        () => "{",
        () => {
          throw denied;
        },
        () => {
          throw silent();
        },
      ]) {
        const state = zonedOnly();
        let reads = 0;
        state.faults[ZONE_POLICY] = (project, make, usual) =>
          ++reads % 2 ? usual() : answer();
        const result = await applied(state);
        assert.equal(result.code, 1);
        assert.equal(setting(result), 0);
        assert.deepEqual(result.files, []);
        assert(!granted(state));
        // Said as a read that failed, and not as a change that was made.
        const { failed } = result.applied.find(
          ({ id }) => id == "dns:zoneAdmin",
        );
        assert(failed && failed != "not shown by what was read afterwards");
      }
    });
  });

  describe("what conflicts or proves nothing", () => {
    // Nothing at all is changed, the things after it among them.
    const held = async (change, row, status, detail, code = 1) => {
      const state = done();
      delete state.keys["us-east1/audit/access"];
      change(state);
      const kept = JSON.stringify({ ...state, faults: {} });
      for (const run of [ran, applied]) {
        const result = await run(state);
        assert.deepEqual(
          [result.by[row].status, result.by[row].detail],
          [status, detail],
          row,
        );
        assert.equal(result.code, code, row);
        assert.deepEqual(result.changes(), [], row);
        assert.deepEqual(result.actions, [], row);
        assert(
          result.text.includes(
            `Nothing is changed while these are not READY: `,
          ),
        );
        assert.equal(JSON.stringify({ ...state, faults: {} }) == kept, true);
      }
    };

    it("is DRIFT for a zone of another domain, a private one and one that is not signed", async () => {
      for (const [change, detail] of [
        [
          (zone) => (zone.dnsName = "example.test."),
          `not the zone of ${DOMAIN}`,
        ],
        [(zone) => (zone.dnsName = DOMAIN), `not the zone of ${DOMAIN}`],
        [(zone) => (zone.dnsName = `${DOMAIN}..`), `not the zone of ${DOMAIN}`],
        [(zone) => (zone.visibility = "private"), "not public"],
        [(zone) => (zone.dnssec = "off"), "DNSSEC is not on"],
        [(zone) => (zone.dnssec = "transfer"), "DNSSEC is not on"],
        [(zone) => (zone.name = "another-zone"), "not the zone asked for"],
        [
          (zone) =>
            Object.assign(zone, { visibility: "private", dnssec: "off" }),
          "not public, DNSSEC is not on",
        ],
      ])
        await held(
          (state) => change(state.zones[ZONE]),
          `DNS zone ${ZONE}`,
          "DRIFT",
          detail,
        );
    });

    it("is DRIFT for a zone whose policy is open to everyone, or gives the build identity another role", async () => {
      const row = "build identity administers the zone";
      for (const everyone of ["allUsers", "allAuthenticatedUsers"])
        await held(
          (state) =>
            state.zones[ZONE].bindings.push({
              role: "roles/dns.reader",
              members: [everyone],
            }),
          row,
          "DRIFT",
          "its policy is open to the public",
        );
      for (const condition of [undefined, { title: "t", expression: "true" }])
        await held(
          (state) =>
            state.zones[ZONE].bindings.push({
              role: "roles/dns.peer",
              members: [builder],
              ...(condition && { condition }),
            }),
          row,
          "DRIFT",
          "the build identity holds roles/dns.peer",
        );
      // What others hold there is theirs.
      const state = done();
      state.zones[ZONE].bindings.push({
        role: "roles/owner",
        members: ["user:someone-else@example.test"],
      });
      assert.equal((await ran(state)).by[row].status, "READY");
    });

    it("is DRIFT, for good, for a key of another purpose or algorithm, or a ring or key that is another's", async () => {
      for (const [change, row, detail] of [
        [
          (state) =>
            (state.keys["global/jwt/access"].purpose = "ENCRYPT_DECRYPT"),
          "key jwt/access",
          "its purpose is not ASYMMETRIC_SIGN",
        ],
        [
          (state) =>
            (state.keys["global/jwt/access"].algorithm = "EC_SIGN_P256_SHA256"),
          "key jwt/access",
          "its algorithm is not PQ_SIGN_ML_DSA_65",
        ],
        [
          (state) =>
            Object.assign(state.keys["global/jwt/challenge"], {
              purpose: "ASYMMETRIC_DECRYPT",
              algorithm: "RSA_DECRYPT_OAEP_2048_SHA256",
            }),
          "key jwt/challenge",
          "its purpose is not ASYMMETRIC_SIGN, its algorithm is not PQ_SIGN_ML_DSA_65",
        ],
        [
          (state) =>
            (state.keys["global/jwt/access"].project = "another-project"),
          "key jwt/access",
          "not this project's key",
        ],
        [
          (state) => (state.rings["global/jwt"].project = "another-project"),
          "key ring jwt",
          "not this project's key ring",
        ],
      ])
        await held(change, row, "DRIFT", detail);
    });

    it("is UNKNOWN, never DRIFT, for what an answer leaves unsaid or says in another form", async () => {
      for (const [change, row, detail] of [
        [
          (state) => (state.zones[ZONE].dnssec = null),
          `DNS zone ${ZONE}`,
          "the answer does not say its DNSSEC state",
        ],
        [
          (state) => delete state.zones[ZONE].visibility,
          `DNS zone ${ZONE}`,
          "the answer does not say its visibility",
        ],
        [
          (state) => (state.zones[ZONE].dnsName = 7),
          `DNS zone ${ZONE}`,
          "the answer does not say its DNS name",
        ],
        [
          (state) => (state.keys["global/jwt/access"].algorithm = null),
          "key jwt/access",
          "the answer does not say its algorithm",
        ],
        [
          (state) =>
            Object.assign(state.keys["global/jwt/access"], {
              purpose: null,
              project: null,
            }),
          "key jwt/access",
          "the answer does not say its name, purpose",
        ],
        [
          (state) => (state.rings["global/jwt"].project = null),
          "key ring jwt",
          "the answer does not say its name",
        ],
      ])
        await held(change, row, "UNKNOWN", detail, 2);
      // An answer that is not a record, or a policy that is not one.
      const FORM = "the answer is not in the form expected";
      for (const [line, answer, row] of [
        [DESCRIBED, () => "[]", `DNS zone ${ZONE}`],
        [DESCRIBED, () => '"public"', `DNS zone ${ZONE}`],
        [ACCESS, () => "null", "key jwt/access"],
        [JWT, () => "7", "key ring jwt"],
        [
          ZONE_POLICY,
          () =>
            JSON.stringify({
              bindings: [{ role: "roles/dns.admin", members: builder }],
            }),
          "build identity administers the zone",
        ],
        [
          ZONE_POLICY,
          () => JSON.stringify({ bindings: { role: "roles/dns.admin" } }),
          "build identity administers the zone",
        ],
        [
          ZONE_POLICY,
          () =>
            JSON.stringify({
              bindings: [
                {
                  role: "roles/dns.admin",
                  members: [builder],
                  condition: "none",
                },
              ],
            }),
          "build identity administers the zone",
        ],
      ])
        await held(
          (state) => (state.faults[line] = answer),
          row,
          "UNKNOWN",
          FORM,
          2,
        );
    });

    it("changes nothing where a read of any of them is refused, cut short or unanswered", async () => {
      for (const [line, row] of [
        [DESCRIBED, `DNS zone ${ZONE}`],
        [ZONE_POLICY, "build identity administers the zone"],
        [JWT, "key ring jwt"],
        [ACCESS, "key jwt/access"],
      ])
        for (const [fault, detail] of [
          [
            denied,
            /^permission denied, or the API is not enabled: roles\/[a-z.]+ would let it be read$/i,
          ],
          [() => '{"name":', /^the answer was incomplete$/],
          [silent(), /^gcloud gave no answer in a minute$/],
          [
            failure("INTERNAL: something else"),
            /^the read failed for another reason: run `gcloud [^`]+` to see why$/,
          ],
        ]) {
          const state = done();
          delete state.keys["us-east1/audit/access"];
          state.faults[line] = fault;
          const result = await applied(state);
          assert.equal(result.by[row].status, "UNKNOWN", `${line}`);
          assert.match(result.by[row].detail, detail);
          assert.equal(result.code, 2);
          assert.deepEqual(result.changes(), []);
        }
    });

    it("reads nothing of an API that is off, and takes its things as still to make", async () => {
      const state = based();
      state.apis = state.apis.filter((name) => name != "dns.googleapis.com");
      const result = await ran(state);
      assert.deepEqual(
        [
          result.by[`DNS zone ${ZONE}`].status,
          result.by[`DNS zone ${ZONE}`].detail,
        ],
        ["MISSING", "not read: dns.googleapis.com is not enabled"],
      );
      assert(!result.ran.flat().includes("managed-zones"));
      // The API is enabled first, and the zone made after it.
      assert.deepEqual(result.actions.slice(0, 3), [
        "apis",
        "dns:zone",
        "dns:zoneAdmin",
      ]);
      looked(result, "an API that is off");
    });
  });

  describe("what whoever runs it holds", () => {
    const without = (state, roles) => {
      state.roles = state.roles.filter((role) => !roles.includes(role));
      return state;
    };
    const lacking = async (state, roles) => {
      const kept = JSON.stringify(without(state, roles));
      const result = await applied(state);
      assert.equal(JSON.stringify(state) == kept, true, `${roles}`);
      assert.deepEqual(result.changes(), []);
      return result;
    };
    const AUTHORITY = "slice 6 setup authority";

    it("is asked for by what is to change: the zone's role for the zone, the keys' for a ring or a key, and the first for either", async () => {
      const all = ["roles/browser", "roles/dns.admin", "roles/cloudkms.admin"];
      // Both to change.
      const both = await lacking(based(), all);
      assert.equal(both.by[AUTHORITY].detail, `lacks ${all.join(", ")}`);
      assert.equal(both.code, 1);
      assert.match(
        both.text,
        /\nMISSING {2}slice 6 setup authority +lacks roles\/browser, roles\/dns\.admin, roles\/cloudkms\.admin\n/,
      );
      // Only a key.
      const keyless = done();
      delete keyless.keys["global/jwt/challenge"];
      const key = await lacking(keyless, all);
      assert.equal(
        key.by[AUTHORITY].detail,
        "lacks roles/browser, roles/cloudkms.admin",
      );
      const keyed = without(done(), ["roles/dns.admin"]);
      delete keyed.keys["global/jwt/challenge"];
      assert.equal((await applied(keyed)).code, 0);
      // Only the zone's policy.
      const unbound = done();
      unbound.zones[ZONE].bindings = [];
      const zone = await lacking(unbound, all);
      assert.equal(
        zone.by[AUTHORITY].detail,
        "lacks roles/browser, roles/dns.admin",
      );
      const unkeyed = without(done(), ["roles/cloudkms.admin"]);
      unkeyed.zones[ZONE].bindings = [];
      assert.equal((await applied(unkeyed)).code, 0);
      // Each alone holds everything back.
      for (const role of all) {
        const one = await lacking(based(), [role]);
        assert.deepEqual(
          [one.by[AUTHORITY].status, one.by[AUTHORITY].detail, one.code],
          ["MISSING", `lacks ${role}`, 1],
        );
      }
    });

    it("is not asked for while nothing is to change, and is never given", async () => {
      const state = without(done(), [
        "roles/browser",
        "roles/dns.admin",
        "roles/cloudkms.admin",
      ]);
      const result = await applied(state);
      assert.deepEqual(
        [result.by[AUTHORITY].status, result.by[AUTHORITY].detail],
        ["READY", "not needed: there is nothing to change"],
      );
      // No change setup can make gives the operator either role.
      const all = changesFor({
        zone: { name: ZONE, domain: DOMAIN },
        keys: [],
      });
      for (const [id, { who }] of Object.entries(all))
        if (id.startsWith("dns:") || id.startsWith("kms:"))
          assert.notEqual(who, "operator");
    });

    it("counts a role held under a condition, or by a group, as not held, and what it holds on the secrets key ring as nothing", async () => {
      const state = based();
      state.roles = state.roles.filter(
        (role) => role != "roles/cloudkms.admin",
      );
      state.bindings.push(
        {
          role: "roles/cloudkms.admin",
          members: [member],
          condition: { title: "t", expression: "true" },
        },
        {
          role: "roles/cloudkms.admin",
          members: ["group:admins@example.test"],
        },
      );
      // On the ring of the stored secrets, as setup itself gives it.
      assert(
        state.rings["global/secrets-bucket"].bindings.some(
          ({ role, members }) =>
            role == "roles/cloudkms.admin" && members.includes(member),
        ),
      );
      const result = await applied(state);
      assert.equal(result.by[AUTHORITY].detail, "lacks roles/cloudkms.admin");
      assert.deepEqual(result.changes(), []);
    });

    it("proves nothing, and changes nothing, where the project's policy is not read or is not one", async () => {
      // A policy said in another form proves nothing to any row that is
      // decided by it, of this part or of one before it.
      for (const fault of [
        denied,
        silent(),
        () =>
          JSON.stringify({
            bindings: [{ role: "roles/browser", members: member }],
          }),
        () => JSON.stringify({ bindings: "all" }),
        () => "[]",
      ]) {
        const state = based();
        state.faults[POLICY] = fault;
        const result = await applied(state);
        assert.equal(result.by[AUTHORITY].status, "UNKNOWN");
        assert.equal(result.code, 2);
        for (const what of [
          "build identity's project roles",
          "operator's project roles",
          "slice 4 setup authority",
        ])
          assert.equal(result.by[what].status, "UNKNOWN", what);
        assert(!result.rows.some(({ status }) => status == "DRIFT"));
        assert.deepEqual(result.changes(), []);
        assert(result.blocking.some(({ what }) => what == AUTHORITY));
      }
    });
  });

  describe("the keys a workspace declares", () => {
    const refused = async (keys, message, change) => {
      const stand = gcloud(based());
      const logs = [];
      for (const apply of [false, true])
        await assert.rejects(
          setup({
            target: gateway,
            env: "development",
            project: P,
            account: OPERATOR,
            parent: PARENT,
            billingAccount: BILLING,
            cwd: workspace({ keys, change }),
            run: stand.run,
            log: (line) => logs.push(line),
            ...(apply && { apply, adopt: P }),
          }),
          (error) => {
            said.push(error.message);
            return error instanceof Refusal && error.message == message;
          },
          message,
        );
      // Refused with nothing read, changed or said.
      assert.deepEqual(stand.ran, []);
      assert.deepEqual(logs, []);
    };
    const at = (keys) => ({ [chirp]: keys });

    it("are each made once, whether signed or verified with, and under `global` unless they say where", async () => {
      // As the workspace above declares them: the gateway verifies with
      // what the command signs with, which the command declares twice.
      const result = await applied(based());
      assert.deepEqual(
        Object.keys(result.by).filter((what) => ROWS.includes(what)),
        ROWS,
      );
      // The same name in two places is two keys.
      const twice = based();
      const cwd = workspace({
        keys: at([
          { ring: "jwt", name: "access", use: "sign" },
          {
            ring: "jwt",
            name: "access",
            location: "europe-west1",
            use: "verify",
          },
        ]),
      });
      const both = await applied(twice, {
        cwd,
        reach: {
          zone: ZONE,
          keys: ["europe-west1/jwt/access", "global/jwt/access"],
        },
      });
      assert.equal(both.code, 0, both.text);
      assert.deepEqual(Object.keys(twice.keys), [
        "europe-west1/jwt/access",
        "global/jwt/access",
      ]);
      assert.deepEqual(twice.keys["europe-west1/jwt/access"], SIGNING);
    });

    it("are only those of the procedure named and the procedures it calls", async () => {
      const result = await applied(based());
      assert(!JSON.stringify(result.ran).includes("outside"));
      assert(!result.logs.join("\n").includes("views"));
    });

    it("are never one that encrypts, one of a stored secret or one of an event store's own", async () => {
      const state = based();
      const result = await applied(state);
      assert.equal(result.code, 0);
      const asked = JSON.stringify(result.ran);
      for (const never of [
        "email",
        "address",
        "mail-key",
        "blockchain",
        "producer",
        "private",
      ])
        assert(!asked.includes(never), never);
      assert(!asked.includes("--purpose=encryption"));
      // The ring of the stored secrets is read, as it ever was, and nothing
      // is made in it.
      assert(!result.changes().some((line) => line.includes("secrets-bucket")));
      assert.deepEqual(Object.keys(state.keys), KEYS);
      for (const key of Object.values(state.keys))
        assert.deepEqual(key, SIGNING);
    });

    it("are refused, with where and nothing of what was said, when one is not as a deployment takes it", async () => {
      const SECRET = "Not-A-Use-Sentinel";
      for (const [keys, message] of [
        [
          [{ ring: "jwt", name: "access", use: SECRET }],
          `${chirp}: keys[0].use must be one of sign, verify, encrypt, decrypt.`,
        ],
        [
          [
            { ring: "jwt", name: "access", use: "sign" },
            { ring: "jwt", name: "other" },
          ],
          `${chirp}: keys[1].use must be one of sign, verify, encrypt, decrypt.`,
        ],
        [
          [{ name: "access", use: "sign" }],
          `${chirp}: keys[0].ring must be 1 to 63 letters, digits, dashes and underscores, not starting with a dash.`,
        ],
        [
          [{ ring: "jwt", name: `${SECRET} x`, use: "sign" }],
          `${chirp}: keys[0].name must be 1 to 63 letters, digits, dashes and underscores, not starting with a dash.`,
        ],
        [
          [
            {
              ring: "jwt",
              name: "access",
              location: `${SECRET}/x`,
              use: "sign",
            },
          ],
          `${chirp}: keys[0].location must be a Cloud KMS location, such as us-east1.`,
        ],
        [
          [{ ring: "jwt", name: "access", location: null, use: "sign" }],
          `${chirp}: keys[0].location must be a Cloud KMS location, such as us-east1.`,
        ],
        [[SECRET], `${chirp}: keys[0] must be a ring, a name and a use.`],
        [{ ring: "jwt" }, `${chirp}: keys must be a list.`],
      ])
        await refused(at(keys), message);
    });

    it("are taken or refused alike by a generated build, the check and setup, whatever is declared", async () => {
      // What a generated build makes of one procedure's keys: its steps'
      // arguments, or what it refuses them with.
      const built = (procedure, keys) => {
        const directory = temporary("blossm-key-build-");
        writeBuild({
          workingDir: directory,
          secretBucket: "secrets",
          secretBucketKeyRing: "secrets-bucket",
          secretBucketKeyLocation: "global",
          buildServiceAccount: BUILD,
          cloudRun: { serviceAccount: BUILD },
          strict: true,
          actions: [],
          events: [],
          callees: [],
          name: "chirp",
          domain: "bird",
          service: "animals",
          region: R,
          network: "example.test",
          project: P,
          env: "development",
          operationName: "operation",
          operationHash: "hash",
          procedure,
          keys,
        });
        return yaml
          .parse(fs.readFileSync(path.join(directory, "build.yaml"), "utf8"))
          .steps.map(({ args }) => args.join(" "));
      };
      const outcome = async (run_) => {
        try {
          await run_();
          return "taken";
        } catch (error) {
          if (
            !(error instanceof Refusal) &&
            !/^blossm\.yaml: /.test(error.message)
          )
            throw error;
          said.push(error.message);
          // Where it is said to be is each one's own: the rest is one rule.
          return error.message.replace(/^[^:]+: /, "");
        }
      };
      const NAME =
        "must be 1 to 63 letters, digits, dashes and underscores, not starting with a dash.";
      const PLACE = "must be a Cloud KMS location, such as us-east1.";
      const USE = "must be one of sign, verify, encrypt, decrypt.";
      const ok = { ring: "jwt", name: "access", use: "sign" };
      for (const [keys, expected] of [
        [undefined, "taken"],
        [null, "taken"],
        [[], "taken"],
        [[ok], "taken"],
        [[{ ...ok, use: "verify", location: "us-east1" }], "taken"],
        [[{ ring: "a_B-1", name: "K_2", use: "encrypt" }], "taken"],
        [
          [{ ring: "secrets-bucket", name: "mail-key", use: "decrypt" }],
          "taken",
        ],
        [[{ ...ok, more: "ignored" }], "taken"],
        [{ ring: "jwt" }, "keys must be a list."],
        ["jwt", "keys must be a list."],
        [["jwt"], "keys[0] must be a ring, a name and a use."],
        [[ok, null], "keys[1] must be a ring, a name and a use."],
        [[{ name: "access", use: "sign" }], `keys[0].ring ${NAME}`],
        [[{ ...ok, ring: "" }], `keys[0].ring ${NAME}`],
        [[{ ...ok, ring: "--project=another" }], `keys[0].ring ${NAME}`],
        [[{ ...ok, ring: "jwt/cryptoKeys/x" }], `keys[0].ring ${NAME}`],
        [[{ ...ok, ring: 7 }], `keys[0].ring ${NAME}`],
        [[{ ring: "jwt", use: "sign" }], `keys[0].name ${NAME}`],
        [[{ ...ok, name: "a b" }], `keys[0].name ${NAME}`],
        [[{ ...ok, name: "--quiet" }], `keys[0].name ${NAME}`],
        [[{ ...ok, name: "a".repeat(64) }], `keys[0].name ${NAME}`],
        [[{ ...ok, name: true }], `keys[0].name ${NAME}`],
        [[{ ...ok, location: "" }], `keys[0].location ${PLACE}`],
        [[{ ...ok, location: null }], `keys[0].location ${PLACE}`],
        [[{ ...ok, location: "US" }], `keys[0].location ${PLACE}`],
        [
          [{ ...ok, location: "global --project=x" }],
          `keys[0].location ${PLACE}`,
        ],
        [[{ ...ok, location: 7 }], `keys[0].location ${PLACE}`],
        [[{ ring: "jwt", name: "access" }], `keys[0].use ${USE}`],
        [[{ ...ok, use: "admin" }], `keys[0].use ${USE}`],
        [[{ ...ok, use: "toString" }], `keys[0].use ${USE}`],
        [[{ ...ok, use: ["sign"] }], `keys[0].use ${USE}`],
      ]) {
        const cwd = workspace({
          keys: keys === undefined ? {} : { [chirp]: keys },
        });
        const stand = gcloud(based());
        const asked = {
          target: chirp,
          env: "development",
          account: OPERATOR,
          cwd,
          run: stand.run,
        };
        const outcomes = {
          command: await outcome(() => built("command", keys)),
          store: await outcome(() => built("event-store", keys)),
          check: await outcome(() => check(asked)),
          setup: await outcome(() =>
            setup({
              ...asked,
              project: P,
              parent: PARENT,
              billingAccount: BILLING,
              log: () => {},
            }),
          ),
        };
        assert.deepEqual(
          outcomes,
          {
            command: expected,
            store: expected,
            check: expected,
            setup: expected,
          },
          JSON.stringify(keys),
        );
        if (expected != "taken") assert.deepEqual(stand.ran, []);
      }
      // What a build is handed for one that is taken is its names, with
      // `global` where it says no place.
      const lines = built("command", [
        ok,
        { ring: "audit", name: "log", location: "us-east1", use: "verify" },
      ]).filter((line) => line.startsWith("kms keys add-iam-policy-binding"));
      assert(lines.length);
      for (const line of lines)
        assert.match(
          line,
          /^kms keys add-iam-policy-binding (access --keyring=jwt --location=global|log --keyring=audit --location=us-east1) /,
        );
    });

    it("are refused where one signs or verifies in the ring a deployment makes for an event store among the procedures", async () => {
      // The store the command writes to, named as its deployment names it.
      const ring = names.blockRing(
        names.service({
          region: R,
          operationName: operationShortName(["bird", "animals", "event-store"]),
          operationHash: hash("bird", "animals", "event-store"),
        }),
      );
      const RESERVED =
        "keys[0].ring is the key ring a deployment makes for an event store's own keys: a key that signs or verifies is kept in another ring.";
      for (const name of ["producer", "private", "another"])
        for (const use of ["sign", "verify"])
          for (const at_ of [chirp, gateway])
            await refused(
              { [at_]: [{ ring, name, use }] },
              `${at_}: ${RESERVED}`,
            );
      // One that encrypts there is the deployment's own, and a ring of
      // that name elsewhere is another ring.
      const state = based();
      const result = await applied(state, {
        cwd: workspace({
          keys: at([
            { ring, name: "private", use: "encrypt" },
            { ring, name: "producer", location: "us-east1", use: "sign" },
          ]),
        }),
        reach: { zone: ZONE, keys: [`us-east1/${ring}/producer`] },
      });
      assert.equal(result.code, 0, result.text);
      assert.deepEqual(Object.keys(state.keys), [`us-east1/${ring}/producer`]);
      // Only an event store has such a ring. One named as the command's
      // own would be, were it a store, is no one's: the command signs there.
      const own = names.blockRing(
        names.service({
          region: R,
          operationName: operationShortName(["bird", "animals", "command"]),
          operationHash: hash("bird", "animals", "command"),
        }),
      );
      const free = based();
      const signed = await applied(free, {
        cwd: workspace({
          keys: at([{ ring: own, name: "producer", use: "sign" }]),
        }),
        reach: { zone: ZONE, keys: [`global/${own}/producer`] },
      });
      assert.equal(signed.code, 0, signed.text);
      assert.deepEqual(Object.keys(free.keys), [`global/${own}/producer`]);
      // With no event store among the procedures, the ring is reserved for
      // none: the gateway of views, which calls no store.
      const lone = await ran(based(), {
        cwd: workspace({
          keys: {
            "views/view_gateway": [{ ring, name: "producer", use: "sign" }],
          },
        }),
        target: "views/view_gateway",
        reach: { zone: ZONE, keys: [`global/${ring}/producer`] },
      });
      assert.equal(lone.by[`key ${ring}/producer`].status, "MISSING");
    });

    it("are refused where one key is to sign and to encrypt, or signs in the ring of the stored secrets", async () => {
      await refused(
        {
          [gateway]: [{ ring: "jwt", name: "access", use: "decrypt" }],
          [chirp]: [{ ring: "jwt", name: "access", use: "sign" }],
        },
        `${chirp}: keys[0].use signs or verifies with a key another entry encrypts or decrypts with: a key is of one purpose, for good.`,
      );
      await refused(
        at([
          { ring: "jwt", name: "access", use: "encrypt" },
          { ring: "jwt", name: "access", use: "verify" },
        ]),
        `${chirp}: keys[1].use signs or verifies with a key another entry encrypts or decrypts with: a key is of one purpose, for good.`,
      );
      for (const use of ["sign", "verify"])
        await refused(
          at([{ ring: "secrets-bucket", name: "access", use }]),
          `${chirp}: keys[0].ring is secrets-bucket, which holds the keys of stored secrets alone: a key that signs or verifies is kept in another ring.`,
        );
      // The same name elsewhere is another key, and may be of another kind.
      const state = based();
      const cwd = workspace({
        keys: at([
          { ring: "jwt", name: "access", use: "sign" },
          { ring: "jwt", name: "access", location: "us-east1", use: "encrypt" },
        ]),
      });
      const result = await applied(state, {
        cwd,
        reach: { zone: ZONE, keys: ["global/jwt/access"] },
      });
      assert.equal(result.code, 0);
      assert.deepEqual(Object.keys(state.keys), ["global/jwt/access"]);
    });

    it("is refused a zone or a domain that is not a name, with nothing read", async () => {
      const ZONE_NAME =
        "config.yaml vendors.cloud.gcp.dnsZones.development must name the Cloud DNS zone of development.example.test: 1 to 63 lower case letters, digits and dashes, starting with a letter and ending with a letter or a digit.";
      for (const zone of [
        undefined,
        null,
        "",
        "Development",
        "1zone",
        "zone-",
        "zone.test",
        "z".repeat(64),
        7,
      ])
        await refused(DECLARED, ZONE_NAME, (gcp) => {
          if (zone === undefined) delete gcp.dnsZones.development;
          else gcp.dnsZones.development = zone;
        });
      await refused(
        DECLARED,
        "config.yaml vendors.cloud.gcp.dnsZone must be replaced with vendors.cloud.gcp.dnsZones.<env>.",
        (gcp) => (gcp.dnsZone = "legacy-zone"),
      );
      for (const network of [
        "Example.test",
        "exa mple.test",
        "-example.test",
        7,
      ])
        await refused(
          DECLARED,
          "config.yaml's network, after its environment's prefix, must be a domain name in lower case, such as example.test.",
          (gcp, config) => (config.network = network),
        );
      // As config.yaml names it, and not as init would: a zone that was
      // there before goes by its own name.
      const state = based();
      const result = await applied(state, {
        cwd: workspace({ change: (gcp) => (gcp.dnsZones.development = "z") }),
        reach: { zone: "z", keys: KEYS },
      });
      assert.equal(result.code, 0, result.text);
      assert.equal(state.zones.z.dnsName, `${DOMAIN}.`);
    });
  });

  describe("what can be asked of it", () => {
    const change = (shared) =>
      mutator({
        project: P,
        region: R,
        account: OPERATOR,
        shared,
        run: async () => {
          throw new Error("nothing is to be run");
        },
      });
    const SHARED = {
      zone: { name: ZONE, domain: DOMAIN },
      keys: [{ location: "global", ring: "jwt", name: "access" }],
    };

    it("is only what the workspace's zone and keys make of the contract, by name", async () => {
      const made_ = change(SHARED);
      for (const id of [
        "kms:key:global/jwt/other",
        "kms:ring:us-east1/jwt",
        "kms:key:global/secrets-bucket/access",
        "dns:zone:another",
        "dns:records",
        "kms keys create access",
        ["dns:zone"],
        undefined,
      ]) {
        await assert.rejects(
          made_.apply(id),
          /^Error: That is not a change project setup makes\.$/,
        );
        assert.throws(
          () => made_.shown(id),
          /^Error: That is not a change project setup makes\.$/,
        );
      }
      // With no zone and no key said, there is none of either to ask for.
      for (const id of [
        "dns:zone",
        "dns:zoneAdmin",
        "kms:key:global/jwt/access",
      ])
        await assert.rejects(
          change(undefined).apply(id),
          /That is not a change project setup makes/,
        );
      // And a name that is not one is no key at all.
      for (const key of [
        { location: "global", ring: "jwt", name: "a b" },
        { location: "global", ring: "jwt --project=other", name: "access" },
        { location: "Global", ring: "jwt", name: "access" },
        { location: "global", ring: "secrets-bucket", name: "access" },
        { ring: "jwt", name: "access" },
      ])
        assert.throws(
          () => change({ keys: [key] }),
          /^Error: That is not a key project setup makes\.$/,
        );
    });

    it("has no change that updates, deletes or replaces a zone, a ring, a key or a version, or grants on the project", () => {
      const all = changesFor({
        zone: SHARED.zone,
        keys: [
          ...SHARED.keys,
          { location: "us-east1", ring: "audit", name: "access" },
        ],
      });
      const own = Object.entries(all).filter(
        ([id]) => !Object.hasOwn(changes, id),
      );
      assert.deepEqual(
        own.map(([id, { kind }]) => [id, kind]),
        [
          ["dns:zone", "gcloud"],
          ["dns:zoneAdmin", "zone-policy"],
          ["kms:ring:global/jwt", "gcloud"],
          ["kms:key:global/jwt/access", "gcloud"],
          ["kms:ring:us-east1/audit", "gcloud"],
          ["kms:key:us-east1/audit/access", "gcloud"],
        ],
      );
      const made_ = change({
        zone: SHARED.zone,
        keys: [
          ...SHARED.keys,
          { location: "us-east1", ring: "audit", name: "access" },
        ],
      });
      const lines = own.map(([id]) => made_.shown(id));
      for (const line of lines) {
        assert.match(
          line,
          /^gcloud (dns managed-zones (create|set-iam-policy)|kms (keyrings|keys) create) /,
        );
        assert(
          !/ (update|delete|patch|remove|versions|destroy|disable|record-sets|projects) /.test(
            line,
          ),
        );
        assert(!line.includes("--quiet"));
        assert(
          line.endsWith(
            ` --project=${P} --account=<selected-account> --format=none`,
          ),
        );
        assert(!line.includes(OPERATOR) && !line.includes(BUILD));
      }
    });
  });

  // The command itself, with a `gcloud` of the test's own first on the
  // PATH: the stand-in as a program, which keeps the project in a file.
  describe("from the command line", () => {
    it("plans, applies and then has nothing left to do, saying the permanent keys each time", function () {
      this.timeout(60000);
      const dir = temporary("blossm-stand-in-gcloud-");
      const kept = path.join(dir, "project.json");
      const asked = path.join(dir, "asked");
      fs.writeFileSync(asked, "");
      fs.writeFileSync(
        path.join(dir, "gcloud"),
        `#!/usr/bin/env node
(async () => {
  const fs = require("node:fs");
  const { gcloud } = await import(${JSON.stringify(
    pathToFileURL(path.join(cliDir, "blossm/test/project_setup_stand_in.js"))
      .href,
  )});
  for await (const typed of process.stdin) void typed;
  const args = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(asked)}, args.join(" ") + "\\n");
  const state = JSON.parse(fs.readFileSync(${JSON.stringify(kept)}, "utf8"));
  try {
    process.stdout.write(await gcloud(state, { ordered: false }).run(args));
    fs.writeFileSync(${JSON.stringify(kept)}, JSON.stringify(state));
  } catch (error) {
    process.stderr.write(\`ERROR: \${error.stderr ?? error.message}\\n\`);
    process.exitCode = 1;
  }
})();
`,
        { mode: 0o755 },
      );
      fs.writeFileSync(kept, JSON.stringify(based()));
      const cwd = workspace();
      const blossm = (...args) => {
        const result = spawnSync(
          process.execPath,
          [
            bin,
            "project",
            "setup",
            ...["-e", "development", "--for", gateway],
            ...["--project", P, "--account", OPERATOR],
            ...["--parent", PARENT, "--billing-account", BILLING],
            ...args,
          ],
          {
            cwd,
            encoding: "utf8",
            env: {
              PATH: `${dir}${path.delimiter}${path.dirname(process.execPath)}`,
            },
          },
        );
        said.push(result.stdout, result.stderr);
        return result;
      };
      const plan = blossm("--plan");
      assert.equal(plan.status, 1, plan.stderr);
      assert.equal(plan.stderr, "");
      assert(plan.stdout.startsWith(`${MANIFEST}\n`), plan.stdout);
      assert.match(plan.stdout, /\nPlan:\n {2}1\. create the public DNS zone /);
      assert.deepEqual(JSON.parse(fs.readFileSync(kept, "utf8")), based());
      if (process.env.BLOSSM_SHOW_PLAN) console.log(plan.stdout);

      fs.writeFileSync(asked, "");
      const apply = blossm("--apply", "--adopt", P);
      assert.equal(apply.status, 0, apply.stdout + apply.stderr);
      assert(apply.stdout.startsWith(`${MANIFEST}\nChanged:\n`), apply.stdout);
      assert.match(apply.stdout, /\n\nEvery row is READY\.\n$/);
      const lines = fs.readFileSync(asked, "utf8").trim().split("\n");
      const first = lines.findIndex((line) => !reading(line));
      assert(lines[first].startsWith("dns managed-zones create "));
      const now = JSON.parse(fs.readFileSync(kept, "utf8"));
      assert.deepEqual(now.keys, each(KEYS, SIGNING));
      assert.deepEqual(now.zones[ZONE].bindings, [
        { role: "roles/dns.admin", members: [builder] },
      ]);
      // The file the policy was set from was this user's alone, and is gone.
      assert.deepEqual(
        now.files.map(({ mode }) => mode),
        [0o600],
      );
      assert(!fs.existsSync(now.files[0].file));
      assert(!fs.existsSync(path.dirname(now.files[0].file)));

      const again = blossm("--plan");
      assert.equal(again.status, 0, again.stderr);
      assert(again.stdout.startsWith(`${MANIFEST}\n`));
      assert.match(again.stdout, /\n\nNo changes\.\n$/);
    });
  });

  describe("in all of it", () => {
    it("lets out no address, member, policy, etag or file's place, nor what the project is under or who pays", () => {
      const everything = said.join("\n");
      assert(everything.includes("Permanent KMS resources:"));
      for (const never of [
        OPERATOR,
        BUILD,
        "serviceAccount:",
        "user:",
        "someone-else",
        "project-owner",
        BILLING,
        PARENT,
        PARENT.split("/")[1],
        ...LEAK.split(" "),
        "ZETAG",
        "etag-",
        '"bindings"',
        '"members"',
        "auditConfigs",
        "blossm-zone-policy-",
        "policy.json",
        os.tmpdir(),
        "Not-A-Use-Sentinel",
      ])
        assert(!everything.includes(never), never);
      // What the project is under and who pays went to no gcloud.
      for (const id of [BILLING, PARENT.split("/")[1]])
        assert(!issued.join(" ").includes(id));
      // And no policy's etag went into an argument.
      assert(!issued.join(" ").includes(zoneEtag({ etag: 1 }).slice(0, 5)));
    });

    it("never reached a gcloud that was not the stand-in", () => {
      assert(!fs.existsSync(reached_));
    });
  });
});
