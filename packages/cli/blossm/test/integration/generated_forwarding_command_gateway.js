import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import yaml from "yaml";
import { cliDir } from "../load.js";
import { deploy, profile } from "../postgres_deploy_fixture.js";

// Builds the stock gateways `blossm init` writes, for a network that is not
// its own core, with the real deploy command. Starts the generated gateway
// entrypoint with the generated local Compose environment, starts each
// stand-in the generated Compose file names from the generated stand-in
// server and its generated mocks, and runs the gateway's own base
// integration suite: the suite a build runs before it deploys. Compose's
// names are resolved here: a host the Compose file does not name is not
// reachable, as in a build. The one cloud read replaced is the secret a
// gateway names its callers with. Nothing is installed, built into an image,
// submitted or deployed. A passing suite says the gateway forwards each
// route to the host and path the core's gateway has; it says nothing of the
// core's own routes, credentials or authorization.
//
// The session gateway's `save` asks for a valid access token. Its suite gets
// one from the core's own session services, which a build pulls from the
// core's registry and nothing here can run. So for that gateway the suite is
// not run: what is held is that the build names those services from the
// core's registry, that a route with no token asked for is forwarded, and
// that `save` refuses a caller with no token or a false one before anything
// is forwarded.
const templates = path.join(
  cliDir,
  "blossm/src/init/template_services/base/domains",
);
const runtimeServiceAccounts = {
  development:
    "blossm-gateway@blossm-network-development.iam.gserviceaccount.com",
};

