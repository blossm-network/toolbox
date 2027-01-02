import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "yaml";

import { LIMIT, outcome, reads } from "../src/project/gcloud.js";
import { check, commands, exitCode } from "../src/project/check/index.js";
import { deployPreflight } from "../src/project/deploy_preflight.js";
import load, { Refusal } from "../src/project/load.js";
import {
  P,
  OPERATOR,
  ENABLED,
  STORED,
  RUNTIME,
  failure,
  gateway,
  stand,
} from "./project_check_stand_in.js";

// A whole network, or a part of one, checked and preflighted against the
// stand-in of Dia's workspace, with gcloud stood in for by `run`. No test
// runs gcloud.
const dia = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/project_check/dia",
);
const session = "services/core/domains/session";
const [STORE, START, GATEWAY] = [
  "event_store",
  "commands/start",
  "command_gateway",
].map((dir) => `${session}/${dir}`);
const image = (name) =>
  `artifacts docker images describe us-east1-docker.pkg.dev/${P}/blossm/${name}:latest --project=${P}`;
const IMAGES = [
  image("command.core.session.start"),
  image("event-store.core.session"),
];
const KEPT = (name) =>
  `storage ls gs://${P}-secrets/${name}.txt.encrypted --project=${P}`;

// Dia's workspace, changed: `files` are written over it by path, a
// blossm.yaml as what it says.
const workspaces = [];
const workspace = (files = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-preflight-"));
  workspaces.push(dir);
  fs.cpSync(dia, dir, { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    const to = path.join(dir, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(
      to,
      typeof content == "string" ? content : yaml.stringify(content),
    );
  }
  return dir;
};
const said = (dir, file) =>
  yaml.parse(fs.readFileSync(path.join(dir, file, "blossm.yaml"), "utf8"));

// The start command, reading a stored secret its `keys` may not declare.
const reading = {
  [`${START}/main.js`]: `import deps from "./deps.js";
export default async () => {
  await deps.secret("twilio-token");
  return {};
};
`,
  [`${START}/deps.js`]: `import { get } from "@blossm/gcp-secret";
export default { secret: get };
`,
};
const SECRET = `kms keys describe twilio-token --keyring=secrets-bucket --location=global --project=${P}`;

const checked = async (
  asked,
  { answers = gateway(), cwd = dia, ...rest } = {},
) => {
  const { run, ran } = stand(answers);
  const result = await check({
    ...asked,
    env: "development",
    cwd,
    run,
    account: OPERATOR,
    ...rest,
  });
  const by = Object.fromEntries(result.rows.map((row) => [row.what, row]));
  return { ...result, ran, by };
};
const refusal = (asked, cwd = dia) => {
  try {
    load({ ...asked, env: "development", cwd });
  } catch (error) {
    assert(error instanceof Refusal, error.stack);
    return error.message;
  }
  return assert.fail("It was not refused.");
};

describe("blossm project check, of more than one procedure", () => {
  after(() => {
    for (const dir of workspaces)
      fs.rmSync(dir, { recursive: true, force: true });
  });

  describe("which procedures it is of", () => {
    const places = (asked, cwd) =>
      load({ ...asked, env: "development", cwd }).procedures.map(
        ({ at, upstream }) => [at, upstream],
      );

    it("is of every procedure of the workspace with --all", () => {
      assert.deepEqual(places({ all: true }, path.join(dia, session)), [
        [GATEWAY, false],
        [START, false],
        [STORE, false],
      ]);
    });

    it("leaves out what is under an --ignore, and has what the rest call be there already", () => {
      assert.deepEqual(
        places({ all: true, ignore: [`${session}/commands`, STORE] }, dia),
        [
          [GATEWAY, false],
          [START, true],
          [STORE, true],
        ],
      );
      // A folder is ignored, and not whatever its name begins.
      assert.deepEqual(
        places({ all: true, ignore: [`${session}/command`] }, dia).length,
        3,
      );
    });

    it("is of each procedure named with --only, once, and what they call is to be there already", () => {
      assert.deepEqual(places({ only: [START, GATEWAY, START] }, dia), [
        [START, false],
        [GATEWAY, false],
        [STORE, true],
      ]);
      // One procedure named is checked with all it calls, as it was.
      assert.deepEqual(places({ target: GATEWAY }, dia), [
        [GATEWAY, false],
        [START, false],
        [STORE, false],
      ]);
    });

    it("has what the procedures share be of those deployed alone", () => {
      const shared = (asked) =>
        load({ ...asked, env: "development", cwd: dia }).shared;
      assert.deepEqual(shared({ only: [GATEWAY] }).keys, []);
      assert.equal(shared({ only: [START] }).zone, undefined);
      assert.deepEqual(shared({ all: true }).keys, [
        { location: "global", ring: "jwt", name: "access" },
      ]);
    });

    it("refuses what names no procedure, or names them two ways", () => {
      assert.equal(
        refusal({}),
        "Name the procedure to check for with --for <path>.",
      );
      for (const asked of [
        { all: true, only: [START] },
        { all: true, target: START },
        { target: START, only: [GATEWAY] },
      ])
        assert.equal(
          refusal(asked),
          "Give one of --all, --only and a single procedure.",
        );
      assert.equal(
        refusal({ only: [START], ignore: ["services"] }),
        "--ignore goes with --all.",
      );
      assert.equal(
        refusal({ only: [START, "nowhere"] }),
        "There is no blossm.yaml at nowhere.",
      );
      assert.equal(
        refusal({ all: true, ignore: ["services"] }),
        "No procedure of the workspace is left to check.",
      );
      assert.equal(
        refusal({ all: true }, os.tmpdir()),
        "No config.yaml is above here.",
      );
    });
  });

  describe("what it reads of a whole network", () => {
    it("finds every runtime identity, key version and stored secret that is there", async () => {
      const { by, rows, issued } = await checked({ all: true });
      for (const what of [
        `runtime identity of ${GATEWAY}`,
        `runtime identity of ${START}`,
        `runtime identity of ${STORE}`,
        "enabled version of key jwt/access",
        "stored secret caller-hmac-key",
        "stored secret caller-hmac-key, as it is kept",
      ])
        assert.equal(by[what]?.status, "READY", what);
      assert.equal(exitCode(rows), 3);
      // Nothing is deployed but what is asked about, so no image is read.
      assert(!issued.some((args) => args[1] == "docker"));
      // The same rows as the gateway asked for alone, with all it calls.
      const alone = await checked({ target: GATEWAY });
      assert.deepEqual(
        rows.map(({ what }) => what).sort(),
        alone.rows.map(({ what }) => what).sort(),
      );
    });

    it("says WILL CREATE of a runtime identity that is not there yet, which holds nothing back", async () => {
      const answers = gateway();
      delete answers[RUNTIME("blossm-session-start")];
      const { by, rows } = await checked({ all: true }, { answers });
      assert.deepEqual(
        [
          by[`runtime identity of ${START}`].status,
          by[`runtime identity of ${START}`].detail,
        ],
        ["WILL CREATE", "named, and made by its first deployment"],
      );
      assert.equal(by[`runtime identity of ${STORE}`].status, "READY");
      assert.equal(exitCode(rows), 3);
      // One that is there and cannot run anything is not READY.
      answers[RUNTIME("blossm-session-start")] = {
        projectId: P,
        disabled: true,
      };
      const disabled = await checked({ all: true }, { answers });
      assert.equal(disabled.by[`runtime identity of ${START}`].status, "DRIFT");
      // And one that could not be read proves nothing.
      answers[RUNTIME("blossm-session-start")] = failure("PERMISSION_DENIED");
      const refused = await checked({ all: true }, { answers });
      assert.equal(
        refused.by[`runtime identity of ${START}`].status,
        "UNKNOWN",
      );
      assert.deepEqual(refused.by[`runtime identity of ${START}`].roles, [
        reads["iam service-accounts describe"].role,
      ]);
    });

    it("reads no runtime identity of a project that is not there", async () => {
      const { by, issued } = await checked({ all: true }, { answers: {} });
      assert.equal(by[`runtime identity of ${START}`].status, "WILL CREATE");
      assert(!issued.some((args) => args.includes("blossm-session-start")));
    });

    it("says a stored secret that was never stored is MISSING, by listing it alone", async () => {
      const answers = gateway();
      delete answers[STORED];
      const { by, rows, issued } = await checked({ all: true }, { answers });
      assert.deepEqual(
        [
          by["stored secret caller-hmac-key, as it is kept"].status,
          by["stored secret caller-hmac-key, as it is kept"].detail,
        ],
        [
          "MISSING",
          "not stored: store it with `blossm secret create caller-hmac-key`",
        ],
      );
      assert.equal(exitCode(rows), 1);
      // As gcloud says it of an object that is not there.
      assert.deepEqual(
        outcome({
          stderr:
            "ERROR: (gcloud.storage.ls) One or more URLs matched no objects.",
        }),
        { missing: true },
      );
      // Nothing of the secrets bucket's objects is asked but a listing.
      assert.deepEqual(
        issued
          .filter((args) => args.some((arg) => arg.includes(".txt.encrypted")))
          .map((args) => args.slice(0, 2).join(" ")),
        ["storage ls"],
      );
      // An answer that lists nothing is the same.
      answers[STORED] = [];
      const empty = await checked({ all: true }, { answers });
      assert.equal(
        empty.by["stored secret caller-hmac-key, as it is kept"].status,
        "MISSING",
      );
    });

    it("looks for a secret the source reads, whether or not keys declares it", async () => {
      const cwd = workspace(reading);
      const answers = {
        ...gateway(),
        [SECRET]: { purpose: "ENCRYPT_DECRYPT" },
      };
      const found = await checked({ all: true }, { cwd, answers });
      assert.equal(found.by["stored secret twilio-token"].status, "READY");
      assert.equal(
        found.by["stored secret twilio-token, as it is kept"].status,
        "MISSING",
      );
      answers[KEPT("twilio-token")] = [{ url: "gs://there" }];
      const kept = await checked({ all: true }, { cwd, answers });
      assert.equal(
        kept.by["stored secret twilio-token, as it is kept"].status,
        "READY",
      );
      // What is called and not deployed has its source left unread.
      const upstream = await checked({ only: [GATEWAY] }, { cwd, answers });
      assert.equal(upstream.by["stored secret twilio-token"], undefined);
    });

    it("says a signing key with no version enabled is MISSING", async () => {
      const answers = { ...gateway(), [ENABLED]: [] };
      const { by, rows } = await checked({ all: true }, { answers });
      assert.equal(by["key jwt/access"].status, "READY");
      assert.deepEqual(
        [
          by["enabled version of key jwt/access"].status,
          by["enabled version of key jwt/access"].detail,
        ],
        ["MISSING", "no version of it is enabled"],
      );
      assert.equal(exitCode(rows), 1);
      // A key that is not there has said so, and its versions are not read.
      const gone = gateway();
      delete gone[
        `kms keys describe access --keyring=jwt --location=global --project=${P}`
      ];
      const without = await checked({ all: true }, { answers: gone });
      assert.equal(without.by["enabled version of key jwt/access"], undefined);
      assert(
        !without.issued.some(
          (args) => args[2] == "versions" && args[0] == "kms",
        ),
      );
    });
  });

  describe("what it reads for a part of a network", () => {
    it("looks for the image of each procedure called and not deployed", async () => {
      const answers = gateway();
      for (const line of IMAGES) answers[line] = { image_summary: {} };
      const { by, rows } = await checked({ only: [GATEWAY] }, { answers });
      assert.equal(by[`image of ${START}`].status, "READY");
      assert.equal(by[`image of ${STORE}`].status, "READY");
      // Of those, nothing else is asked: they are not deployed here.
      for (const what of Object.keys(by))
        assert(
          !/^(runtime identity of .*(start|event_store)|database |Cloud SQL|key jwt)/.test(
            what,
          ),
          what,
        );
      assert.equal(by[`runtime identity of ${GATEWAY}`].status, "READY");
      assert.equal(exitCode(rows), 3);
      assert.match(
        by["Cloud Run CPU quota"].detail,
        /^3 services count 3000 thousandths/,
      );
    });

    it("says an image that is not there is MISSING", async () => {
      const answers = { ...gateway(), [IMAGES[0]]: { image_summary: {} } };
      const { by, rows } = await checked({ only: [GATEWAY] }, { answers });
      assert.equal(by[`image of ${START}`].status, "READY");
      assert.deepEqual(
        [by[`image of ${STORE}`].status, by[`image of ${STORE}`].detail],
        [
          "MISSING",
          "not there: it is called by what is deployed, so deploy it first",
        ],
      );
      assert.equal(exitCode(rows), 1);
    });
  });

  describe("how many reads it makes at once", () => {
    // Twelve more event stores, each run as an account of its own.
    const many = () => {
      const store = said(dia, STORE);
      return workspace(
        Object.fromEntries(
          Array.from({ length: 12 }, (_, index) => [
            `services/core/domains/d${index}/event_store/blossm.yaml`,
            {
              ...store,
              domain: `d${index}`,
              runtimeServiceAccounts: {
                development: `blossm-d${index}@${P}.iam.gserviceaccount.com`,
              },
            },
          ]),
        ),
      );
    };

    it("is never more than the limit, and the rows are in the procedures' order whichever answers first", async () => {
      const cwd = many();
      const answers = gateway();
      const inner = stand(answers);
      let running = 0;
      let most = 0;
      // Each read of a runtime identity takes longer the earlier its
      // procedure is, so the last asked for answers first.
      const slow = async (args) => {
        running++;
        most = Math.max(most, running);
        const at = /blossm-d(\d+)@/.exec(args.join(" "))?.[1];
        if (at !== undefined)
          await new Promise((resolve) => setTimeout(resolve, 24 - 2 * at));
        try {
          return await inner.run(args);
        } finally {
          running--;
        }
      };
      const together = await check({
        all: true,
        env: "development",
        cwd,
        run: slow,
        account: OPERATOR,
      });
      assert.equal(LIMIT, 8);
      assert.equal(most, LIMIT);
      const order = ({ rows }) =>
        rows.map(({ status, what }) => `${status} ${what}`);
      const identities = order(together).filter((line) =>
        /runtime identity of/.test(line),
      );
      assert.equal(identities.length, 15);
      assert.deepEqual(
        identities,
        [...identities].sort((a, b) =>
          a
            .replace(/^\S+( CREATE)? /, "")
            .localeCompare(b.replace(/^\S+( CREATE)? /, "")),
        ),
      );
      // The same rows, in the same order, as when every read answers at once.
      const { rows } = await checked({ all: true }, { cwd, answers });
      assert.deepEqual(order(together), order({ rows }));
      // And each read is made once.
      const lines = together.issued.map((args) => args.join(" "));
      assert.deepEqual(lines, [...new Set(lines)]);
    });
  });
});

describe("blossm deploy --preflight", () => {
  after(() => {
    for (const dir of workspaces)
      fs.rmSync(dir, { recursive: true, force: true });
  });

  // Dia's workspace as `blossm verify` passes it.
  const verified = (files = {}) => {
    const store = said(dia, STORE);
    return workspace({
      [`${STORE}/blossm.yaml`]: {
        ...store,
        testing: {
          examples: ["start", "upgrade"].map((action) => ({
            action,
            payload: {},
            result: {},
          })),
        },
      },
      ...files,
    });
  };
  const preflight = async (
    asked,
    { answers = gateway(), cwd, ...rest } = {},
  ) => {
    const { run, ran } = stand(answers);
    const result = await deployPreflight({
      ...asked,
      env: "development",
      cwd: cwd ?? verified(),
      run,
      ...rest,
    });
    return { ...result, ran, text: result.lines.join("\n") };
  };

  it("says the order and what is relied on with nothing asked of gcloud", async () => {
    const { code, text, ran, order, upstream } = await preflight({ all: true });
    assert.equal(code, 0);
    assert.deepEqual(ran, []);
    assert.deepEqual(
      order.map(({ dir }) => dir),
      [STORE, START, GATEWAY],
    );
    assert.deepEqual(upstream, []);
    assert.match(
      text,
      /^3 procedures verified for development: 0 errors, 0 warnings\.$/m,
    );
    assert.match(
      text,
      new RegExp(
        `Deploy order, of 3:\\n  1  event-store +${STORE}\\n  2  command +${START}\\n  3  command-gateway +${GATEWAY}\\n`,
      ),
    );
    for (const line of [
      `bucket +gs://${P}-secrets`,
      `service account +blossm-session-start@${P}.iam.gserviceaccount.com`,
      "signing key +global/jwt/access",
      "enabled key version +global/jwt/access",
      "secret key +caller-hmac-key",
      `secret ciphertext +gs://${P}-secrets/caller-hmac-key.txt.encrypted`,
      "Cloud SQL instance +Cloud SQL instance blossm-pg",
      "Cloud SQL database +database blossm",
    ])
      assert.match(text, new RegExp(`^  ${line}$`, "m"), line);
    assert.match(
      text,
      new RegExp(
        `\\nNothing was read of ${P}\\. Give --account <operator> to have it read, or --emit-commands for the reads to run yourself\\.$`,
      ),
    );
  });

  it("prints the reads for a person to run with --emit-commands, and runs none, even with an account", async () => {
    const { code, lines, ran, upstream } = await preflight({
      path: GATEWAY,
      emitCommands: true,
      account: OPERATOR,
    });
    assert.equal(code, 0);
    assert.deepEqual(ran, []);
    assert.deepEqual(
      upstream.map(({ at }) => at),
      [START, STORE],
    );
    const printed = lines.filter((line) => line.startsWith("gcloud "));
    const tail = ` --format=json --account=${OPERATOR}`;
    for (const line of [STORED, ...IMAGES, RUNTIME("blossm-session-gateway")])
      assert(printed.includes(`gcloud ${line}${tail}`), line);
    // Each is a read the reader would make, and of this project.
    for (const line of printed) {
      assert(
        Object.keys(reads).some((known) => line.startsWith(`gcloud ${known} `)),
        line,
      );
      assert(line.includes(P) && line.endsWith(tail), line);
    }
    // The same lines `blossm project check --emit-commands` prints.
    const cwd = verified();
    assert.deepEqual(
      commands(load({ only: [GATEWAY], env: "development", cwd }), OPERATOR),
      printed,
    );
    // With every key the gateway's own, and none of what it calls.
    assert(!printed.some((line) => line.includes("--keyring=jwt")));
    const all = await preflight({ all: true, emitCommands: true });
    assert(all.lines.includes(`gcloud ${ENABLED} --format=json`));
    assert.deepEqual(all.ran, []);
  });

  it("names the store a procedure that is no store opts into", async () => {
    const cwd = verified({
      [`${START}/blossm.yaml`]: { ...said(dia, START), postgres: "viewStore" },
    });
    const views = `sql databases describe blossm_views --instance=blossm-pg --project=${P}`;
    const { code, lines, ran } = await preflight(
      { path: START, emitCommands: true },
      { cwd },
    );
    assert.equal(code, 0);
    assert.deepEqual(ran, []);
    assert(lines.includes(`gcloud ${views} --format=json`), lines.join("\n"));
    const { rows } = await checked({ only: [START] }, { cwd });
    const row = rows.find(({ what }) => what == "database blossm_views");
    assert(row, rows.map(({ what }) => what).join("\n"));
  });

  it("reads the project as the account named, and exits by what it found", async () => {
    const answers = gateway();
    for (const line of IMAGES) answers[line] = { image_summary: {} };
    const ready = await preflight(
      { only: [GATEWAY], account: OPERATOR },
      { answers },
    );
    assert.equal(ready.code, 3);
    assert(ready.ran.length);
    for (const args of ready.ran)
      assert.equal(args.at(-1), `--account=${OPERATOR}`);
    assert.match(ready.text, /\nPROJECT READY; EXTERNAL CONFIRMATIONS REMAIN$/);
    // Every read it made is a read.
    for (const args of ready.issued)
      assert(
        Object.keys(reads).some((known) =>
          args.join(" ").startsWith(`${known} `),
        ),
      );

    delete answers[IMAGES[1]];
    const missing = await preflight(
      { only: [GATEWAY], account: OPERATOR },
      { answers },
    );
    assert.equal(missing.code, 1);
    assert.match(missing.text, new RegExp(`^MISSING +image of ${STORE} `, "m"));
    assert.match(missing.text, /\nNOT READY$/);
  });

  it("stops at a workspace that does not verify, with nothing read", async () => {
    const { code, text, ran } = await preflight(
      { all: true, account: OPERATOR },
      { cwd: dia },
    );
    assert.equal(code, 1);
    assert.deepEqual(ran, []);
    assert.match(text, /testing\.examples is missing for this event-store\./);
    assert.match(text, /\nNOT VERIFIED$/);
  });

  it("refuses procedures that cannot be put in an order, and what load refuses", async () => {
    const start = said(dia, START);
    const cwd = verified({
      [`${START}/blossm.yaml`]: {
        ...start,
        testing: {
          dependencies: [
            {
              procedure: "command",
              name: "other",
              domain: "session",
              service: "core",
            },
          ],
        },
      },
      [`${session}/commands/other/blossm.yaml`]: {
        ...start,
        name: "other",
        keys: undefined,
        runtimeServiceAccounts: {
          development: `blossm-session-other@${P}.iam.gserviceaccount.com`,
        },
        testing: {
          dependencies: [
            {
              procedure: "command",
              name: "start",
              domain: "session",
              service: "core",
            },
          ],
        },
      },
    });
    const circle = await preflight({ all: true, account: OPERATOR }, { cwd });
    assert.equal(circle.code, 64);
    assert.match(circle.text, /\nRefused: .* depends on itself$/);
    assert.deepEqual(circle.ran, []);

    const none = await preflight({ all: true, only: [START] });
    assert.equal(none.code, 64);
    assert.equal(
      none.text,
      "Refused: Give one of --all, --only and a single procedure.",
    );
  });

  // The command itself, with a `gcloud` of the test's own first on the PATH
  // that writes down whatever it is asked.
  it("runs from the command line without gcloud being run", () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-fake-gcloud-"));
    workspaces.push(bin);
    const asked = path.join(bin, "asked");
    fs.writeFileSync(
      path.join(bin, "gcloud"),
      `#!/bin/sh\necho "$*" >> "${asked}"\nexit 1\n`,
      { mode: 0o755 },
    );
    const cwd = verified();
    const blossm = (...args) =>
      spawnSync(
        process.execPath,
        [path.join(dia, "../../../../bin/blossm"), ...args],
        {
          cwd,
          env: { PATH: `${bin}:${path.dirname(process.execPath)}` },
          encoding: "utf8",
        },
      );
    const deploy = blossm("deploy", "--preflight", "--all", "--emit-commands");
    assert.equal(deploy.status, 0, deploy.stderr);
    assert.match(deploy.stdout, /^Deploy order, of 3:$/m);
    assert.match(
      deploy.stdout,
      new RegExp(
        `^gcloud ${STORED.replaceAll(".", "\\.")} --format=json$`,
        "m",
      ),
    );
    const here = blossm("deploy", "--preflight", GATEWAY);
    assert.equal(here.status, 0, here.stderr);
    assert.match(here.stdout, /^Deploy order, of 1:$/m);
    assert.match(here.stdout, /\nNothing was read of /);
    const project = blossm(
      "project",
      "check",
      "-e",
      "development",
      "--all",
      "--ignore",
      `${session}/commands`,
      "--emit-commands",
    );
    assert.equal(project.status, 0, project.stderr);
    assert.match(
      project.stdout,
      new RegExp(
        `^gcloud ${IMAGES[0].replaceAll(".", "\\.")} --format=json$`,
        "m",
      ),
    );
    const refused = blossm(
      "project",
      "check",
      "-e",
      "development",
      "--all",
      "--for",
      START,
    );
    assert.equal(refused.status, 64);
    assert.match(
      refused.stderr,
      /^Refused: Give one of --all, --only and a single procedure\.$/m,
    );
    assert(!fs.existsSync(asked));
  });
});
