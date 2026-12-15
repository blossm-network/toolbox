import assert from "node:assert/strict";
import { stub, replace, restore, useFakeTimers } from "sinon";
import deps from "../deps.js";
import net from "node:net";
import { certificates, standIn } from "./stand_in.js";

// Every cache loaded here gets its client from the running test, and an inert
// one once that test is over, so a cache that is still reconnecting cannot
// reach a later test's server.
const { createClient: actualCreateClient } = deps.redis;
const inert = {
  on: () => {},
  connect: () => new Promise(() => {}),
  destroy: () => {},
};
let createClient;
deps.redis = {
  ...deps.redis,
  createClient: (options) => createClient?.(options) ?? inert,
};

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
  // Waits, generously, until a line has been logged that many times.
  const logged = async (text, times = 1) => {
    const count = () => lines.filter((line) => line.includes(text)).length;
    for (let waited = 0; count() < times; waited++) {
      assert.ok(waited < 2000, `never logged ${times} times: ${text}`);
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
    createClient = undefined;
    for (const [index, name] of variables.entries()) {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    }
  });

  describe("configuration", () => {
    let client;
    beforeEach(() => {
      const actualClient = actualCreateClient();
      for (const command of ["SET", "GET", "EXPIRE"])
        assert.equal(typeof actualClient[command], "function");
      client = {
        isReady: true,
        SET: stub().resolves("OK"),
        GET: stub().resolves(JSON.stringify(value)),
        EXPIRE: stub().resolves(1),
        // Ready at once, as the cache waits only so long for that.
        on: (event, handler) => event === "ready" && handler(),
        connect: stub().resolves(),
        destroy: stub(),
      };
      createClient = stub().returns(client);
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
              reconnectStrategy: false,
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
    it("refuses a touch without a positive whole TTL, and sends nothing", async () => {
      const cache = await load();
      for (const seconds of [undefined, 0, -1, 1.5, "2"])
        await assert.rejects(cache.touch("key", { seconds }), TypeError);
      assert.equal(client.EXPIRE.callCount, 0);
    });
    const unserializable = {
      "a value that refers to itself": () => {
        const circular = {};
        circular.self = circular;
        return circular;
      },
      "a value JSON has no form for": () => ({ count: 1n }),
      "no value": () => undefined,
    };
    for (const [name, make] of Object.entries(unserializable))
      it(`lets the caller hear of ${name}, with or without Redis`, async () => {
        const local = await load();
        await assert.rejects(
          local.writeObject("key", make(), { seconds: 60 }),
          TypeError,
        );
        assert.equal(await local.readObject("key"), undefined);
        configure();
        const remote = await load();
        await assert.rejects(
          remote.writeObject("key", make(), { seconds: 60 }),
          TypeError,
        );
        assert.equal(client.SET.callCount, 0);
        assert.equal(client.destroy.callCount, 0);
      });
    it("waits longer for each connection that is ready and then fails, until a command works", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        configure();
        const cache = await load();
        const readOnly = new deps.redis.SimpleError("READONLY stand-in");
        // The wait, in milliseconds, before the next connection is made.
        const waitedFor = () => {
          const made = createClient.callCount;
          for (let waited = 250; waited <= 60000; waited += 250) {
            clock.tick(250);
            if (createClient.callCount > made) return waited;
          }
          assert.fail("no connection was made");
        };
        client.SET.rejects(readOnly);
        for (const expected of [
          500, 1000, 2000, 4000, 8000, 16000, 30000, 30000,
        ]) {
          await cache.writeObject("key", value, { seconds: 600 });
          // Until the next connection, the local cache answers.
          assert.deepEqual(await cache.readObject("key"), value);
          assert.equal(waitedFor(), expected);
        }
        assert.equal(client.GET.callCount, 0);
        // One command that works, and the next failure starts over.
        client.SET.resolves("OK");
        await cache.writeObject("key", value, { seconds: 600 });
        client.SET.rejects(readOnly);
        await cache.writeObject("key", value, { seconds: 600 });
        assert.equal(waitedFor(), 500);
      } finally {
        clock.restore();
      }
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
    const accepted = {
      "a host name": () => ({ host: "cache.internal.test" }),
      "an IPv6 address": () => ({ host: "::1" }),
      "several authorities in one entry": () => ({
        ca: [`${certs.authority}\n${certs.otherAuthority}`],
      }),
    };
    for (const [name, fields] of Object.entries(accepted))
      it(`accepts ${name}`, async () => {
        configure(fields());
        await load();
        assert.equal(createClient.callCount, 1);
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
      "a host with an empty label": () => configure({ host: "cache..test" }),
      "a host ending with a dot": () => configure({ host: "cache.test." }),
      "a host label starting with a hyphen": () =>
        configure({ host: "-cache.test" }),
      "a host label ending with a hyphen": () =>
        configure({ host: "cache-.test" }),
      "a host label that is too long": () =>
        configure({ host: `${"a".repeat(64)}.test` }),
      "a host that is too long": () =>
        configure({ host: `${"a.".repeat(126)}test` }),
      "an address with a part out of range": () =>
        configure({ host: "256.0.0.1" }),
      "an address with too few parts": () => configure({ host: "10.0.1" }),
      "no port": () => configure({ port: undefined }),
      "a port as text": () => configure({ port: "6378" }),
      "a port out of range": () => configure({ port: 65536 }),
      "a fractional port": () => configure({ port: 6378.5 }),
      "no authorities": () => configure({ ca: undefined }),
      "an empty authority list": () => configure({ ca: [] }),
      "one authority outside a list": () => configure({ ca: certs.authority }),
      "an authority that is not a certificate": () =>
        configure({ ca: [certs.authority, "not a certificate"] }),
      "an authority followed by a truncated one": () =>
        configure({
          ca: [certs.authority + certs.otherAuthority.slice(0, 200)],
        }),
      "an authority followed by other text": () =>
        configure({ ca: [`${certs.authority}trailing text`] }),
      "an authority after other text": () =>
        configure({ ca: [`leading text\n${certs.authority}`] }),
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
    this.timeout(60000);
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
      // Only for this test's servers: a cache from an earlier test may still
      // be reconnecting to its own.
      createClient = (options) => {
        if (!servers.some(({ port }) => port === options.socket.port)) return;
        clients.push(actualCreateClient(options));
        return clients.at(-1);
      };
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
      createClient = undefined;
      for (const client of clients)
        try {
          client.destroy();
        } catch {
          // Already retired by the cache.
        }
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
        // The cache's deadline or the client's, whichever is noticed first.
        kind: "(ETIMEDOUT|ConnectionTimeoutError)",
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
        assert.equal(lines.length, 1);
        assert.match(
          lines[0],
          new RegExp(`^Redis unavailable, caching locally \\(${kind}\\)$`),
        );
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
      await logged("Redis ready", 2);
      await cache.writeObject("after", value, { seconds: 60 });
      assert.equal(server.entries.get("after").value, JSON.stringify(value));
      assert.deepEqual(await cache.readObject("after"), value);
    });
    it("reads back a value written while the connection failed", async () => {
      const server = await serve();
      const cache = await connect(server);
      server.behaviour.dropOn = "SET";
      await cache.writeObject("key", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("key"), value);
      assert.equal(server.entries.size, 0);
      assert.ok(!server.commands.includes("GET"));
      assert.equal(clients[0].isOpen, false);
    });
    for (const reply of ["READONLY", "OOM"])
      it(`retires a connection whose server refuses writes with ${reply}, then reconnects`, async () => {
        const server = await serve();
        const cache = await connect(server);
        server.behaviour.refuseWrites = reply;
        await cache.writeObject("key", value, { seconds: 60 });
        assert.deepEqual(await cache.readObject("key"), value);
        assert.equal(server.entries.size, 0);
        assert.ok(!server.commands.includes("GET"));
        assert.equal(clients[0].isOpen, false);
        assert.deepEqual(lines.slice(1), [
          "Redis unavailable, caching locally (SimpleError)",
        ]);
        server.behaviour.refuseWrites = undefined;
        await logged("Redis ready", 2);
        assert.equal(clients.length, 2);
        await cache.writeObject("after", value, { seconds: 60 });
        assert.equal(server.entries.get("after").value, JSON.stringify(value));
      });
    it("keeps the connection when Redis answers one key with an error", async () => {
      const server = await serve();
      const cache = await connect(server);
      server.behaviour.wrongTypeKey = "bad";
      // The key is not cached anywhere, so nothing local can disagree with
      // what Redis says of it later.
      for (let attempt = 0; attempt < 3; attempt++) {
        await cache.writeObject("bad", value, { seconds: 60 });
        await cache.touch("bad", { seconds: 60 });
        assert.equal(await cache.readObject("bad"), undefined);
      }
      server.entries.set("foreign", {
        value: "not what this cache writes",
        expiresAt: Date.now() + 60000,
      });
      assert.equal(await cache.readObject("foreign"), undefined);
      await cache.writeObject("good", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("good"), value);
      assert.equal(server.entries.get("good").value, JSON.stringify(value));
      assert.equal(clients.length, 1);
      assert.equal(clients[0].isReady, true);
      assert.deepEqual(lines, [
        "Redis ready",
        "Redis refused a command, not caching it (SimpleError)",
      ]);
      server.behaviour.wrongTypeKey = undefined;
      await cache.writeObject("bad", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("bad"), value);
    });
    // Only the server holds this, so reading it proves a Redis round trip.
    const held = (server, key) =>
      server.entries.set(key, {
        value: JSON.stringify({ held: key }),
        expiresAt: Date.now() + 60000,
      });
    const closed = async (server) => {
      for (let waited = 0; server.connections() > 0; waited++) {
        assert.ok(waited < 500, "the stalled connection stayed open");
        await wait(20);
      }
    };
    it("retires a connection that leaves a reply unanswered, then recovers on a new one", async () => {
      const server = await serve();
      const cache = await connect(server);
      held(server, "before");
      server.behaviour.silent = true;
      assert.equal(await cache.readObject("before"), undefined);
      assert.deepEqual(lines.slice(1), [
        "Redis unavailable, caching locally (ETIMEDOUT)",
      ]);
      // The connection is gone, so nothing sent on it can still be answered,
      // and nothing is sent or waited for until a new one is ready.
      assert.equal(clients[0].isOpen, false);
      await closed(server);
      const sent = server.commands.filter((name) => name !== "CLIENT").length;
      await cache.writeObject("local", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("local"), value);
      assert.equal(
        server.commands.filter((name) => name !== "CLIENT").length,
        sent,
      );
      server.behaviour.silent = false;
      await logged("Redis ready", 2);
      assert.ok(clients.length >= 2);
      held(server, "after");
      assert.deepEqual(await cache.readObject("after"), { held: "after" });
      assert.equal(await cache.readObject("local"), undefined);
    });
    it("retires a connection that completes TLS but never answers AUTH, then recovers", async () => {
      const server = await serve();
      server.behaviour.silent = true;
      const cache = await connect(server, { ready: false });
      await logged("Redis unavailable, caching locally (ETIMEDOUT)");
      // TLS completed and AUTH was sent: the stall is after the handshake.
      assert.ok(server.received().includes("AUTH"));
      assert.equal(clients[0].isOpen, false);
      await cache.writeObject("local", value, { seconds: 60 });
      assert.deepEqual(await cache.readObject("local"), value);
      server.behaviour.silent = false;
      await logged("Redis ready");
      held(server, "after");
      assert.deepEqual(await cache.readObject("after"), { held: "after" });
      assert.equal(lines.length, 2);
    });
    it("is served by a stand-in that survives bytes that are not commands", async () => {
      const server = await serve({ key: undefined, cert: undefined });
      const send = (bytes) =>
        new Promise((resolve) => {
          const socket = net.connect(server.port, "127.0.0.1", () =>
            socket.end(bytes, resolve),
          );
        });
      // TLS records that happen to contain line ends, as a handshake may.
      await send(Buffer.from([0x16, 0x03, 0x01, 0x0d, 0x0a, 0x2a, 0x30]));
      await send(Buffer.from([0x0d, 0x0a, 0x16, 0x03, 0x0d, 0x0a]));
      await send("*0\r\n");
      await send(
        `*2\r\n$4\r\nAUTH\r\n$${password.length}\r\n${password}\r\n*1\r\n$4\r\nPING\r\n`,
      );
      for (let waited = 0; server.commands.length < 1; waited++) {
        assert.ok(waited < 500, "the stand-in stopped serving");
        await wait(20);
      }
      assert.deepEqual(server.commands, ["PING"]);
    });
  });
});
