import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import yaml from "yaml";
import { connect } from "@blossm/postgres-database";
import { hasOptions } from "@blossm/format-mongodb-schema";
import { string as dateString } from "@blossm/datetime";
import hash from "@blossm/hash";
import requestClient from "@blossm/request";
import * as chai from "chai";
import { cliDir, load } from "../load.js";
import { deploy, profile, procedure } from "../postgres_deploy_fixture.js";

// Starts the entrypoint the real deploy command renders, with the generated
// local Compose environment, against a native PostgreSQL database, and drives
// it over loopback HTTP. The service's declared dependencies are linked to
// this workspace's real packages: nothing is installed, built into an image,
// submitted or deployed, and the only `gcloud` on any PATH is a recording
// double. This is not evidence of npm publication, the container image, Cloud
// SQL connectivity or IAM.
if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

const target = new URL(process.env.TEST_POSTGRES_URL);
const user = decodeURIComponent(target.username) || os.userInfo().username;
const endpoint = `${target.hostname}:${target.port || 5432}`;
// Only this run's schema is ever dropped.
const namespace = `blossm_cli_${crypto.randomUUID().replaceAll("-", "")}`;
const applicationName = `blossm-cli-${crypto.randomUUID().slice(0, 8)}`;
const tables = ["blockchain", "counts", "events", "publications", "snapshots"];
// Declared beside the fixture's `device`, and held by none of its examples: a
// plain field, a nested one, a list of values and a list of objects.
const unheld = {
  note: "String",
  owner: { name: "String" },
  tags: ["String"],
  items: [{ code: "String" }],
  // A map with a child called `type`, as a session's device is declared.
  origin: { ip: "String", type: { type: "String" } },
  // A map with a nested `Object` child (e.g. RFC 7519 claims.aud), which
  // accepts any value and must be skipped by the wrong-value generator while
  // sibling typed fields and the parent map are still tested.
  claims: { exp: "Number", aud: "Object" },
};

// Preloaded into the service: records every resolved module and every
// outbound socket destination.
const recorder = (loaded, sockets) => `
import { registerHooks } from "node:module";
import { appendFileSync } from "node:fs";
import net from "node:net";
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    appendFileSync(${JSON.stringify(loaded)}, result.url + "\\n");
    return result;
  },
});
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const destination =
    first !== null && typeof first == "object"
      ? (first.path ?? (first.host ?? "localhost") + ":" + first.port)
      : typeof first == "string" && !/^\\d+$/.test(first)
        ? first
        : (typeof args[1] == "string" ? args[1] : "localhost") + ":" + first;
  appendFileSync(${JSON.stringify(sockets)}, destination + "\\n");
  return connect.apply(this, args);
};
`;

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const lines = (file) =>
  fs.existsSync(file)
    ? [...new Set(fs.readFileSync(file, "utf8").trim().split("\n"))]
    : [];

