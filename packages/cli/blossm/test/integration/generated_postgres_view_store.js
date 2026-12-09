import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import yaml from "yaml";
import { connect } from "@blossm/postgres-database";
import { cliDir } from "../load.js";
import { deploy, profile } from "../postgres_deploy_fixture.js";

// Starts the view store entrypoint the real deploy command renders for
// PostgreSQL, with the generated local Compose environment, against a native
// PostgreSQL database, and runs the generated service's own base integration
// suite against it: the suite a build runs before it deploys. Dependencies
// are linked to this workspace's packages. Nothing is installed, built into
// an image, submitted or deployed. This is not evidence of npm publication,
// the container image, Cloud SQL connectivity or IAM.
if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

const target = new URL(process.env.TEST_POSTGRES_URL);
const user = decodeURIComponent(target.username) || os.userInfo().username;

const example = (ip, agent) => {
  const device = { ip, type: "mobile", platform: "ios", agent };
  return { update: { device }, get: { body: { device } } };
};
const viewStore = {
  domain: "view-store",
  scriptDir: path.join(cliDir, "blossm/src/view_store/deploy"),
  source: "views/stores/sessions/view_store",
  procedure: {
    procedure: "view-store",
    name: "sessions",
    group: false,
    one: false,
    schema: {
      device: {
        ip: "String",
        type: { type: "String" },
        platform: "String",
        agent: "String",
      },
    },
    testing: {
      examples: [
        example("some-ip", "some-agent"),
        example("some-other-ip", "some-other-agent"),
      ],
    },
  },
  files: {},
};

const run = (command, args, options) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"])
      child[name].on("data", (chunk) => (out[name] += chunk));
    child.once("close", (status) => resolve({ status, ...out }));
  });

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const examples = [
  ...viewStore.procedure.testing.examples,
  example("a-third-ip", "a-third-agent"),
  example("a-fourth-ip", "a-fourth-agent"),
];
// The same view as it is, and with more examples than two, as many rows and
// as one: the suite then reads a row among others.
const kinds = {
  "a view of many rows": {},
  "a view of many rows, with further examples": { testing: { examples } },
  // Sorted by agent: the examples' agents are some, some-other, a-third and
  // a-fourth.
  ...Object.fromEntries(
    [
      ["many rows", {}],
      ["one row", { one: true }],
      ["many rows and a context", { context: "principal" }],
    ].map(([kind, shape]) => [
      `a view of ${kind}, with sorts`,
      {
        ...shape,
        indexes: [[{ "device.agent": 1 }], [{ "device.ip": -1 }]],
        sorts: [{ "device.agent": 1 }, { "device.ip": -1 }],
        testing: {
          examples,
          sorts: [
            { index: 0, order: [3, 2, 0, 1] },
            { index: 1, order: [1, 0, 2, 3] },
          ],
        },
      },
    ]),
  ),
  // Its rows belong to groups, and a read asks core which groups the caller
  // is in. Here a stand-in answers with the group the suite writes.
  "a grouped view": { group: true },
  "a view of one row, with further examples": {
    one: true,
    testing: { examples },
  },
};

