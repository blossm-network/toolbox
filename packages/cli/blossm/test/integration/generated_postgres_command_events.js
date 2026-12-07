import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import yaml from "yaml";
import operationHash from "@blossm/operation-hash";
import { connect } from "@blossm/postgres-database";
import { cliDir } from "../load.js";
import { deploy, fixture, profile } from "../postgres_deploy_fixture.js";
import push from "../../../utils/merge_cli_template/template/base_test/pubsub.js";

// Starts the two entrypoints the real deploy command renders for the fixture
// in ../fixtures/command_events: its PostgreSQL event store, and its command
// that runs on that store's `answer` event. Each runs with its generated local
// Compose environment against a native PostgreSQL database, and the command
// reaches the store over loopback where Compose would resolve its name.
// Dependencies are linked to this workspace's packages. Nothing is installed,
// built into an image, submitted or deployed, and no notice goes through
// Pub/Sub: each is posted to the command's route as Pub/Sub would push it.
// This is not evidence of the subscriptions, dead letters or IAM.
if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

const target = new URL(process.env.TEST_POSTGRES_URL);
const user = decodeURIComponent(target.username) || os.userInfo().username;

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

describe("Generated command that runs on an event, on PostgreSQL", function () {
  this.timeout(120000);
  // Only this run's schema is ever dropped.
  const namespace = `blossm_cli_${crypto.randomUUID().replaceAll("-", "")}`;
  const services = {};
  let root;
  let database;
  let metadata;
  let redirect;
  let rule;

  // One generated service, started from what the deploy command assembled.
  const start = async (name, kind, environment = {}, overrides = {}) => {
    const made = deploy(root, profile(), [], overrides, kind);
    assert.equal(made.result.status, 0, made.result.stderr);
    // Link exactly what the service declares, so an undeclared import cannot
    // resolve: what it runs with, and what its suite is run with.
    const manifest = JSON.parse(made.read("package.json"));
    for (const dependency of Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    })) {
      const link = path.join(made.capture, "node_modules", dependency);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(
        fs.realpathSync(path.join(cliDir, "../../node_modules", dependency)),
        link,
        "dir",
      );
    }
    const generated = Object.fromEntries(
      Object.entries(
        yaml.parse(made.read("docker-compose.yaml")).services.main.environment,
      )
        .filter(([, value]) => value != null)
        .map(([key, value]) => [key, `${value}`]),
    );
    assert.equal(generated.NODE_ENV, "local");
    const port = await freePort();
    const service = (services[name] = {
      ...made,
      generated,
      url: `http://127.0.0.1:${port}`,
      output: "",
    });
    service.child = spawn(
      process.execPath,
      [...(redirect ? ["--import", redirect] : []), "index.js"],
      {
        cwd: made.capture,
        env: { ...generated, ...environment, PORT: `${port}`, PATH: "" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    service.exited = new Promise((resolve) =>
      service.child.once("exit", resolve),
    );
    for (const stream of [service.child.stdout, service.child.stderr])
      stream.on("data", (chunk) => (service.output += chunk));
    const deadline = Date.now() + 30000;
    for (;;) {
      if (service.child.exitCode != null || service.child.signalCode != null)
        throw new Error(`${name} exited during startup.\n${service.output}`);
      if (Date.now() > deadline)
        throw new Error(`${name} did not start in time.\n${service.output}`);
      const ready = await fetch(`${service.url}/_check-in`, {
        signal: AbortSignal.timeout(1000),
      }).then(
        (response) => response.ok,
        () => false,
      );
      if (ready) return service;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  const post = (url, body) =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  const output = () =>
    Object.entries(services)
      .map(([name, { output }]) => `--- ${name} ---\n${output}`)
      .join("\n");

  // An `answer` event saved to the store directly, as another writer would.
  const saved = async (eventRoot) => {
    const response = await post(services.store.url, {
      eventData: [
        {
          event: {
            headers: {
              root: eventRoot,
              idempotency: crypto.randomUUID(),
              topic: "answer.challenge.core",
              created: new Date().toISOString(),
              action: "answer",
              domain: "challenge",
              service: "core",
              network: services.store.generated.NETWORK,
              version: 0,
            },
            payload: { code: "123456" },
          },
          number: 0,
        },
      ],
      returnEvents: true,
    });
    assert.equal(response.status, 200, output());
    return (await response.json()).events[0];
  };
  // The notice of a stored event, pushed to the command as Pub/Sub pushes it.
  const pushed = (event, id = rule.id) =>
    post(
      `${services.command.url}/_events/${encodeURIComponent(id)}`,
      push(event),
    );
  // The command asked by a request, as a gateway asks it.
  const requested = (eventRoot) =>
    post(services.command.url, {
      root: eventRoot,
      headers: {
        issued: new Date().toISOString(),
        accepted: new Date().toISOString(),
        id: crypto.randomUUID(),
      },
      payload: { code: "123456" },
      context: {},
    });
  // What the store holds for the work one answer starts: the answer, then
  // its completion, on the answer's root, and one note on a root of its own.
  const written = async (eventRoot) => {
    const { rows } = await database.query(
      `SELECT hash, root, doc->'headers'->>'action' AS action, doc->'payload' AS payload FROM "${namespace}".events WHERE root = ANY($1) ORDER BY root, number`,
      [[eventRoot, `${eventRoot}-note`]],
    );
    return rows;
  };
  const finished = async (eventRoot, source) => {
    const events = await written(eventRoot);
    assert.deepEqual(
      events.map(({ root, action }) => `${action} ${root}`),
      [
        `answer ${eventRoot}`,
        `complete ${eventRoot}`,
        `note ${eventRoot}-note`,
      ],
      output(),
    );
    if (source) assert.equal(events[0].hash, source.hash);
    return events[1].hash;
  };

  // The suite the service's build runs, against the service as started here.
  const baseSuite = ({ capture, generated, url }) =>
    run(
      process.execPath,
      [
        "--import",
        redirect,
        path.join(cliDir, "../../node_modules/mocha/bin/mocha.js"),
        "--timeout",
        "60000",
        "base_test/integration/index.js",
      ],
      {
        cwd: capture,
        env: {
          // What the build writes to the suite's .env.
          ...generated,
          MAIN_CONTAINER_NAME: new URL(url).host,
          PATH: "",
        },
      },
    );

  before(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-pg-command-events-"));
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 1,
    });

    await start(
      "store",
      fixture("command_events", "core/challenge/event_store", "event-store"),
      {
        PG_HOST: target.hostname,
        PG_DATABASE: decodeURIComponent(target.pathname.slice(1)) || user,
        PG_USER: user,
        // The entrypoint requires a value; a trust-authenticated server
        // ignores it.
        PG_PASSWORD: decodeURIComponent(target.password) || "unused",
        PG_NAMESPACE: namespace,
        // The entrypoint passes no port; the driver reads its own variable.
        PGPORT: `${target.port || 5432}`,
      },
    );

    // The command addresses the store by a name only Compose resolves, and
    // first asks Google for a token to call it with. Both are sent to
    // loopback: the store itself, and a stand-in with no token to give.
    metadata = http.createServer((_request, response) => {
      response.statusCode = 404;
      response.end();
    });
    await new Promise((resolve) => metadata.listen(0, "127.0.0.1", resolve));
    const storeHost = `${operationHash("challenge", "core", "event-store")}.${
      services.store.generated.NETWORK
    }`;
    const file = path.join(root, "redirect.mjs");
    fs.writeFileSync(
      file,
      `const send = globalThis.fetch;
const to = {
  ${JSON.stringify(`http://${storeHost}`)}: ${JSON.stringify(services.store.url)},
  "http://metadata.google.internal": "http://127.0.0.1:${metadata.address().port}",
};
globalThis.fetch = (url, options) => {
  const { origin, hostname } = new URL(url);
  // The suite calls the command where this test started it.
  if (hostname == "127.0.0.1") return send(url, options);
  if (!to[origin]) throw new Error("Unexpected call to " + origin);
  return send(to[origin] + String(url).slice(origin.length), options);
};
`,
    );
    redirect = pathToFileURL(file).href;

    await start(
      "command",
      fixture("command_events", "core/challenge/commands/answer", "command"),
    );
    [rule] = JSON.parse(services.command.read("config.json")).rules;
  });

  after(async () => {
    try {
      if (metadata) metadata.close();
      for (const { child, exited } of Object.values(services))
        if (child.exitCode == null && child.signalCode == null) {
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

  it("is given its rule, and its store beside it on PostgreSQL", () => {
    assert.deepEqual(rule, {
      id: "answer.challenge.core",
      action: "answer",
      domain: "challenge",
      service: "core",
    });
    const compose = yaml.parse(services.command.read("docker-compose.yaml"));
    assert.equal(
      compose.services["challenge-core"].environment.PG_NAMESPACE,
      "core_challenge",
    );
  });

  it("passes the base integration suite its build runs before deploying", async () => {
    const suite = await baseSuite(services.command);
    assert.equal(
      suite.status,
      0,
      `${suite.stdout}\n${suite.stderr}\n${output()}`,
    );
    assert.match(suite.stdout, /3 passing/);
    assert.doesNotMatch(suite.stdout, /failing|pending/);
    // The step that states an event left one answer finished, however often
    // its notice was pushed and its work run again.
    await finished("some-other-challenge");
    // The step that is a request finished its own in the same way.
    await finished("some-challenge");
  });

  it("fails the base suite of a command whose work differs from run to run", async () => {
    const kind = fixture(
      "command_events",
      "core/challenge/commands/answer",
      "command",
    );
    const note = "root: `${source.headers.root}-note`";
    assert.ok(kind.files["main.js"].includes(note));
    const [, step] = kind.procedure.testing.steps;
    const changing = await start(
      "changing",
      {
        ...kind,
        files: {
          ...kind.files,
          // A root made up on each run: the work is not the same twice.
          "main.js": kind.files["main.js"].replace(
            note,
            "root: `${source.headers.root}-${Date.now()}-note`",
          ),
        },
      },
      {},
      // Only the step that states an event, for an answer of its own.
      {
        testing: {
          ...kind.procedure.testing,
          steps: [{ ...step, root: "a-changing-challenge" }],
        },
      },
    );
    const suite = await baseSuite(changing);
    assert.notEqual(suite.status, 0, suite.stdout);
    // Every push was answered, since finished work is not run again. Only
    // the forced rerun shows it.
    assert.match(suite.stdout, /2 passing/);
    assert.match(suite.stdout, /1 failing/);
    assert.match(
      suite.stdout,
      /This step already wrote something else\.[^]*command\/event\/rerun\.js/,
    );
  });

  it("gives the handler the whole stored event", async () => {
    const eventRoot = crypto.randomUUID();
    const source = await saved(eventRoot);
    assert.equal((await pushed(source)).status, 204, output());
    const [, completion, note] = await written(eventRoot);
    // Both were written from the event's own hash and root.
    assert.equal(note.payload.answer, source.hash);
    assert.equal(completion.payload.answer, source.hash);
  });

  it("finishes once when the notice is pushed first and a request follows", async () => {
    const eventRoot = crypto.randomUUID();
    const source = await saved(eventRoot);
    assert.equal((await pushed(source)).status, 204, output());
    const completion = await finished(eventRoot, source);

    const response = await requested(eventRoot);
    assert.equal(response.status, 200, output());
    // The request answers with the completion the push stored.
    assert.deepEqual(await response.json(), { completion });
    assert.equal(await finished(eventRoot, source), completion);
  });

  it("finishes once when the request finishes first and its notice follows", async () => {
    const eventRoot = crypto.randomUUID();
    const response = await requested(eventRoot);
    // It saved the answer itself.
    assert.equal(response.status, 202, output());
    const { completion } = await response.json();
    assert.equal(await finished(eventRoot), completion);

    const [{ hash }] = await written(eventRoot);
    const source = await (
      await fetch(`${services.store.url}/events/${hash}`)
    ).json();
    for (const answer of [
      await pushed(source),
      ...(await Promise.all([pushed(source), pushed(source)])),
    ])
      assert.equal(answer.status, 204, output());
    assert.equal(await finished(eventRoot, source), completion);
  });

  it("finishes once when the notice and a request arrive together", async () => {
    for (let i = 0; i < 5; i++) {
      const eventRoot = crypto.randomUUID();
      const source = await saved(eventRoot);
      const [push, request] = await Promise.all([
        pushed(source),
        requested(eventRoot),
      ]);
      assert.equal(push.status, 204, output());
      assert.equal(request.status, 200, output());
      assert.deepEqual(await request.json(), {
        completion: await finished(eventRoot, source),
      });
    }
  });

  it("refuses a notice for a rule it does not declare, or for another rule's event", async () => {
    const eventRoot = crypto.randomUUID();
    const source = await saved(eventRoot);
    assert.equal((await pushed(source, "complete.challenge.core")).status, 400);
    assert.equal(
      (
        await pushed({
          ...source,
          headers: { ...source.headers, action: "complete" },
        })
      ).status,
      400,
    );
    // An event that is not stored will not appear later.
    assert.equal((await pushed({ ...source, hash: "not-stored" })).status, 400);
    assert.deepEqual(
      (await written(eventRoot)).map(({ action }) => action),
      ["answer"],
    );
    for (const { child } of Object.values(services))
      assert.equal(child.exitCode, null, output());
  });
});
