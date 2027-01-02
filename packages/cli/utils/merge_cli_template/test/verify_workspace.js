// A small workspace every check of `blossm verify` passes, written into a
// temporary folder: two event stores, a command that reads one and writes
// the other, its gateway and role, and a view with its projection and
// gateway. A test changes one thing in it and says what is refused.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";

const account = (name) => ({
  development: `${name}@some-project-development.iam.gserviceaccount.com`,
});
const connection = (database) => ({
  postgres: {
    connections: {
      development: {
        database,
        user: `${database}_runtime`,
        max: 2,
        cloudSqlInstance: "some-project-development:us-east1:some-pg",
        passwordSecret: { name: `${database}-password`, version: "1" },
      },
    },
  },
});

const REFRESH = "services/core/domains/session/commands/refresh";

export const files = () => ({
  "config.yaml": {
    network: "some.network",
    vendors: {
      cloud: {
        gcp: {
          projects: { development: "some-project-development" },
          computeUrlIds: { development: 123456789012 },
          dnsZones: { development: "some-development" },
          registries: {
            development:
              "us-east1-docker.pkg.dev/some-project-development/blossm",
          },
          buildServiceAccounts: account("blossm-build"),
          secretsBuckets: { development: "some-project-development-secrets" },
          rolesBuckets: { development: "some-project-development-roles" },
          defaults: { region: "us-east1", timeout: "120s", memory: "512Mi" },
        },
      },
      eventStore: connection("blossm"),
      viewStore: connection("blossm_views"),
    },
    defaults: { eventStore: "postgres", viewStore: "postgres", cloud: "gcp" },
    defaultEnv: "development",
  },
  "services/core/domains/session/event_store/blossm.yaml": {
    procedure: "event-store",
    domain: "session",
    service: "core",
    actions: ["start", "rotate"],
    schema: {
      refreshHash: "String",
      started: "Date",
      device: { type: { type: "String" }, agent: "String" },
      previous: ["String"],
    },
    runtimeServiceAccounts: account("session-store"),
    testing: {
      examples: [
        { action: "start", payload: { refreshHash: "a" } },
        { action: "rotate", payload: { refreshHash: "b" } },
      ],
    },
  },
  "services/core/domains/session/event_store/handlers.js": `export default {
  start: (state, payload) => ({ ...state, ...payload }),
  rotate: (state, payload) => ({ ...state, ...payload }),
};
`,
  "services/core/domains/scene/event_store/blossm.yaml": {
    procedure: "event-store",
    domain: "scene",
    service: "core",
    actions: ["register"],
    schema: { name: "String" },
    runtimeServiceAccounts: account("scene-store"),
    testing: {
      examples: [
        { action: "register", payload: { name: "a" } },
        { action: "register", payload: { name: "b" } },
      ],
    },
  },
  "services/core/domains/scene/event_store/handlers.js": `export default {
  register: (state, payload) => ({ ...state, ...payload }),
};
`,
  [`${REFRESH}/blossm.yaml`]: {
    procedure: "command",
    name: "refresh",
    domain: "session",
    service: "core",
    payload: {
      device: "string",
      tags: { type: ["string"], optional: true },
    },
    keys: [
      { ring: "jwt", name: "access", use: "sign" },
      { ring: "secrets-bucket", name: "mailgun-smtp-password", use: "decrypt" },
    ],
    runtimeServiceAccounts: account("session-refresh"),
    testing: {
      dependencies: [
        { procedure: "event-store", domain: "scene", service: "core" },
      ],
      validate: { ok: [{ device: "phone" }], bad: [{ device: 1 }] },
      normalize: [
        { payload: { device: " phone " }, normalized: { device: "phone" } },
      ],
      steps: [
        {
          pre: [{ action: "start", payload: { refreshHash: "a" } }],
          payload: { device: "phone" },
          claims: { exp: 4102444800 },
          callerHmac: "a1".repeat(32),
          code: 200,
          response: { accessToken: undefined },
          tokens: [{ type: "refresh" }],
          revoke: [{ type: "refresh" }],
        },
      ],
    },
  },
  [`${REFRESH}/deps.js`]: `import gcpKms from "@blossm/gcp-kms";
import gcpSecret from "@blossm/gcp-secret";

export default { signer: gcpKms.signer, secret: gcpSecret.get };
`,
  [`${REFRESH}/lib.js`]: `export const sceneOf = (aggregateFn, state) =>
  aggregateFn(state.scene.root, { domain: "scene" });
`,
  [`${REFRESH}/normalize.js`]: `export default ({ device }) => ({ device: device.trim() });
`,
  [`${REFRESH}/main.js`]: `import deps from "./deps.js";
import { sceneOf } from "./lib.js";

export default async ({ root, payload, aggregateFn }) => {
  const { state } = await aggregateFn(root);
  await sceneOf(aggregateFn, state);
  const password = await deps.secret("mailgun-smtp-password");
  const signer = await deps.signer({ ring: "jwt", key: "access" });
  return {
    events: [
      { root, action: "rotate", payload: { refreshHash: payload.device } },
    ],
    response: { accessToken: await signer(password) },
    tokens: [{ type: "refresh", value: "some-token" }],
    revoke: [{ type: "refresh" }],
  };
};
`,
  "services/core/domains/session/roles.yaml": {
    SessionUser: { title: "Session user", permissions: ["core:session:use"] },
  },
  "services/core/domains/session/command_gateway/blossm.yaml": {
    procedure: "command-gateway",
    domain: "session",
    service: "core",
    commands: [{ name: "refresh", privileges: ["use"] }],
    runtimeServiceAccounts: account("session-gateway"),
  },
  "views/stores/sessions/view_store/blossm.yaml": {
    procedure: "view-store",
    name: "sessions",
    context: "session",
    schema: {
      agent: "String",
      embedding: { type: "vector", dimensions: 3 },
    },
    indexes: [[{ agent: "text" }, { weights: { agent: 2 } }]],
    runtimeServiceAccounts: account("sessions-view-store"),
    testing: {
      examples: [
        { update: { agent: "a" }, get: { body: { agent: "a" } } },
        { update: { agent: "b" }, get: { body: { agent: "b" } } },
      ],
    },
  },
  "views/stores/sessions/projection/blossm.yaml": {
    procedure: "projection",
    name: "sessions",
    context: "session",
    events: [{ domain: "session", service: "core", actions: ["start"] }],
    runtimeServiceAccounts: account("sessions-projection"),
  },
  "views/stores/sessions/projection/handlers.js": `export default {
  core: { session: ({ state, id }) => ({ id, update: { agent: state.agent } }) },
};
`,
  "views/view_gateway/blossm.yaml": {
    procedure: "view-gateway",
    context: "session",
    views: [{ name: "sessions", procedure: "view-store" }],
    runtimeServiceAccounts: account("sessions-view-gateway"),
  },
});