describe("Generated PostgreSQL event-store service", function () {
  this.timeout(60000);
  let root;
  let database;
  let child;
  let exited;
  let output = "";
  let url;
  let environment;
  let loaded;
  let sockets;
  let gcloudCalls;
  let generatedSuite;
  let config;

  const request = (route, options = {}) =>
    fetch(`${url}${route}`, {
      signal: AbortSignal.timeout(15000),
      ...options,
      ...(options.body && {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(options.body),
      }),
    });
  const event = (eventRoot, payload) => ({
    event: {
      headers: {
        root: eventRoot,
        idempotency: crypto.randomUUID(),
        topic: `some-topic.${procedure.domain}.${procedure.service}`,
        created: new Date().toISOString(),
        action: "start",
        domain: procedure.domain,
        service: procedure.service,
        network: environment.NETWORK,
        version: 0,
      },
      payload,
    },
  });
  const append = (...eventData) => request("/", { body: { eventData } });
  const count = async (table, eventRoot) =>
    Number(
      (
        await database.query(
          `SELECT count(*) FROM "${namespace}"."${table}"${
            eventRoot ? " WHERE root = $1" : ""
          }`,
          eventRoot ? [eventRoot] : [],
        )
      ).rows[0].count,
    );

  const numbers = async (eventRoot) =>
    (
      await database.query(
        `SELECT number::integer FROM "${namespace}"."events" WHERE root = $1 ORDER BY number`,
        [eventRoot],
      )
    ).rows.map(({ number }) => number);

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-pg-service-"));
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 1,
    });

    // The real deploy command assembles the service; its only `gcloud` is the
    // fixture's recording double.
    const { result, capture, read, calls } = deploy(root, profile(), [], {
      schema: { ...procedure.schema, ...unheld },
    });
    generatedSuite = path.join(capture, "base_test");
    config = JSON.parse(read("config.json"));
    assert.equal(result.status, 0, result.stderr);
    // After the deployer's own identity checks, which the fixture's double
    // only records (see ../postgres_event_store.js for the whole list).
    assert.equal(
      calls.at(-1),
      "beta builds submit . --config=build.yaml --project=blossm-network-development",
    );

    // Link exactly the declared runtime dependencies to their workspace
    // sources, so an undeclared import cannot resolve.
    for (const name of Object.keys(
      JSON.parse(read("package.json")).dependencies,
    )) {
      const link = path.join(capture, "node_modules", name);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(
        fs.realpathSync(path.join(cliDir, "../../node_modules", name)),
        link,
        "dir",
      );
    }

    loaded = path.join(root, "loaded");
    sockets = path.join(root, "sockets");
    gcloudCalls = path.join(root, "service-gcloud-calls");
    const bin = path.join(root, "service-bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, "gcloud"),
      `#!/bin/sh\necho "$@" >> "${gcloudCalls}"\n`,
      { mode: 0o755 },
    );
    const preload = path.join(root, "record.mjs");
    fs.writeFileSync(preload, recorder(loaded, sockets));

    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    // The generated Compose environment, pointed at the supplied database.
    // PG_MAX and every non-connection value stay exactly as generated.
    const generated = yaml.parse(read("docker-compose.yaml")).services.main
      .environment;
    assert.equal(generated.NODE_ENV, "local");
    assert.equal(generated.PG_MAX, "2");
    environment = {
      ...Object.fromEntries(
        Object.entries(generated)
          .filter(([, value]) => value != null)
          .map(([key, value]) => [key, `${value}`]),
      ),
      PORT: `${port}`,
      PG_HOST: target.hostname,
      PG_DATABASE: decodeURIComponent(target.pathname.slice(1)) || user,
      PG_USER: user,
      // The entrypoint requires a value; a trust-authenticated server ignores it.
      PG_PASSWORD: decodeURIComponent(target.password) || "unused",
      PG_NAMESPACE: namespace,
      // The entrypoint passes no port; the driver reads its standard variable.
      PGPORT: `${target.port || 5432}`,
      PGAPPNAME: applicationName,
      PATH: bin,
    };

    child = spawn(
      process.execPath,
      ["--import", pathToFileURL(preload).href, "index.js"],
      { cwd: capture, env: environment, stdio: ["ignore", "pipe", "pipe"] },
    );
    exited = new Promise((resolve) => child.once("exit", resolve));
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => (output += chunk));

    const deadline = Date.now() + 30000;
    for (;;) {
      if (child.exitCode != null || child.signalCode != null)
        throw new Error(`The service exited during startup.\n${output}`);
      if (Date.now() > deadline)
        throw new Error(`The service did not start in time.\n${output}`);
      const ready = await fetch(`${url}/_check-in`, {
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
      if (child && child.exitCode == null && child.signalCode == null) {
        child.kill("SIGTERM");
        const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
        await exited;
        clearTimeout(kill);
      }
    } finally {
      try {
        if (database) {
          await database.query(`DROP SCHEMA IF EXISTS "${namespace}" CASCADE`);
          await database.end();
        }
      } finally {
        if (root) fs.rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it("starts from the generated environment and prepares its own namespace", async () => {
    const { rows } = await database.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name",
      [namespace],
    );
    assert.deepEqual(
      rows.map((row) => row.table_name),
      tables,
    );
    // The entrypoint resolved the workspace adapter and the real driver.
    const modules = lines(loaded);
    for (const expected of [
      "packages/procedures/event_stores/postgres/server/index.js",
      "node_modules/pg/lib/index.js",
    ])
      assert(
        modules.some((module) => module.endsWith(expected)),
        expected,
      );
  });

  // The generated suite's end-to-end happy path (stream-aggregates?timestamp
  // with server-authoritative committed timestamps, blocks, and indexes) run
  // against the live PostgreSQL event-store service on a fresh namespace.
  it("passes the generated base integration happy path against real PostgreSQL", async () => {
    const suite = "blossm/src/event_store/deploy/src/base_test/integration";
    const cases = new Map();
    await load(`${suite}/index.js`, {
      chai,
      chaiDatetime: () => {},
      sinonChai: () => {},
      crypto,
      hash,
      hasOptions,
      dateString,
      uuid: crypto.randomUUID,
      config,
      topics: {},
      expectations: (
        await import(
          pathToFileURL(path.join(generatedSuite, "expectations.js"))
        )
      ).default,
      process: {
        env: { ...environment, MAIN_CONTAINER_NAME: new URL(url).host },
      },
      describe: (_name, fn) => fn(),
      before: () => {},
      after: () => {},
      it: (name, fn) => cases.set(name, fn),
      request: requestClient,
    });
    await cases.get("should return successfully")();
  });

  it("appends, normalizes, reads and counts over HTTP", async () => {
    const eventRoot = crypto.randomUUID();
    assert.equal((await request(`/${eventRoot}`)).status, 404);
    assert.deepEqual(await (await request(`/count/${eventRoot}`)).json(), {
      count: 0,
    });

    assert.equal((await append(event(eventRoot, { device: "a" }))).status, 204);
    const first = await (await request(`/${eventRoot}`)).json();
    assert.equal(first.headers.root, eventRoot);
    assert.equal(first.headers.lastEventNumber, 0);
    assert.deepEqual(first.state, { device: "a" });

    // The schema declared in blossm.yaml casts and strips before storage.
    assert.equal(
      (await append(event(eventRoot, { device: 7, undeclared: true }))).status,
      204,
    );
    const second = await (await request(`/${eventRoot}`)).json();
    assert.equal(second.headers.lastEventNumber, 1);
    assert.deepEqual(second.state, { device: "7" });
    assert.deepEqual(await (await request(`/count/${eventRoot}`)).json(), {
      count: 2,
    });
    assert.equal(await count("events", eventRoot), 2);
  });

  it("rejects an invalid payload with a client error and stores nothing", async () => {
    const eventRoot = crypto.randomUUID();
    const response = await append(
      event(eventRoot, { device: "a" }),
      event(eventRoot, { device: { nested: true } }),
    );
    assert.equal(response.status, 400);
    assert.equal(await count("events", eventRoot), 0);
    assert.equal(await count("counts", eventRoot), 0);
  });

  // The generated suite's own wrong-value test, run against this service, so
  // the store's real schema validation is what refuses each value.
  it("refuses a wrong value for every declared field no example holds", async () => {
    const suite = "blossm/src/event_store/deploy/src/base_test/integration";
    assert.equal(
      fs.readFileSync(
        path.join(generatedSuite, "integration/index.js"),
        "utf8",
      ),
      fs.readFileSync(path.join(cliDir, suite, "index.js"), "utf8"),
    );
    const sent = [];
    const cases = new Map();
    await load(`${suite}/index.js`, {
      chai,
      chaiDatetime: () => {},
      sinonChai: () => {},
      crypto,
      hash: undefined,
      hasOptions,
      dateString: () => new Date().toISOString(),
      uuid: crypto.randomUUID,
      config,
      topics: {},
      expectations: (
        await import(
          pathToFileURL(path.join(generatedSuite, "expectations.js"))
        )
      ).default,
      process: {
        env: { ...environment, MAIN_CONTAINER_NAME: new URL(url).host },
      },
      describe: (_name, fn) => fn(),
      before: () => {},
      after: () => {},
      it: (name, fn) => cases.set(name, fn),
      request: {
        post: async (to, { body }) => {
          const response = await fetch(to, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
          });
          const [{ event }] = body.eventData;
          sent.push({ ...event, status: response.status });
          return { statusCode: response.status };
        },
      },
    });
    await cases.get("should return an error if incorrect params")();

    // Every request was refused as a client error and stored nothing.
    assert.ok(sent.length);
    for (const { headers, payload, status } of sent) {
      assert.equal(status, 400, JSON.stringify(payload));
      assert.equal(await count("events", headers.root), 0);
    }
    // Each unheld field was sent wrong inside the first example's payload,
    // whole and, for the nested and listed ones, one level down.
    const wrong = (field) =>
      sent
        .filter(({ payload }) => field in payload)
        .map(({ payload }) => {
          assert.equal(payload.device, "a");
          return payload[field];
        });
    assert.deepEqual(wrong("note"), [{ a: 1 }]);
    assert.deepEqual(wrong("owner"), [{ name: { a: 1 } }, "bad-object"]);
    assert.deepEqual(wrong("tags"), [[{ a: 1 }], { some: "bad-array" }]);
    assert.deepEqual(wrong("items"), [[{ code: { a: 1 } }], "bad-array"]);
    assert.deepEqual(wrong("origin"), [
      { ip: { a: 1 } },
      { type: { a: 1 } },
      "bad-object",
    ]);
    assert.deepEqual(wrong("claims"), [
      { exp: "some-string" },
      "bad-object",
    ]);
    // The generated service declares what its suite imports.
    assert.ok(
      JSON.parse(
        fs.readFileSync(path.join(generatedSuite, "../package.json"), "utf8"),
      ).devDependencies["@blossm/format-mongodb-schema"],
    );
  });

  it("creates chained blocks signed by the local key", async () => {
    assert.equal(
      (await append(event(crypto.randomUUID(), { device: "a" }))).status,
      204,
    );
    const create = async () => {
      const response = await request("/create-block", { method: "POST" });
      assert.equal(response.status, 200);
      return response.json();
    };
    const previous = await create();
    const block = await create();
    assert.equal(block.headers.pHash, previous.hash);
    assert.equal(block.headers.number, previous.headers.number + 1);
    for (const { hash, headers, signature } of [previous, block])
      assert(
        crypto.verify(
          null,
          Buffer.from(hash),
          Buffer.from(headers.key, "base64").toString("utf8"),
          Buffer.from(signature, "base64"),
        ),
      );
  });

  it("serves a burst of 64 mixed reads and writes through its pool of two", async () => {
    const shared = crypto.randomUUID();
    assert.equal((await append(event(shared, { device: "a" }))).status, 204);
    // 32 appends to one root, between 16 aggregate and 16 count reads of it.
    // A request that never answers fails on its own timeout.
    const responses = await Promise.all(
      Array.from({ length: 64 }, (_, index) =>
        index % 2 == 0
          ? append(event(shared, { device: "a" }))
          : request(index % 4 == 1 ? `/${shared}` : `/count/${shared}`),
      ),
    );
    assert.deepEqual(
      responses.map((response) => response.status),
      responses.map((_, index) => (index % 2 == 0 ? 204 : 200)),
    );
    // Nothing was lost: with the first, 33 events numbered without a gap.
    assert.deepEqual(await numbers(shared), [...Array(33).keys()]);
    assert.deepEqual(await (await request(`/count/${shared}`)).json(), {
      count: 33,
    });
    // Idle clients stay in the pool, so this is the peak the burst reached,
    // and none is left inside a transaction or a query.
    const { rows } = await database.query(
      "SELECT state FROM pg_stat_activity WHERE application_name = $1",
      [applicationName],
    );
    assert(rows.length >= 1 && rows.length <= 2, `${rows.length} connections`);
    assert.deepEqual(
      rows.map(({ state }) => state),
      rows.map(() => "idle"),
    );
  });

  it("lets one of 32 concurrent appends take a number and answers the rest 412", async () => {
    const eventRoot = crypto.randomUUID();
    const responses = await Promise.all(
      Array.from({ length: 32 }, () =>
        append({ ...event(eventRoot, { device: "a" }), number: 0 }),
      ),
    );
    assert.deepEqual(responses.map((response) => response.status).sort(), [
      204,
      ...Array(31).fill(412),
    ]);
    assert.deepEqual(await numbers(eventRoot), [0]);
    assert.equal(await count("counts", eventRoot), 1);
  });

  it("answers a repeated append as a duplicate and stores it once", async () => {
    const eventRoot = crypto.randomUUID();
    const body = {
      eventData: [{ ...event(eventRoot, { device: "a" }), number: 0 }],
      returnOutcomes: true,
    };
    const outcomes = [];
    for (let attempt = 0; attempt < 2; attempt++)
      outcomes.push(await (await request("/", { body })).json());
    assert.deepEqual(outcomes, [
      { outcomes: ["committed"] },
      { outcomes: ["duplicate"] },
    ]);
    assert.deepEqual(await numbers(eventRoot), [0]);
  });

  it("keeps the local bypass: no outbox, no cloud client, no cloud call", async () => {
    assert.equal(
      (await append(event(crypto.randomUUID(), { device: "a" }))).status,
      204,
    );
    // Local mode stores no pending publication.
    assert.equal(await count("publications"), 0);

    // The shared logger statically imports its Cloud Logging transport in
    // every mode and constructs it only in deployed environments. No other
    // cloud client may load.
    const modules = lines(loaded);
    assert.deepEqual(
      modules.filter(
        (module) =>
          /\/packages\/vendors\/gcp\/(?!log_transports\/)/.test(module) ||
          /\/node_modules\/@google-cloud\/(pubsub|kms|tasks|scheduler|storage|secret-manager)\//.test(
            module,
          ),
      ),
      [],
    );
    assert(modules.some((module) => module.endsWith("/local.js")));
    assert(!modules.some((module) => module.endsWith("/cloud.js")));

    // Every socket the service opened went to the database.
    const destinations = lines(sockets);
    assert(destinations.length > 0);
    assert.deepEqual(
      destinations.filter((destination) => destination != endpoint),
      [],
    );
    assert(!fs.existsSync(gcloudCalls), "the service must not run gcloud");
    assert.equal(child.exitCode, null, output);
  });
});
