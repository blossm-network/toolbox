import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import yaml from "yaml";
import writeConfig from "./write_config.js";
import writeCompose from "../src/write_compose/index.js";
import directCallees from "../src/direct_callees.js";

// The gateways `blossm init` writes for a network that is not its own core.
const stock = (domain) =>
  yaml.parse(
    readFileSync(
      new URL(
        `../../../blossm/src/init/template_services/base/domains/${domain}/command_gateway/blossm.yaml`,
        import.meta.url,
      ),
      "utf8",
    ),
  );

const local = { localNetwork: "local.network" };
const another = { ...local, localCoreNetwork: "local.core.network" };
const own = { ...local, localCoreNetwork: "local.network" };

describe("A command gateway's routes to another network's core", () => {
  let directory;
  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "blossm-forwarding-"));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  // What the build writes for the suite and for Compose to read.
  const written = (config, networks = another) => {
    writeConfig({ config, ...networks, workingDir: directory });
    return config.testing.dependencies;
  };
  const post = (name, code) => ({
    method: "post",
    path: `/${name}`,
    code,
    response: undefined,
    calls: undefined,
  });

  it("stands in once for the core's session gateway, with every route", () => {
    const config = stock("session");
    assert.equal(config.commands.length, 4);
    assert.deepEqual(written(config), [
      {
        procedure: "http",
        host: "c.session.core.local.core.network",
        mocks: config.commands.map(({ name }) => post(name, 202)),
      },
    ]);
  });

  it("answers exactly 401 once for a route kept by another key", () => {
    assert.deepEqual(written(stock("challenge")), [
      {
        procedure: "http",
        host: "c.challenge.core.local.core.network",
        mocks: [post("answer", 401)],
      },
    ]);
  });

  it("stands in apart for each service the routes name", () => {
    assert.deepEqual(
      written({
        procedure: "command-gateway",
        domain: "session",
        service: "app",
        commands: [
          { name: "start", protection: "none", network: "$core" },
          {
            name: "save",
            protection: "none",
            network: "$core",
            service: "core",
          },
          { name: "terminate", protection: "none", network: "$core" },
        ],
      }).map(({ host, mocks }) => [host, mocks.map((mock) => mock.path)]),
      [
        ["c.session.app.local.core.network", ["/start", "/terminate"]],
        ["c.session.core.local.core.network", ["/save"]],
      ],
    );
  });

  it("runs the command itself for a route of the gateway's own network", () => {
    const config = {
      procedure: "command-gateway",
      domain: "session",
      service: "core",
      commands: [
        { name: "own", protection: "none" },
        { name: "served", protection: "none", local: true },
        { name: "start", protection: "none", network: "$core" },
        // Another network than the core has no stand-in.
        { name: "other", protection: "none", network: "other.network" },
      ],
    };
    assert.deepEqual(written(structuredClone(config)), [
      { name: "own", domain: "session", service: "core", procedure: "command" },
      {
        procedure: "http",
        host: "c.session.core.local.core.network",
        mocks: [post("start", 202)],
      },
    ]);
    // A network that is its own core has no gateway of another's to stand
    // in for. Nothing is added for its `$core` route at all, neither here nor
    // among what the deployed gateway may call, so such a route does not yet
    // pass its suite.
    assert.deepEqual(written(structuredClone(config), own), [
      { name: "own", domain: "session", service: "core", procedure: "command" },
    ]);
  });

  it("starts the stand-in beside the gateway and nothing of the core's own", () => {
    const config = stock("session");
    written(config);
    writeCompose({
      config,
      workingDir: directory,
      procedure: "command-gateway",
      domain: "session",
      service: "core",
      port: 80,
      mainContainerName: "main",
      network: "local.network",
      host: "local.network",
      localCoreNetwork: "local.core.network",
      containerRegistery: "registry",
      baseContainerRegistery: "core-registry",
    });
    const { services } = yaml.parse(
      readFileSync(path.join(directory, "docker-compose.yaml"), "utf8"),
    );
    const peer = "c.session.core.local.core.network";
    assert.deepEqual(Object.keys(services), ["main", peer]);
    assert.deepEqual(services.main.depends_on, [peer]);
    assert.equal(services[peer].container_name, peer);
    assert.equal(services[peer].build, "./http_dependency");
    // Built here: no image is pulled for it, the core's least of all.
    assert.ok(!("image" in services[peer]));
    assert.doesNotMatch(JSON.stringify(services), /core-registry/);
  });

  // The stand-ins are for the suite only. What the deployed gateway is
  // granted to call is read from the routes apart, and has none of them.
  it("grants the deployed gateway nothing for a forwarded route", () => {
    for (const domain of ["session", "challenge"]) {
      const config = stock(domain);
      const before = directCallees(config, { coreIsOwn: false });
      written(config);
      assert.deepEqual(directCallees(config, { coreIsOwn: false }), before);
      assert.deepEqual(before, []);
    }
  });
});
