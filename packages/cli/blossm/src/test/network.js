import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import yaml from "yaml";
import normalize from "@blossm/normalize-cli";
import roboSay from "@blossm/robo-say";
import rootDir from "@blossm/cli-root-dir";
import mergeCliTemplate from "@blossm/merge-cli-template";
import procedureConfigs from "@blossm/merge-cli-template/src/procedure_configs.js";
import scripts from "@blossm/merge-cli-template/src/package_scripts.js";
import { connect } from "@blossm/postgres-database";

import { configFn as command } from "../command/index.js";
import { configFn as commandGateway } from "../command_gateway/index.js";
import { configFn as eventStore } from "../event_store/index.js";
import { configFn as fact } from "../fact/index.js";
import { configFn as factGateway } from "../fact_gateway/index.js";
import { configFn as projection } from "../projection/index.js";
import { configFn as viewComposite } from "../view_composite/index.js";
import { configFn as viewGateway } from "../view_gateway/index.js";
import { configFn as viewStore } from "../view_store/index.js";
import depCache from "./dep_cache.js";
import stubServer from "./doubles/stub_server.js";

// `blossm test --network`: runs the base suites a build runs before it
// deploys, for every procedure of the workspace, on this machine alone.
//
// A build starts a procedure beside the procedures and stand-ins its
// generated Compose file names, from images, with a database of its own.
// Here the same Compose file is read and each of its services is started as
// a process on loopback from the workspace's own source, all on one
// PostgreSQL server under namespaces made for the run and dropped after it.
// The cloud packages are swapped for the doubles in ./doubles, so nothing
// asks for a credential, and a call to a host the run did not start is
// refused as it is made.

// The kinds of procedure a build runs a base suite for.
const kinds = {
  command,
  "command-gateway": commandGateway,
  "event-store": eventStore,
  fact,
  "fact-gateway": factGateway,
  projection,
  "view-composite": viewComposite,
  "view-gateway": viewGateway,
  "view-store": viewStore,
};

const here = path.dirname(fileURLToPath(import.meta.url));
const preload = path.join(here, "doubles/preload.mjs");
// The packages installed beside this CLI: the workspace's own when the CLI
// is installed in it, the Blossm repository's when run from there.
const installRoot = path.resolve(here, "../../../../..");

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

// What to remove however the run ends, a failed assembly included: that
// exits the process where it fails.
const staged = new Set();
const children = new Set();
process.on("exit", () => {
  for (const child of children) child.kill("SIGKILL");
  for (const dir of staged) fs.rmSync(dir, { recursive: true, force: true });
});

// A procedure assembled as its build assembles it, with its packages linked.
const stage = async ({ file, config }, { env, cache, workspace }) => {
  const workingDir = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-"));
  staged.add(workingDir);
  await mergeCliTemplate({
    scriptDir: path.join(
      here,
      `../${config.procedure.replaceAll("-", "_")}/deploy`,
    ),
    workingDir,
    env,
    path: path.dirname(file),
    // Nothing of a deployment is read: only what a local run is made from.
    dry: true,
    configFn: kinds[config.procedure],
  });
  // A suite fills what its environment leaves unset from a file like these,
  // and the run alone says what a process is given.
  for (const entry of fs.readdirSync(workingDir))
    if (entry == ".env" || entry.startsWith(".env."))
      fs.rmSync(path.join(workingDir, entry));
  depCache({ dir: workingDir, cache, roots: [workspace, installRoot] });
  return workingDir;
};

const start = ({ name, port, cwd, args, env }) => {
  const service = { name, port, output: "" };
  service.child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(service.child);
  for (const stream of [service.child.stdout, service.child.stderr])
    stream.on("data", (chunk) => (service.output += chunk));
  service.exited = new Promise((resolve) =>
    service.child.once("exit", () => {
      children.delete(service.child);
      resolve();
    }),
  );
  return service;
};

