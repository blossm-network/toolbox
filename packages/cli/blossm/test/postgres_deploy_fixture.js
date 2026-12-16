import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import yaml from "yaml";
import { cliDir } from "./load.js";

// Runs the real deploy command and generator against a temporary workspace.
// The child's PATH holds only a recording `gcloud` double, so no cloud command
// can run; the double copies the assembled service before the CLI removes it.
export const scriptDir = path.join(cliDir, "blossm/src/event_store/deploy");
const deployUrl = pathToFileURL(
  path.join(cliDir, "utils/deploy_cli_template/index.js"),
).href;

// The version of a workspace package, by its folder under packages, which a
// generated manifest names exactly.
export const workspaceVersion = (dir) =>
  JSON.parse(
    fs.readFileSync(path.join(cliDir, "..", dir, "package.json"), "utf8"),
  ).version;

// A lock of the CLI release, which a generated build installs from.
export const releaseLock = (file) =>
  fs.readFileSync(path.join(cliDir, "blossm/src/build_release", file), "utf8");

export const profile = (overrides = {}) => ({
  network: "blossm.network",
  blockSchedule: "0 5 * * *",
  environmentPrefixes: {
    development: "development.",
    staging: "staging.",
    production: "",
  },
  defaultEnv: "development",
  defaults: { eventStore: "postgres", cloud: "gcp" },
  vendors: {
    cloud: {
      gcp: {
        projects: { development: "blossm-network-development" },
        computeUrlIds: { development: "abc123" },
        secretsBuckets: { development: "secrets" },
        rolesBuckets: { development: "roles" },
        registries: {
          development:
            "us-east1-docker.pkg.dev/blossm-network-development/blossm",
        },
        buildServiceAccounts: {
          development:
            "blossm-build@blossm-network-development.iam.gserviceaccount.com",
        },
        ingress: { development: "all" },
        maxInstances: { development: 1 },
        minInstances: { development: 0 },
        defaults: { region: "us-east1", timeout: "120s", memory: "512Mi" },
      },
    },
    eventStore: {
      postgres: {
        connections: {
          development: {
            database: "blossm",
            user: "blossm_runtime",
            max: 2,
            cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
            passwordSecret: { name: "blossm-postgres-password", version: "1" },
          },
        },
      },
    },
  },
  ...overrides,
});

export const handlersSource =
  "export default { start: (state, payload) => ({ ...state, ...payload }) };\n";
// The identity a fixture procedure runs as unless it names its own: a
// deployment is refused without one.
export const runtimeServiceAccounts = {
  development:
    "blossm-session@blossm-network-development.iam.gserviceaccount.com",
};
export const procedure = {
  procedure: "event-store",
  domain: "session",
  service: "core",
  actions: ["start"],
  schema: { device: "String" },
  indexes: ["device"],
  testing: {
    handlers: [{ action: "start", examples: [{ payload: { device: "a" } }] }],
    examples: [
      { action: "start", payload: { device: "a" } },
      { action: "start", payload: { device: "b" } },
    ],
  },
};

export const node = (script, args, options) =>
  spawnSync(process.execPath, ["--input-type=module", "-e", script, ...args], {
    encoding: "utf8",
    ...options,
  });

// What is deployed unless a test names another kind of procedure.
export const eventStore = {
  domain: "event-store",
  scriptDir,
  source: "core/session/event_store",
  procedure,
  files: { "handlers.js": handlersSource },
};

// `overrides` are merged into the procedure's blossm.yaml. `kind` is the
// procedure deployed: its CLI domain and script, its folder, blossm.yaml and
// source files. `tools` are more executables for its PATH, by name.
export const deploy = (
  root,
  config,
  args = [],
  overrides = {},
  { domain, scriptDir, source: folder, procedure, files } = eventStore,
  tools = {},
) => {
  const workspace = fs.mkdtempSync(path.join(root, "workspace-"));
  const source = path.join(workspace, folder);
  const bin = path.join(workspace, "bin");
  const capture = path.join(workspace, "capture");
  const calls = path.join(workspace, "gcloud-calls");
  fs.mkdirSync(source, { recursive: true });
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(workspace, "config.yaml"), yaml.stringify(config));
  fs.writeFileSync(
    path.join(source, "blossm.yaml"),
    yaml.stringify({ runtimeServiceAccounts, ...procedure, ...overrides }),
  );
  for (const [name, contents] of Object.entries(files)) {
    // A file may belong to another procedure of the workspace.
    fs.mkdirSync(path.dirname(path.join(source, name)), { recursive: true });
    fs.writeFileSync(path.join(source, name), contents);
  }
  fs.writeFileSync(
    path.join(bin, "gcloud"),
    `#!/bin/sh\necho "$@" >> "${calls}"\n/bin/cp -R . "${capture}"\n`,
    { mode: 0o755 },
  );
  for (const [name, contents] of Object.entries(tools))
    fs.writeFileSync(path.join(bin, name), contents, { mode: 0o755 });
  const result = node(
    `const [deploy, domain, dir, ...args] = process.argv.slice(1);
     await (await import(deploy)).default({ domain, dir })(
       args,
       () => ({ operationName: "store", operationHash: "hash" }),
     );`,
    [deployUrl, domain, scriptDir, "--env", "development", ...args],
    { cwd: source, env: { PATH: bin, TMPDIR: workspace } },
  );
  const read = (file) => fs.readFileSync(path.join(capture, file), "utf8");
  return {
    result,
    source,
    capture,
    read,
    calls: fs.existsSync(calls)
      ? fs.readFileSync(calls, "utf8").trim().split("\n")
      : [],
    remaining: fs
      .readdirSync(workspace)
      .filter((entry) => entry.startsWith("blossm-")),
  };
};

// A kind of procedure for `deploy`, read from a workspace kept under
// test/fixtures: the procedure in `folder`, with every other file of that
// workspace written beside it.
export const fixture = (workspace, folder, domain) => {
  const root = path.join(cliDir, "blossm/test/fixtures", workspace);
  const own = path.join(folder, "blossm.yaml");
  return {
    domain,
    scriptDir: path.join(
      cliDir,
      `blossm/src/${domain.replaceAll("-", "_")}/deploy`,
    ),
    source: folder,
    procedure: yaml.parse(fs.readFileSync(path.join(root, own), "utf8")),
    files: Object.fromEntries(
      fs
        .readdirSync(root, { recursive: true })
        .filter(
          (file) => file != own && fs.statSync(path.join(root, file)).isFile(),
        )
        .map((file) => [
          path.relative(folder, file),
          fs.readFileSync(path.join(root, file), "utf8"),
        ]),
    ),
  };
};

export const deployment = (build) => {
  const index = build.steps.findIndex((step) => step.args?.includes("deploy"));
  return {
    args: build.steps[index]?.args,
    variables:
      index > 0 &&
      JSON.parse(
        Buffer.from(build.steps[index - 1].args.at(-1), "base64").toString(),
      ),
  };
};