export const refresh = REFRESH;
export const cliSrc = path.resolve(import.meta.dirname, "../../../blossm/src");

// Writes the workspace, as `change` leaves it, and gives where it is.
export const write = (change = () => {}) => {
  const all = files();
  change(all);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-verify-"));
  for (const [file, content] of Object.entries(all)) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(
      full,
      typeof content == "string" ? content : yaml.stringify(content),
    );
  }
  return root;
};

// Each way a live rollout failed, as a change to the workspace and what is
// said of it: the file, the key and the words.
const manifest = (all) => all[`${REFRESH}/blossm.yaml`];
const step = (all) => manifest(all).testing.steps[0];
const source = (all, file, from, to) => {
  const full = `${REFRESH}/${file}`;
  if (!all[full].match(from)) throw new Error(`${file} has no ${from}`);
  all[full] = all[full].replace(from, to);
};
export const failures = [
  [
    "a payload rule written with `type: array` and `of`",
    (all) => (manifest(all).payload.tags = { type: "array", of: "string" }),
    `${REFRESH}/blossm.yaml`,
    "payload",
    /payload\.tags\.type names an unsupported validator: "array"/,
  ],
  [
    "an ISO string claims.exp",
    (all) => (step(all).claims.exp = "9999-12-31T00:00:00.000Z"),
    `${REFRESH}/blossm.yaml`,
    "testing.steps[0].claims",
    /claims\.exp must be an integer NumericDate/,
  ],
  [
    "a store read that testing.dependencies does not name",
    (all) => (manifest(all).testing.dependencies = []),
    `${REFRESH}/lib.js`,
    "testing.dependencies",
    /lib\.js:2 calls aggregateFn on the core scene event-store, which testing\.dependencies does not name/,
  ],
  [
    "a revoke of a type the handler never answers with",
    (all) => (step(all).revoke = [{ type: "access" }]),
    `${REFRESH}/blossm.yaml`,
    "testing.steps[0].revoke[0]",
    /revoke\[0\]\.type is `access`, but the command's `revoke` are only of type `refresh`/,
  ],
  [
    "tokens when the handler answers only a response",
    (all) => {
      step(all).tokens = [{ type: "access" }];
      source(all, "main.js", /\n\s+tokens: .*\n/, "\n");
    },
    `${REFRESH}/blossm.yaml`,
    "testing.steps[0].tokens",
    /tokens is expected, but nothing the command returns holds `tokens`/,
  ],
  [
    "a top-level store: false",
    (all) => (manifest(all).store = false),
    `${REFRESH}/blossm.yaml`,
    "store",
    /store is not read by a command: only `testing\.store: false`/,
  ],
  [
    "postgres on a kind that is given no connection",
    (all) =>
      (all["views/stores/sessions/projection/blossm.yaml"].postgres =
        "viewStore"),
    "views/stores/sessions/projection/blossm.yaml",
    "postgres",
    /postgres is not read: only a command or a fact-gateway/,
  ],
  [
    "a secret that keys does not declare",
    (all) => manifest(all).keys.pop(),
    `${REFRESH}/main.js`,
    "keys",
    /main\.js:7 reads the secret `mailgun-smtp-password`, which keys does not declare: add \{ ring: secrets-bucket, name: mailgun-smtp-password, use: decrypt \}/,
  ],
  [
    "a signing key that keys does not declare",
    (all) => manifest(all).keys.shift(),
    `${REFRESH}/main.js`,
    "keys",
    /main\.js:8 uses the key `access` of the ring `jwt` to sign, which keys does not declare/,
  ],
];