const listening = async (service) => {
  const { name, child, port } = service;
  const deadline = Date.now() + 30000;
  for (;;) {
    if (child.exitCode != null || child.signalCode != null)
      throw new Error(`${name} exited as it started.\n${service.output}`);
    if (Date.now() > deadline)
      throw new Error(`${name} did not start in time.\n${service.output}`);
    const answered = await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (answered) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const stop = async ({ child, exited }) => {
  if (child.exitCode != null || child.signalCode != null) return;
  child.kill("SIGTERM");
  const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
  await exited;
  clearTimeout(kill);
};

// A suite, run as the build's script of that name runs it, with its output
// shown as it is written. Says whether it passed.
const suite = ({ script, cwd, env }) =>
  new Promise((resolve, reject) => {
    const [, ...args] = scripts[script].split(" ");
    const child = spawn(
      process.execPath,
      [
        "--import",
        preload,
        path.join(cwd, "node_modules/mocha/bin/mocha.js"),
        ...args,
      ],
      { cwd, env, stdio: ["ignore", "inherit", "inherit"] },
    );
    children.add(child);
    child.once("error", reject);
    child.once("exit", (code) => {
      children.delete(child);
      resolve(code == 0);
    });
  });

// The workspace procedure a Compose service runs an image of.
const ownerOf = (environment, procedures) =>
  procedures.find(
    ({ config }) =>
      config.procedure == environment.PROCEDURE &&
      ["domain", "service", "name", "context"].every(
        (key) =>
          (config[key] ?? null) == (environment[key.toUpperCase()] ?? null),
      ),
  );

// Runs one procedure's base suites. Says whether they passed.
const run = async (procedure, options) => {
  const { procedures, postgres, stub, namespace } = options;
  const dirs = new Map();
  const dirOf = async (owner) => {
    if (!dirs.has(owner.file))
      dirs.set(owner.file, await stage(owner, options));
    return dirs.get(owner.file);
  };
  const services = [];
  try {
    const main = await dirOf(procedure);
    const compose = yaml.parse(
      fs.readFileSync(path.join(main, "docker-compose.yaml"), "utf8"),
    );

    // Everything is assembled before anything is started.
    const plans = [];
    for (const [key, service] of Object.entries(compose.services)) {
      const environment = Object.fromEntries(
        Object.entries(service.environment ?? {})
          .filter(([, value]) => value != null)
          .map(([name, value]) => [name, `${value}`]),
      );
      if (key == "main")
        plans.push({
          name: key,
          host: `${environment.OPERATION_HASH}.${environment.NETWORK}`,
          cwd: main,
          environment,
        });
      else if (service.build)
        plans.push({
          name: service.container_name,
          host: service.container_name,
          cwd: path.join(main, "http_dependency"),
          environment,
          standIn: true,
        });
      else if (environment.PROCEDURE) {
        const owner = ownerOf(environment, procedures);
        if (!owner)
          throw new Error(
            `${service.container_name} is a ${environment.PROCEDURE} this workspace does not hold, so it cannot be started here. State a stand-in for it in testing.dependencies.`,
          );
        plans.push({
          name: path.relative(options.workspace, path.dirname(owner.file)),
          host: service.container_name,
          cwd: await dirOf(owner),
          environment,
        });
      } else if (key != "postgres")
        throw new Error(
          `The ${key} service is not one a hermetic test runs: set defaults.eventStore and defaults.viewStore to postgres in config.yaml.`,
        );
    }

    for (const plan of plans) plan.port = await freePort();
    const routes = JSON.stringify(
      Object.fromEntries(
        plans.map(({ host, port }) => [host, `127.0.0.1:${port}`]),
      ),
    );
    const environmentOf = ({ environment, port }) => ({
      ...environment,
      ...(environment.PG_HOST && {
        PG_HOST: postgres.hostname,
        PG_DATABASE: postgres.database,
        PG_USER: postgres.user,
        PG_PASSWORD: postgres.password,
        PG_NAMESPACE: `${namespace}_${environment.PG_NAMESPACE}`,
        // The driver's own variables: an entrypoint passes it no port.
        PGHOST: postgres.hostname,
        PGPORT: postgres.port,
        PGDATABASE: postgres.database,
        PGUSER: postgres.user,
        PGPASSWORD: postgres.password,
      }),
      PORT: `${port}`,
      BLOSSM_TEST_STUB: stub,
      BLOSSM_TEST_ROUTES: routes,
      PATH: "",
    });
    const [mainPlan] = plans.filter(({ name }) => name == "main");
    const suiteEnv = {
      ...environmentOf(mainPlan),
      // What a build writes to the suite's .env.
      MAIN_CONTAINER_NAME: `127.0.0.1:${mainPlan.port}`,
    };

    if (
      fs.existsSync(path.join(main, "base_test/unit")) &&
      !(await suite({ script: "test:base-unit", cwd: main, env: suiteEnv }))
    )
      return false;
    if (!fs.existsSync(path.join(main, "base_test/integration"))) return true;

    for (const plan of plans)
      services.push(
        start({
          name: plan.name,
          port: plan.port,
          cwd: plan.cwd,
          args: plan.standIn ? ["index.js"] : ["--import", preload, "index.js"],
          env: environmentOf(plan),
        }),
      );
    await Promise.all(services.map(listening));

    const passed = await suite({
      script: "test:base-integration",
      cwd: main,
      env: suiteEnv,
    });
    // What the procedures said is the only account of a refusal inside one.
    if (!passed)
      for (const { name, output } of services)
        if (output) console.error(`--- ${name} ---\n${output}`);
    return passed;
  } finally {
    await Promise.all(services.map(stop));
    for (const dir of dirs.values()) {
      fs.rmSync(dir, { recursive: true, force: true });
      staged.delete(dir);
    }
  }
};

export default async (args) => {
  const input = await normalize({
    entrypointType: "path",
    entrypointDefault: ".",
    args,
    flags: [
      { name: "network", type: Boolean, default: false },
      // Only the procedures in these folders.
      { name: "only", type: [String], default: [] },
      // None whose folder, from the workspace's root, starts with these.
      { name: "ignore", type: [String], default: [] },
      { name: "postgres", type: String },
    ],
  });
  const url = input.postgres || process.env.TEST_POSTGRES_URL;
  if (!url)
    throw new Error(
      "Name a disposable PostgreSQL 17 database with --postgres <url> or TEST_POSTGRES_URL.",
    );
  const target = new URL(url);
  const user = decodeURIComponent(target.username) || os.userInfo().username;
  const postgres = {
    hostname: target.hostname,
    port: `${target.port || 5432}`,
    database: decodeURIComponent(target.pathname.slice(1)) || user,
    user,
    // An entrypoint requires a value; a server that trusts the login
    // ignores it.
    password: decodeURIComponent(target.password) || "unused",
  };

  const workspace = rootDir.path();
  const procedures = procedureConfigs(workspace);
  const only = input.only.map((dir) => path.resolve(dir));
  const selected = procedures.filter(({ file, config }) => {
    const dir = path.dirname(file);
    return (
      kinds[config.procedure] &&
      (!only.length ||
        only.some((o) => dir == o || dir.startsWith(`${o}${path.sep}`))) &&
      !input.ignore.some((prefix) =>
        path.relative(workspace, dir).startsWith(prefix),
      )
    );
  });
  if (!selected.length) throw new Error("No procedure to test was found.");

  // Only this run's schemas are ever dropped.
  const prefix = `t${crypto.randomBytes(4).toString("hex")}`;
  const stub = await stubServer({
    roles: fs
      .readdirSync(workspace, { recursive: true })
      .filter(
        (file) =>
          path.basename(file) == "roles.yaml" &&
          !file.split(path.sep).includes("node_modules"),
      )
      .map((file) => path.join(workspace, file)),
    secrets: JSON.parse(process.env.BLOSSM_TEST_SECRETS || "{}"),
  });
  const database = connect({ connectionString: url, max: 1 });
  const failed = [];
  try {
    for (const [index, procedure] of selected.entries()) {
      const at = path.relative(workspace, path.dirname(procedure.file)) || ".";
      console.log(roboSay(`Testing ${at}...`));
      const passed = await run(procedure, {
        procedures,
        postgres,
        stub: stub.url,
        namespace: `${prefix}_${index}`,
        workspace,
        env: rootDir.config().defaultEnv || "development",
        cache: path.join(workspace, ".blossm/cache/deps"),
      }).catch((error) => {
        console.error(error.message);
        return false;
      });
      if (!passed) failed.push(at);
    }
  } finally {
    try {
      const { rows } = await database.query(
        "SELECT schema_name FROM information_schema.schemata WHERE starts_with(schema_name, $1)",
        [`${prefix}_`],
      );
      for (const { schema_name } of rows)
        await database.query(`DROP SCHEMA "${schema_name}" CASCADE`);
    } finally {
      await database.end();
      await stub.close();
    }
  }
  if (failed.length)
    throw new Error(
      `${failed.length} of ${selected.length} procedures failed:\n${failed.join("\n")}`,
    );
  console.log(roboSay(`${selected.length} procedures passed.`));
};
