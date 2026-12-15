import assert from "node:assert/strict";
import { stub, replace, restore, useFakeTimers } from "sinon";
import deps from "../deps.js";
import { certificates, standIn } from "./stand_in.js";

const value = { some: "value" };
const password = "stand-in-password";
const variables = ["REDIS_CONNECTION", "REDIS_PASSWORD"];
let sequence = 0;
const load = async () =>
  (await import(`../index.js?test=${sequence++}`)).default;
const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describe("Redis cache", () => {
  let certs;
  let previous;
  let lines;
  const connection = (fields) =>
    JSON.stringify({
      host: "127.0.0.1",
      port: 6378,
      ca: [certs.authority],
      ...fields,
    });
  const configure = (fields) => {
    process.env.REDIS_CONNECTION = connection(fields);
    process.env.REDIS_PASSWORD = password;
  };
  const logged = async (text) => {
    for (let waited = 0; !lines.some((line) => line.includes(text)); waited++) {
      assert.ok(waited < 500, `never logged: ${text}`);
      await wait(20);
    }
  };
  before(function () {
    this.timeout(30000);
    certs = certificates();
  });
  beforeEach(() => {
    previous = variables.map((name) => process.env[name]);
    for (const name of variables) delete process.env[name];
    lines = [];
    for (const method of ["log", "error"])
      replace(console, method, (...args) => lines.push(args.join(" ")));
  });
  afterEach(() => {
    restore();
    for (const [index, name] of variables.entries()) {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    }
  });

  describe("configuration", () => {
    let client;
    let createClient;
    beforeEach(() => {
      const actualClient = deps.redis.createClient();
      for (const command of ["SET", "GET", "EXPIRE"])
        assert.equal(typeof actualClient[command], "function");
      client = {
        isReady: true,
        SET: stub().resolves("OK"),
        GET: stub().resolves(JSON.stringify(value)),
        EXPIRE: stub().resolves(1),
        on: stub(),
        connect: stub().resolves(),
      };
      createClient = stub().returns(client);
      replace(deps, "redis", { createClient });
    });
    it("authenticates over verified TLS with every configured authority", async () => {
      configure({ ca: [certs.authority, certs.otherAuthority] });
      await load();
      assert.deepEqual(createClient.args, [
        [
          {
            password,
            disableOfflineQueue: true,
            socket: {
              host: "127.0.0.1",
              port: 6378,
              tls: true,
              ca: [certs.authority, certs.otherAuthority],
              rejectUnauthorized: true,
              connectTimeout: 5000,
            },
          },
        ],
      ]);
      assert.equal(client.connect.callCount, 1);
    });
    it("writes a value and its expiry in one command", async () => {
      configure();
      const cache = await load();
      await cache.writeObject("key", value, { seconds: 2 });
      assert.deepEqual(client.SET.args, [
        [
          "key",
          JSON.stringify(value),
          { expiration: { type: "EX", value: 2 } },
        ],
      ]);
      assert.deepEqual(await cache.readObject("key"), value);
      assert.deepEqual(client.GET.args, [["key"]]);
      await cache.touch("key", { seconds: 3 });
      assert.deepEqual(client.EXPIRE.args, [["key", 3]]);
      client.GET.resolves(null);
      assert.equal(await cache.readObject("absent"), undefined);
    });
    it("refuses a write without a positive whole TTL", async () => {
      const cache = await load();
      for (const seconds of [undefined, 0, -1, 1.5, "2"])
        await assert.rejects(
          cache.writeObject("key", value, { seconds }),
          TypeError,
        );
      assert.equal(await cache.readObject("key"), undefined);
    });
    it("uses only the process-local cache with neither variable set", async () => {
      // The removed host and port variables select nothing.
      replace(process, "env", {
        ...process.env,
        REDIS_HOST: "127.0.0.1",
        REDIS_PORT: "6379",
      });
      const cache = await load();
      await cache.writeObject("key", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("key"), value);
      assert.equal(createClient.callCount, 0);
    });
    const refusals = {
      "only the connection": () => delete process.env.REDIS_PASSWORD,
      "only the password": () => delete process.env.REDIS_CONNECTION,
      "an empty password": () => (process.env.REDIS_PASSWORD = ""),
      "a connection that is not JSON": () =>
        (process.env.REDIS_CONNECTION = `{"host":"127.0.0.1"`),
      "a connection that is not an object": () =>
        (process.env.REDIS_CONNECTION = "null"),
      "no host": () => configure({ host: undefined }),
      "a host that is not text": () => configure({ host: 127 }),
      "a host with a scheme": () => configure({ host: "rediss://127.0.0.1" }),
      "no port": () => configure({ port: undefined }),
      "a port as text": () => configure({ port: "6378" }),
      "a port out of range": () => configure({ port: 65536 }),
      "a fractional port": () => configure({ port: 6378.5 }),
      "no authorities": () => configure({ ca: undefined }),
      "an empty authority list": () => configure({ ca: [] }),
      "one authority outside a list": () => configure({ ca: certs.authority }),
      "an authority that is not a certificate": () =>
        configure({ ca: [certs.authority, "not a certificate"] }),
    };
    for (const [name, arrange] of Object.entries(refusals))
      it(`refuses to start with ${name}`, async () => {
        configure();
        arrange();
        await assert.rejects(load(), (error) => {
          assert.match(error.message, /^Redis configuration is invalid: /);
          for (const secret of [password, "127.0.0.1", "6378", "MII"])
            assert.ok(!error.message.includes(secret), error.message);
          return true;
        });
        // Never a plaintext or unauthenticated client instead.
        assert.equal(createClient.callCount, 0);
      });
  });

  describe("process-local cache", () => {
    it("really expires a value", async function () {
      this.timeout(5000);
      const cache = await load();
      await cache.writeObject("key", value, { seconds: 1 });
      assert.deepEqual(await cache.readObject("key"), value);
      await wait(1100);
      assert.equal(await cache.readObject("key"), undefined);
    });
    it("touches a live value", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        const cache = await load();
        await cache.writeObject("key", value, { seconds: 2 });
        clock.tick(1999);
        await cache.touch("key", { seconds: 2 });
        clock.tick(1999);
        assert.deepEqual(await cache.readObject("key"), value);
        clock.tick(1);
        assert.equal(await cache.readObject("key"), undefined);
      } finally {
        clock.restore();
      }
    });
    it("starts a fresh TTL on every write", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        const cache = await load();
        await cache.writeObject("key", value, { seconds: 1 });
        clock.tick(999);
        await cache.writeObject("key", { changed: "value" }, { seconds: 1 });
        clock.tick(999);
        assert.deepEqual(await cache.readObject("key"), { changed: "value" });
        clock.tick(1);
        assert.equal(await cache.readObject("key"), undefined);
      } finally {
        clock.restore();
      }
    });
    it("does not create or revive an entry by touching it", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        const cache = await load();
        await cache.touch("absent", { seconds: 10 });
        assert.equal(await cache.readObject("absent"), undefined);
        await cache.writeObject("key", value, { seconds: 1 });
        clock.tick(1000);
        await cache.touch("key", { seconds: 10 });
        assert.equal(await cache.readObject("key"), undefined);
      } finally {
        clock.restore();
      }
    });
  });

  // Real sockets, TLS and time against the stand-in server, which is not Redis.
  describe("against a stand-in server", function () {
    this.timeout(20000);
    let servers;
    let clients;
    const serve = async (options) => {
      const server = await standIn({ password, ...certs.server, ...options });
      servers.push(server);
      return server;
    };
    const connect = async (server, { ready = true, ...fields } = {}) => {
      configure({ port: server.port, ...fields });
      const cache = await load();
      if (ready) await logged("Redis ready");
      return cache;
    };
    beforeEach(() => {
      servers = [];
      clients = [];
      const { createClient } = deps.redis;
      replace(deps, "redis", {
        createClient: (options) => {
          clients.push(createClient(options));
          return clients.at(-1);
        },
      });
    });
    afterEach(async () => {
      // Nothing the cache logs may name the endpoint or carry a secret.
      for (const line of lines)
        for (const secret of [
          password,
          "127.0.0.1",
          "CERTIFICATE",
          ...servers.map(({ port }) => String(port)),
        ])
          assert.ok(!line.includes(secret), line);
      for (const client of clients) client.destroy();
      for (const server of servers) await server.close();
    });

    it("stores and reads values after AUTH over verified TLS", async () => {
      const server = await serve();
      const cache = await connect(server);
      await cache.writeObject("key", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("key"), value);
      assert.equal(server.entries.get("key").value, JSON.stringify(value));
      assert.deepEqual(server.commands.slice(-2), ["SET", "GET"]);
      assert.deepEqual(lines, ["Redis ready"]);
    });
    it("really expires a value, and touching extends only a live one", async () => {
      const server = await serve();
      const cache = await connect(server);
      await cache.writeObject("brief", value, { seconds: 1 });
      await cache.writeObject("touched", value, { seconds: 1 });
      await cache.touch("touched", { seconds: 60 });
      await cache.touch("absent", { seconds: 60 });
      await wait(1100);
      assert.equal(await cache.readObject("brief"), undefined);
      assert.deepEqual(await cache.readObject("touched"), value);
      assert.equal(await cache.readObject("absent"), undefined);
      await cache.touch("brief", { seconds: 60 });
      assert.equal(await cache.readObject("brief"), undefined);
      assert.ok(!server.entries.has("absent") && !server.entries.has("brief"));
    });

    // Each is refused before anything is cached there. Only the server that
    // proved its identity is sent the password at all.
    const refused = {
      "a wrong password": {
        server: () => ({ password: "another-password" }),
        kind: "SimpleError",
        identified: true,
      },
      "an authority that did not sign the server": {
        client: () => ({ ca: [certs.otherAuthority] }),
        kind: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      },
      "a certificate for another host": {
        server: () => certs.misnamedServer,
        kind: "ERR_TLS_CERT_ALTNAME_INVALID",
      },
      "a server without TLS": {
        server: () => ({ key: undefined, cert: undefined }),
        kind: "ConnectionTimeoutError",
      },
    };
    for (const [
      name,
      { server: serverOptions, client, kind, identified },
    ] of Object.entries(refused))
      it(`caches locally and stores nothing with ${name}`, async () => {
        const server = await serve(serverOptions?.());
        const cache = await connect(server, { ready: false, ...client?.() });
        await logged("Redis unavailable, caching locally");
        assert.deepEqual(lines, [
          `Redis unavailable, caching locally (${kind})`,
        ]);
        await cache.writeObject("key", value, { seconds: 60 });
        assert.deepEqual(await cache.readObject("key"), value);
        assert.deepEqual(server.commands, []);
        assert.equal(server.entries.size, 0);
        assert.equal(server.received().includes(password), !!identified);
      });

    it("caches locally through an initial outage, then recovers", async () => {
      const reserved = await serve();
      const { port } = reserved;
      await reserved.close();
      const cache = await connect(reserved, { ready: false });
      await logged("Redis unavailable, caching locally (ECONNREFUSED)");
      await cache.writeObject("during", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("during"), value);
      const server = await serve({ port });
      await logged("Redis ready");
      // What the outage cached stays local; Redis answers from here on.
      assert.equal(await cache.readObject("during"), undefined);
      await cache.writeObject("after", value, { seconds: 60 });
      assert.equal(server.entries.get("after").value, JSON.stringify(value));
      assert.equal(lines.length, 2);
    });
    it("answers locally when the connection drops under a command, then recovers", async () => {
      const server = await serve();
      const cache = await connect(server);
      server.behaviour.dropOn = "GET";
      assert.equal(await cache.readObject("key"), undefined);
      await logged("Redis unavailable, caching locally");
      await cache.writeObject("key", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("key"), value);
      assert.equal(server.entries.size, 0);
      server.behaviour.dropOn = undefined;
      lines.length = 0;
      await logged("Redis ready");
      await cache.writeObject("after", value, { seconds: 60 });
      assert.equal(server.entries.get("after").value, JSON.stringify(value));
    });
    it("waits a bounded time for a reply, then pauses before trying again", async () => {
      const server = await serve();
      const cache = await connect(server);
      const clock = useFakeTimers({ now: Date.now(), toFake: ["Date"] });
      try {
        server.behaviour.silent = true;
        const started = performance.now();
        assert.equal(await cache.readObject("key"), undefined);
        const waited = performance.now() - started;
        assert.ok(waited >= 900 && waited < 3000, `waited ${waited}ms`);
        assert.deepEqual(lines.slice(1), [
          "Redis unavailable, caching locally (ETIMEDOUT)",
        ]);
        // During the pause nothing is sent, so nothing is waited for.
        const sent = server.commands.length;
        await cache.writeObject("key", value, { seconds: 60 });
        assert.deepEqual(await cache.readObject("key"), value);
        assert.equal(server.commands.length, sent);
        server.behaviour.silent = false;
        clock.tick(5000);
        await cache.writeObject("after", value, { seconds: 60 });
        assert.equal(server.entries.get("after").value, JSON.stringify(value));
      } finally {
        clock.restore();
      }
    });
  });
});