const CORE_REGISTRY = "us-east1-docker.pkg.dev/example-core-development/blossm";
// What the suite's token is made by: the core's session services and what
// they read.
const tokenServices = [
  "command.core.session.upgrade",
  "command.core.session.access",
  "event-store.core.session",
  "event-store.core.role",
  "event-store.core.principal",
  "event-store.core.account",
  "fact.core.session.terminated",
  "fact.core.role.permissions",
  "fact.core.principal.roles",
  "fact.core.scene.deleted",
  "event-store.core.scene",
];

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const link = (directory, names) => {
  for (const name of names) {
    const to = path.join(directory, "node_modules", name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.symlinkSync(
      fs.realpathSync(path.join(cliDir, "../../node_modules", name)),
      to,
      "dir",
    );
  }
};

const reachable = async (url) => {
  for (let tries = 0; tries < 300; tries++) {
    if (
      await fetch(url, { signal: AbortSignal.timeout(1000) }).then(
        () => true,
        () => false,
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${url} did not start in time.`);
};

const stop = async (child) => {
  if (!child || child.exitCode != null || child.signalCode != null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await exited;
};

for (const [domain, { answers, unsigned, refused, core }] of Object.entries({
  session: {
    answers: { start: 202, save: 202, "change-scene": 202, terminate: 202 },
    // What a caller with no token gets.
    unsigned: { start: 202, save: 401, "change-scene": 202, terminate: 202 },
    // Refused by this gateway itself, which forwards nothing for it.
    refused: ["save"],
    core: tokenServices,
  },
  challenge: {
    answers: { answer: 401 },
    unsigned: { answer: 401 },
    refused: [],
    core: [],
  },
}))
  describe(`Generated ${domain} gateway forwarding to another network's core`, function () {
    this.timeout(120000);
    const host = `c.${domain}.core.local.core.network`;
    let root;
    let capture;
    let compose;
    let gateway;
    let gatewayPort;
    let peer;
    let peerPort;
    let output = "";

    // The generated stand-in server with its generated mocks, or with each
    // answering `code` instead.
    const startPeer = async (code) => {
      const { environment } = compose.services[host];
      peer = spawn(process.execPath, ["index.js"], {
        cwd: path.join(capture, "http_dependency"),
        env: {
          PATH: "",
          PORT: `${peerPort}`,
          MOCKS: code
            ? JSON.stringify(
                JSON.parse(environment.MOCKS).map((mock) => ({
                  ...mock,
                  code,
                })),
              )
            : environment.MOCKS,
        },
        stdio: "ignore",
      });
      await reachable(`http://127.0.0.1:${peerPort}`);
    };

    const suite = () =>
      new Promise((resolve) => {
        const child = spawn(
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
              MAIN_CONTAINER_NAME: `127.0.0.1:${gatewayPort}`,
              NODE_ENV: "local",
              PATH: "",
            },
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        let stdout = "";
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.stderr.on("data", (chunk) => (stdout += chunk));
        child.once("close", (status) => resolve({ status, stdout }));
      });

    before(async () => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-forwarding-"));
      const folder = `services/base/domains/${domain}/command_gateway`;
      const made = deploy(
        root,
        profile({
          core: {
            network: "core.network",
            registries: { development: CORE_REGISTRY },
          },
          dependencies: {
            "core.network": {
              keys: {
                development: { root: "some-root", secretName: "some-secret" },
              },
            },
          },
        }),
        [],
        // A gateway is refused without a runtime identity of its own.
        { runtimeServiceAccounts },
        {
          domain: "command-gateway",
          scriptDir: path.join(cliDir, "blossm/src/command_gateway/deploy"),
          source: folder,
          procedure: yaml.parse(
            fs.readFileSync(
              path.join(templates, domain, "command_gateway/blossm.yaml"),
              "utf8",
            ),
          ),
          files: {},
        },
      );
      assert.equal(made.result.status, 0, made.result.stderr);
      capture = made.capture;
      compose = yaml.parse(made.read("docker-compose.yaml"));

      // Link exactly what the service and its stand-in declare.
      const manifest = JSON.parse(made.read("package.json"));
      link(
        capture,
        Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }),
      );
      link(
        path.join(capture, "http_dependency"),
        Object.keys(
          JSON.parse(made.read("http_dependency/package.json")).dependencies,
        ),
      );

      // Every stand-in the build would start, at the name Compose gives it.
      const names = Object.values(compose.services)
        .filter((service) => service.build == "./http_dependency")
        .map((service) => service.container_name);
      assert.ok(
        names.every((name) => name == host),
        `${names}`,
      );
      gatewayPort = await freePort();
      peerPort = await freePort();
      const seams = path.join(root, "seams.mjs");
      fs.writeFileSync(
        seams,
        `import { registerHooks } from "node:module";
registerHooks({
  resolve: (specifier, context, next) =>
    specifier == "@blossm/gcp-secret"
      ? {
          url: "data:text/javascript,export default { get: async () => 'some-caller-hmac-secret' };",
          shortCircuit: true,
        }
      : next(specifier, context),
});
const names = ${JSON.stringify(names)};
const send = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const target = new URL(url);
  if (target.hostname == "127.0.0.1") return send(url, options);
  if (!names.includes(target.hostname))
    throw new TypeError("No Compose service is named " + target.hostname);
  target.host = "127.0.0.1:${peerPort}";
  return send(target, options);
};
`,
      );
      gateway = spawn(process.execPath, ["--import", seams, "index.js"], {
        cwd: capture,
        env: {
          ...Object.fromEntries(
            Object.entries(compose.services.main.environment)
              .filter(([, value]) => value != null)
              .map(([key, value]) => [key, `${value}`]),
          ),
          PORT: `${gatewayPort}`,
          PATH: "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      for (const stream of [gateway.stdout, gateway.stderr])
        stream.on("data", (chunk) => (output += chunk));
      await reachable(`http://127.0.0.1:${gatewayPort}`).catch((error) => {
        throw new Error(`${error.message}\n${output}`);
      });
    });

    afterEach(() => stop(peer));
    after(async () => {
      await stop(gateway);
      if (root) fs.rmSync(root, { recursive: true, force: true });
    });

    it("starts one stand-in for the core's gateway, and of the core's own only what makes a token", () => {
      const own = Object.entries(compose.services).filter(
        ([name]) => ![host, "main", "postgres"].includes(name),
      );
      // Pulled from the core's registry, never built or looked for here.
      assert.deepEqual(
        own.map(([, service]) => service.image),
        core.map((name) => `${CORE_REGISTRY}/${name}:latest`),
      );
      assert.deepEqual(compose.services.main.depends_on, [
        ...own.map(([name]) => name),
        host,
      ]);
      assert.equal(
        compose.services.main.environment.CORE_NETWORK,
        "local.core.network",
      );
      // What lets the gateway send a route on with no node key: the build
      // has none, and the generated environment says it is one.
      assert.equal(compose.services.main.environment.NODE_ENV, "local");
      assert.deepEqual(
        JSON.parse(compose.services[host].environment.MOCKS),
        Object.entries(answers).map(([name, code]) => ({
          method: "post",
          path: `/${name}`,
          code,
        })),
      );
    });

    const post = (name, headers = {}) =>
      fetch(`http://127.0.0.1:${gatewayPort}/${name}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({
          headers: { issued: new Date().toISOString() },
          payload: {},
        }),
      });

    it("forwards a route that asks for no token, and refuses one that does before forwarding", async () => {
      await startPeer();
      for (const [name, code] of Object.entries(unsigned))
        assert.equal((await post(name)).status, code, name);
      assert.equal(gateway.exitCode, null, output);
      await stop(peer);
      // With the core's gateway gone a forwarded route fails, and a refused
      // one is refused all the same: it never left.
      for (const name of Object.keys(unsigned)) {
        const { status } = await post(name, {
          authorization: "Bearer bogusHeader.bogusPayload.bogusSignature",
        });
        if (refused.includes(name)) assert.equal(status, 401, name);
        else assert(status >= 500, `${name} ${status}`);
      }
    });

    // The rest runs the suite, which for a route that asks for a token
    // needs the core's own services.
    if (core.length) return;

    it("passes the base integration suite its build runs before deploying", async () => {
      await startPeer();
      const { status, stdout } = await suite();
      assert.equal(status, 0, `${stdout}\n--- gateway ---\n${output}`);
      assert.match(stdout, /1 passing/);
      assert.doesNotMatch(stdout, /failing|pending/);
      // What the suite saw: the stand-in's answer, through the gateway.
      for (const [name, code] of Object.entries(answers)) {
        const response = await fetch(
          `http://127.0.0.1:${gatewayPort}/${name}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              headers: { issued: new Date().toISOString() },
              payload: {},
            }),
          },
        );
        assert.equal(response.status, code, name);
      }
      assert.equal(gateway.exitCode, null, output);
    });

    it("fails that suite when the stand-in answers 500", async () => {
      await startPeer(500);
      const { status, stdout } = await suite();
      assert.notEqual(status, 0, stdout);
      assert.match(stdout, /1 failing/);
    });

    it("fails that suite when the stand-in is absent", async () => {
      const { status, stdout } = await suite();
      assert.notEqual(status, 0, stdout);
      assert.match(stdout, /1 failing/);
    });
  });