for (const [kind, overrides] of Object.entries(kinds))
  describe(`Generated PostgreSQL view-store service, ${kind}`, function () {
    this.timeout(120000);
    // Only this run's schema is ever dropped.
    const namespace = `blossm_cli_${crypto.randomUUID().replaceAll("-", "")}`;
    let root;
    let database;
    let child;
    let exited;
    let output = "";
    let capture;
    let port;
    let standIn;
    const asked = [];

    before(async () => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-pg-view-service-"));
      database = connect({
        connectionString: process.env.TEST_POSTGRES_URL,
        max: 1,
      });

      const config = profile();
      config.defaults.viewStore = "postgres";
      config.vendors.viewStore = {
        postgres: {
          connections: {
            development: {
              database: "blossm_views",
              user: "blossm_views",
              max: 2,
              cloudSqlInstance: "blossm-network-development:us-east1:blossm-pg",
              passwordSecret: { name: "blossm-views-password", version: "1" },
            },
          },
        },
      };
      const made = deploy(root, config, [], overrides, viewStore);
      assert.equal(made.result.status, 0, made.result.stderr);
      capture = made.capture;

      // Link exactly what the service declares, so an undeclared import cannot
      // resolve: what it runs with, and what its suite is run with.
      const manifest = JSON.parse(made.read("package.json"));
      for (const name of Object.keys({
        ...manifest.dependencies,
        ...manifest.devDependencies,
      })) {
        const link = path.join(capture, "node_modules", name);
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.symlinkSync(
          fs.realpathSync(path.join(cliDir, "../../node_modules", name)),
          link,
          "dir",
        );
      }

      port = await freePort();
      const generated = yaml.parse(made.read("docker-compose.yaml")).services
        .main.environment;
      assert.equal(generated.NODE_ENV, "local");
      assert.equal(
        generated.PG_NAMESPACE,
        overrides.context ? `${overrides.context}_sessions` : "sessions",
      );
      // The service addresses core's fact by a name only Compose resolves, so
      // its calls to the local network are sent to the stand-in instead.
      standIn = http.createServer((request, response) => {
        // The service first asks Google for a token to call with.
        if (!request.url.startsWith("/computeMetadata/"))
          asked.push(decodeURIComponent(request.url));
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify([
            {
              root: "some-group-root",
              service: "some-group-service",
              network: "some-group-network",
            },
          ]),
        );
      });
      await new Promise((resolve) => standIn.listen(0, "127.0.0.1", resolve));
      const redirect = path.join(root, "redirect.mjs");
      fs.writeFileSync(
        redirect,
        `const send = globalThis.fetch;
globalThis.fetch = (url, options) =>
  send(String(url).replace(/^http:\\/\\/(metadata\\.google\\.internal|[^/]*\\.local\\.network)/, "http://127.0.0.1:${standIn.address().port}"), options);
`,
      );
      child = spawn(process.execPath, ["--import", redirect, "index.js"], {
        cwd: capture,
        env: {
          ...Object.fromEntries(
            Object.entries(generated)
              .filter(([, value]) => value != null)
              .map(([key, value]) => [key, `${value}`]),
          ),
          PORT: `${port}`,
          PG_HOST: target.hostname,
          PG_DATABASE: decodeURIComponent(target.pathname.slice(1)) || user,
          PG_USER: user,
          // The entrypoint requires a value; a trust-authenticated server
          // ignores it.
          PG_PASSWORD: decodeURIComponent(target.password) || "unused",
          PG_NAMESPACE: namespace,
          // The entrypoint passes no port; the driver reads its own variable.
          PGPORT: `${target.port || 5432}`,
          PATH: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      exited = new Promise((resolve) => child.once("exit", resolve));
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk) => (output += chunk));

      const deadline = Date.now() + 30000;
      for (;;) {
        if (child.exitCode != null || child.signalCode != null)
          throw new Error(`The service exited during startup.\n${output}`);
        if (Date.now() > deadline)
          throw new Error(`The service did not start in time.\n${output}`);
        const ready = await fetch(`http://127.0.0.1:${port}/_check-in`, {
          signal: AbortSignal.timeout(1000),
        }).then(
          (response) => response.ok,
          () => false,
        );
        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    });

    after(async () => {
      try {
        if (standIn) standIn.close();
        if (child && child.exitCode == null && child.signalCode == null) {
          child.kill("SIGTERM");
          const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
          await exited;
          clearTimeout(kill);
        }
      } finally {
        try {
          if (database) {
            await database.query(
              `DROP SCHEMA IF EXISTS "${namespace}" CASCADE`,
            );
            await database.end();
          }
        } finally {
          if (root) fs.rmSync(root, { recursive: true, force: true });
        }
      }
    });

    it("starts from the generated environment and makes its own tables", async () => {
      const { rows } = await database.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name",
        [namespace],
      );
      assert.deepEqual(rows, [
        { table_name: "view_marks" },
        { table_name: "views" },
      ]);
    });

    it("passes the base integration suite its build runs before deploying", async () => {
      // Not run synchronously: the stand-in answers from this process.
      const suite = await run(
        process.execPath,
        [
          path.join(cliDir, "../../node_modules/mocha/bin/mocha.js"),
          "--timeout",
          "60000",
          "base_test/integration/index.js",
        ],
        {
          cwd: capture,
          env: {
            MAIN_CONTAINER_NAME: `127.0.0.1:${port}`,
            // The suite scopes its rows as the view is scoped.
            ...(overrides.context && { CONTEXT: overrides.context }),
            NODE_ENV: "local",
            PATH: "",
          },
        },
      );
      assert.equal(
        suite.status,
        0,
        `${suite.stdout}\n${suite.stderr}\n--- service ---\n${output}`,
      );
      assert.match(suite.stdout, /\d+ passing/);
      assert.doesNotMatch(suite.stdout, /failing|pending/);
      assert.equal(child.exitCode, null, output);
      // Only a grouped view asks for groups, and it asks as the caller.
      assert.equal(asked.length > 0, !!overrides.group);
      for (const url of asked) assert.match(url, /context\[principal\]/);
    });
  });
