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
const use = "permissions";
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
  // The cache's summary lines, kept out of the test report. Everything else
  // written to standard output, the report included, goes through.
  let summaries;
  let failSummaries;
  // A client that is ready at once, as the cache waits only so long for that.
  const readyClient = () => ({
    isReady: true,
    SET: stub().resolves("OK"),
    GET: stub().resolves(JSON.stringify(value)),
    EXPIRE: stub().resolves(1),
    on: (event, handler) => event === "ready" && handler(),
    connect: stub().resolves(),
    destroy: stub(),
  });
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
    summaries = [];
    failSummaries = false;
    const { write } = process.stdout;
    replace(process.stdout, "write", function (chunk, ...rest) {
      if (!String(chunk).includes("redis_cache_summary"))
        return write.call(this, chunk, ...rest);
      summaries.push(chunk);
      if (failSummaries) throw new Error("standard output is closed");
      return true;
    });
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
      client = readyClient();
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
      await cache.writeObject("key", value, { seconds: 2, use });
      assert.deepEqual(client.SET.args, [
        [
          "key",
          JSON.stringify(value),
          { expiration: { type: "EX", value: 2 } },
        ],
      ]);
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.deepEqual(client.GET.args, [["key"]]);
      await cache.touch("key", { seconds: 3, use });
      assert.deepEqual(client.EXPIRE.args, [["key", 3]]);
      client.GET.resolves(null);
      assert.equal(await cache.readObject("absent", { use }), undefined);
    });
    it("refuses a write without a positive whole TTL", async () => {
      const cache = await load();
      for (const seconds of [undefined, 0, -1, 1.5, "2"])
        await assert.rejects(
          cache.writeObject("key", value, { seconds, use }),
          TypeError,
        );
      assert.equal(await cache.readObject("key", { use }), undefined);
    });
    it("refuses a touch without a positive whole TTL, and sends nothing", async () => {
      const cache = await load();
      for (const seconds of [undefined, 0, -1, 1.5, "2"])
        await assert.rejects(cache.touch("key", { seconds, use }), TypeError);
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
          local.writeObject("key", make(), { seconds: 60, use }),
          TypeError,
        );
        assert.equal(await local.readObject("key", { use }), undefined);
        configure();
        const remote = await load();
        await assert.rejects(
          remote.writeObject("key", make(), { seconds: 60, use }),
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
          await cache.writeObject("key", value, { seconds: 600, use });
          // Until the next connection, the local cache answers.
          assert.deepEqual(await cache.readObject("key", { use }), value);
          assert.equal(waitedFor(), expected);
        }
        assert.equal(client.GET.callCount, 0);
        // One command that works, and the next failure starts over.
        client.SET.resolves("OK");
        await cache.writeObject("key", value, { seconds: 600, use });
        client.SET.rejects(readOnly);
        await cache.writeObject("key", value, { seconds: 600, use });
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
      await cache.writeObject("key", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("key", { use }), value);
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
      const cache = await load();
      await cache.writeObject("key", value, { seconds: 1, use });
      assert.deepEqual(await cache.readObject("key", { use }), value);
      await wait(1100);
      assert.equal(await cache.readObject("key", { use }), undefined);
    });
    it("touches a live value", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        const cache = await load();
        await cache.writeObject("key", value, { seconds: 2, use });
        clock.tick(1999);
        await cache.touch("key", { seconds: 2, use });
        clock.tick(1999);
        assert.deepEqual(await cache.readObject("key", { use }), value);
        clock.tick(1);
        assert.equal(await cache.readObject("key", { use }), undefined);
      } finally {
        clock.restore();
      }
    });
    it("starts a fresh TTL on every write", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        const cache = await load();
        await cache.writeObject("key", value, { seconds: 1, use });
        clock.tick(999);
        await cache.writeObject(
          "key",
          { changed: "value" },
          { seconds: 1, use },
        );
        clock.tick(999);
        assert.deepEqual(await cache.readObject("key", { use }), {
          changed: "value",
        });
        clock.tick(1);
        assert.equal(await cache.readObject("key", { use }), undefined);
      } finally {
        clock.restore();
      }
    });
    it("does not create or revive an entry by touching it", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        const cache = await load();
        await cache.touch("absent", { seconds: 10, use });
        assert.equal(await cache.readObject("absent", { use }), undefined);
        await cache.writeObject("key", value, { seconds: 1, use });
        clock.tick(1000);
        await cache.touch("key", { seconds: 10, use });
        assert.equal(await cache.readObject("key", { use }), undefined);
      } finally {
        clock.restore();
      }
    });
    it("isolates cached copies from caller mutations in local fallback mode", async () => {
      const cache = await load();
      const input = { nested: { flag: true } };
      await cache.writeObject("isolated", input, { seconds: 60, use });
      input.nested.flag = false;
      const first = await cache.readObject("isolated", { use });
      assert.deepEqual(first, { nested: { flag: true } });
      first.nested.flag = false;
      const second = await cache.readObject("isolated", { use });
      assert.deepEqual(second, { nested: { flag: true } });
    });
    it("bounds the local fallback cache with LRU eviction and closes cleanly", async () => {
      const clock = useFakeTimers({ now: 1000 });
      try {
        const cache = await load();
        for (let i = 0; i < 5000; i++)
          await cache.writeObject(`k-${i}`, { i }, { seconds: 60, use });
        // Reading k-0 refreshes its recency so k-1 becomes least-recently-used.
        assert.deepEqual(await cache.readObject("k-0", { use }), { i: 0 });
        await cache.writeObject("k-5000", { i: 5000 }, { seconds: 60, use });
        assert.deepEqual(await cache.readObject("k-0", { use }), { i: 0 });
        assert.equal(await cache.readObject("k-1", { use }), undefined);
        assert.deepEqual(await cache.readObject("k-5000", { use }), {
          i: 5000,
        });
        assert.equal(clock.countTimers(), 0);
        cache.close();
      } finally {
        clock.restore();
      }
    });
  });

  describe("summary", () => {
    const token = "connection-token";
    const zero = {
      hits: 0,
      misses: 0,
      writes: 0,
      touches: 0,
      fallbacks: 0,
      refusals: 0,
    };
    // The whole line, so nothing else can be in it.
    const line = (mode, counted = {}) =>
      `${JSON.stringify({
        severity: "INFO",
        message: "redis_cache_summary",
        mode,
        cadenceSeconds: 300,
        uses: {
          "connection-token": { ...zero, ...counted[token] },
          permissions: { ...zero, ...counted.permissions },
        },
      })}\n`;
    const FIVE_MINUTES = 300000;
    let clock;
    let client;
    beforeEach(() => {
      clock = useFakeTimers({ now: 1000 });
      client = readyClient();
      createClient = stub().callsFake(() => client);
    });
    afterEach(() => clock.restore());

    it("counts each use of the process-local cache, on first use and then every five minutes of use", async () => {
      const listeners = () =>
        ["exit", "beforeExit", "SIGTERM", "SIGINT"].map((event) =>
          process.listenerCount(event),
        );
      const before = listeners();
      const cache = await load();
      assert.deepEqual(summaries, []);
      // The first operation is summarized at once.
      assert.equal(await cache.readObject("key", { use: token }), undefined);
      assert.deepEqual(summaries, [line("local", { [token]: { misses: 1 } })]);
      await cache.writeObject("key", value, { seconds: 3600, use: token });
      assert.deepEqual(await cache.readObject("key", { use: token }), value);
      await cache.touch("key", { seconds: 3600, use: token });
      assert.equal(await cache.readObject("other", { use }), undefined);
      await cache.writeObject("other", value, { seconds: 3600, use });
      assert.deepEqual(await cache.readObject("other", { use }), value);
      assert.deepEqual(await cache.readObject("other", { use }), value);
      clock.tick(FIVE_MINUTES - 1);
      await cache.touch("key", { seconds: 3600, use: token });
      assert.equal(summaries.length, 1);
      // Nothing is written by time passing: only the next operation does it.
      clock.tick(1);
      assert.equal(summaries.length, 1);
      assert.deepEqual(await cache.readObject("other", { use }), value);
      assert.deepEqual(summaries.slice(1), [
        line("local", {
          [token]: { hits: 1, writes: 1, touches: 2 },
          permissions: { hits: 3, misses: 1, writes: 1 },
        }),
      ]);
      // Counted from zero again, and after a long freeze only once.
      await cache.touch("absent", { seconds: 3600, use });
      clock.tick(100 * FIVE_MINUTES);
      assert.equal(summaries.length, 2);
      await cache.writeObject("key", value, { seconds: 3600, use: token });
      assert.deepEqual(summaries.slice(2), [
        line("local", {
          [token]: { writes: 1 },
          permissions: { touches: 1 },
        }),
      ]);
      // No timer, no shutdown hook and no client.
      assert.equal(clock.countTimers(), 0);
      assert.deepEqual(listeners(), before);
      assert.equal(createClient.callCount, 0);
    });
    it("counts each use of Redis", async () => {
      configure();
      const cache = await load();
      client.GET.resolves(null);
      assert.equal(await cache.readObject("key", { use }), undefined);
      assert.deepEqual(summaries, [
        line("redis", { permissions: { misses: 1 } }),
      ]);
      await cache.writeObject("key", value, { seconds: 60, use });
      client.GET.resolves(JSON.stringify(value));
      assert.deepEqual(await cache.readObject("key", { use: token }), value);
      await cache.touch("key", { seconds: 60, use: token });
      clock.tick(FIVE_MINUTES);
      assert.deepEqual(await cache.readObject("key", { use: token }), value);
      assert.deepEqual(summaries.slice(1), [
        line("redis", {
          [token]: { hits: 2, touches: 1 },
          permissions: { writes: 1 },
        }),
      ]);
      assert.equal(client.GET.callCount, 3);
      assert.equal(clock.countTimers(), 0);
    });
    it("counts a fallback for each operation answered locally through an initial outage", async () => {
      client.isReady = false;
      client.on = () => {};
      configure();
      const cache = await load();
      await cache.writeObject("key", value, { seconds: 60, use: token });
      assert.deepEqual(summaries, [
        line("redis", { [token]: { writes: 1, fallbacks: 1 } }),
      ]);
      assert.deepEqual(await cache.readObject("key", { use: token }), value);
      await cache.touch("key", { seconds: 60, use: token });
      assert.equal(await cache.readObject("absent", { use }), undefined);
      // The connection's deadline passes, and the next one is ready.
      client = readyClient();
      clock.tick(FIVE_MINUTES);
      assert.equal(createClient.callCount, 2);
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.deepEqual(summaries.slice(1), [
        line("redis", {
          [token]: { hits: 1, touches: 1, fallbacks: 2 },
          permissions: { hits: 1, misses: 1, fallbacks: 1 },
        }),
      ]);
    });
    it("counts a fallback when the connection fails under a command, and none once it recovers", async () => {
      configure();
      const cache = await load();
      await cache.touch("key", { seconds: 60, use });
      client.GET.rejects(Object.assign(new Error(), { code: "ECONNRESET" }));
      assert.equal(await cache.readObject("key", { use }), undefined);
      await cache.writeObject("key", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.equal(client.GET.callCount, 1);
      client = readyClient();
      clock.tick(500);
      assert.equal(createClient.callCount, 2);
      await cache.writeObject("key", value, { seconds: 60, use });
      clock.tick(FIVE_MINUTES);
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.deepEqual(summaries, [
        line("redis", { permissions: { touches: 1 } }),
        line("redis", {
          permissions: { hits: 2, misses: 1, writes: 2, fallbacks: 3 },
        }),
      ]);
    });
    it("counts a refusal for each rejected command and invalid value, and none once they stop", async () => {
      configure();
      const cache = await load();
      await cache.touch("key", { seconds: 60, use: token });
      const wrongType = () => new deps.redis.SimpleError("WRONGTYPE stand-in");
      client.SET.rejects(wrongType());
      client.GET.rejects(wrongType());
      client.EXPIRE.rejects(wrongType());
      await cache.writeObject("key", value, { seconds: 60, use });
      await cache.touch("key", { seconds: 60, use });
      assert.equal(await cache.readObject("key", { use }), undefined);
      client.GET.resolves("not what this cache writes");
      assert.equal(await cache.readObject("key", { use: token }), undefined);
      client.SET.resolves("OK");
      client.GET.resolves(JSON.stringify(value));
      client.EXPIRE.resolves(1);
      await cache.writeObject("key", value, { seconds: 60, use });
      await cache.touch("key", { seconds: 60, use });
      clock.tick(FIVE_MINUTES);
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.deepEqual(summaries.slice(1), [
        line("redis", {
          [token]: { misses: 1, refusals: 1 },
          permissions: {
            hits: 1,
            misses: 1,
            writes: 2,
            touches: 2,
            refusals: 3,
          },
        }),
      ]);
      // The connection was kept throughout.
      assert.equal(createClient.callCount, 1);
    });
    it("takes a stored value that is not a record as a refusal and a miss, never a hit, and writes none", async () => {
      configure();
      const cache = await load();
      await cache.touch("key", { seconds: 60, use: token });
      // Valid JSON each, and none of them what this cache writes.
      const strays = ["7", "[1]", '"text"', "null", "true"];
      for (const stray of strays) {
        client.GET.resolves(stray);
        assert.equal(await cache.readObject("key", { use }), undefined);
      }
      for (const stray of [7, [1], "text", null, true, undefined])
        await assert.rejects(
          cache.writeObject("key", stray, { seconds: 60, use }),
          (error) =>
            error instanceof TypeError &&
            error.message == "A cached object must be a record.",
        );
      assert.equal(client.SET.callCount, 0);
      client.GET.resolves(JSON.stringify(value));
      clock.tick(FIVE_MINUTES);
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.deepEqual(summaries.slice(1), [
        line("redis", {
          permissions: {
            hits: 1,
            misses: strays.length,
            refusals: strays.length,
          },
        }),
      ]);
    });
    it("carries nothing of a key, a value, an error or the configuration", async () => {
      configure({ host: "cache.internal.test" });
      const cache = await load();
      const hostile = [
        `_cToken.["source.example.test","target.example.test","key-root"]`,
        `","hits":99,"redis_cache_summary":"\n{"severity":"ERROR"}`,
      ];
      const secret = {
        token: "hostile-token",
        principal: "hostile-principal",
        context: "hostile-context",
      };
      for (const key of hostile) {
        await cache.writeObject(key, secret, { seconds: 60, use: token });
        client.GET.resolves(JSON.stringify(secret));
        assert.deepEqual(await cache.readObject(key, { use: token }), secret);
        client.GET.rejects(
          new deps.redis.SimpleError(`WRONGTYPE ${key} at 10.1.2.3:6378`),
        );
        assert.equal(await cache.readObject(key, { use: token }), undefined);
        clock.tick(FIVE_MINUTES);
      }
      client.GET.rejects(
        new Error(`connect ECONNREFUSED 10.1.2.3:6378 ${hostile[1]}`),
      );
      await cache.readObject(hostile[0], { use });
      const each = { hits: 1, misses: 1, writes: 1, refusals: 1 };
      assert.deepEqual(summaries, [
        line("redis", { [token]: { writes: 1 } }),
        line("redis", { [token]: each }),
        line("redis", {
          [token]: { ...each, writes: 0 },
          permissions: { misses: 1, fallbacks: 1 },
        }),
      ]);
      for (const summary of summaries)
        for (const text of [
          ...Object.values(secret),
          "_cToken",
          "example.test",
          "key-root",
          "cache.internal.test",
          "10.1.2.3",
          "6378",
          "CERTIFICATE",
          password,
          "ERROR",
          "WRONGTYPE",
          "ECONNREFUSED",
        ])
          assert.ok(!summary.includes(text), summary);
    });
    it("refuses an operation without one of the two uses, counts nothing and names no value", async () => {
      configure();
      const cache = await load();
      const unknown = [
        undefined,
        "",
        "Permissions",
        "permissions ",
        "__proto__",
        "constructor",
        "_permissions.hostile-key",
        ["permissions"],
      ];
      const refusal = (error) => {
        assert.ok(error instanceof TypeError);
        assert.equal(
          error.message,
          "A cache operation needs a use: connection-token or permissions.",
        );
        return true;
      };
      for (const unknownUse of unknown) {
        await assert.rejects(
          cache.readObject("key", { use: unknownUse }),
          refusal,
        );
        await assert.rejects(
          cache.writeObject("key", value, { seconds: 60, use: unknownUse }),
          refusal,
        );
        await assert.rejects(
          cache.touch("key", { seconds: 60, use: unknownUse }),
          refusal,
        );
      }
      await assert.rejects(cache.readObject("key"), refusal);
      await assert.rejects(cache.writeObject("key", value), refusal);
      await assert.rejects(cache.touch("key"), refusal);
      // Nor does an operation refused for its TTL or its value count.
      await assert.rejects(cache.touch("key", { seconds: 0, use }), TypeError);
      await assert.rejects(
        cache.writeObject("key", undefined, { seconds: 60, use }),
        TypeError,
      );
      assert.deepEqual(summaries, []);
      for (const command of ["SET", "GET", "EXPIRE"])
        assert.equal(client[command].callCount, 0);
      await cache.touch("key", { seconds: 60, use });
      assert.deepEqual(summaries, [
        line("redis", { permissions: { touches: 1 } }),
      ]);
    });
    it("answers the same when the summary cannot be written", async () => {
      failSummaries = true;
      const cache = await load();
      await cache.writeObject("key", value, { seconds: 3600, use });
      clock.tick(FIVE_MINUTES);
      assert.deepEqual(await cache.readObject("key", { use }), value);
      clock.tick(FIVE_MINUTES);
      await cache.touch("key", { seconds: 3600, use });
      assert.equal(summaries.length, 3);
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
      for (const line of [...lines, ...summaries])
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
      await cache.writeObject("key", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.equal(server.entries.get("key").value, JSON.stringify(value));
      assert.deepEqual(server.commands.slice(-2), ["SET", "GET"]);
      assert.deepEqual(lines, ["Redis ready"]);
    });
    it("really expires a value, and touching extends only a live one", async () => {
      const server = await serve();
      const cache = await connect(server);
      await cache.writeObject("brief", value, { seconds: 1, use });
      await cache.writeObject("touched", value, { seconds: 1, use });
      await cache.touch("touched", { seconds: 60, use });
      await cache.touch("absent", { seconds: 60, use });
      await wait(1100);
      assert.equal(await cache.readObject("brief", { use }), undefined);
      assert.deepEqual(await cache.readObject("touched", { use }), value);
      assert.equal(await cache.readObject("absent", { use }), undefined);
      await cache.touch("brief", { seconds: 60, use });
      assert.equal(await cache.readObject("brief", { use }), undefined);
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
        await cache.writeObject("key", value, { seconds: 60, use });
        assert.deepEqual(await cache.readObject("key", { use }), value);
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
      await cache.writeObject("during", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("during", { use }), value);
      const server = await serve({ port });
      await logged("Redis ready");
      // What the outage cached stays local; Redis answers from here on.
      assert.equal(await cache.readObject("during", { use }), undefined);
      await cache.writeObject("after", value, { seconds: 60, use });
      assert.equal(server.entries.get("after").value, JSON.stringify(value));
      assert.equal(lines.length, 2);
    });
    it("answers locally when the connection drops under a command, then recovers", async () => {
      const server = await serve();
      const cache = await connect(server);
      server.behaviour.dropOn = "GET";
      assert.equal(await cache.readObject("key", { use }), undefined);
      await logged("Redis unavailable, caching locally");
      await cache.writeObject("key", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.equal(server.entries.size, 0);
      server.behaviour.dropOn = undefined;
      await logged("Redis ready", 2);
      await cache.writeObject("after", value, { seconds: 60, use });
      assert.equal(server.entries.get("after").value, JSON.stringify(value));
      assert.deepEqual(await cache.readObject("after", { use }), value);
    });
    it("reads back a value written while the connection failed", async () => {
      const server = await serve();
      const cache = await connect(server);
      server.behaviour.dropOn = "SET";
      await cache.writeObject("key", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("key", { use }), value);
      assert.equal(server.entries.size, 0);
      assert.ok(!server.commands.includes("GET"));
      assert.equal(clients[0].isOpen, false);
    });
    for (const reply of ["READONLY", "OOM"])
      it(`retires a connection whose server refuses writes with ${reply}, then reconnects`, async () => {
        const server = await serve();
        const cache = await connect(server);
        server.behaviour.refuseWrites = reply;
        await cache.writeObject("key", value, { seconds: 60, use });
        assert.deepEqual(await cache.readObject("key", { use }), value);
        assert.equal(server.entries.size, 0);
        assert.ok(!server.commands.includes("GET"));
        assert.equal(clients[0].isOpen, false);
        assert.deepEqual(lines.slice(1), [
          "Redis unavailable, caching locally (SimpleError)",
        ]);
        server.behaviour.refuseWrites = undefined;
        await logged("Redis ready", 2);
        assert.equal(clients.length, 2);
        await cache.writeObject("after", value, { seconds: 60, use });
        assert.equal(server.entries.get("after").value, JSON.stringify(value));
      });
    it("keeps the connection when Redis answers one key with an error", async () => {
      const server = await serve();
      const cache = await connect(server);
      server.behaviour.wrongTypeKey = "bad";
      // The key is not cached anywhere, so nothing local can disagree with
      // what Redis says of it later.
      for (let attempt = 0; attempt < 3; attempt++) {
        await cache.writeObject("bad", value, { seconds: 60, use });
        await cache.touch("bad", { seconds: 60, use });
        assert.equal(await cache.readObject("bad", { use }), undefined);
      }
      server.entries.set("foreign", {
        value: "not what this cache writes",
        expiresAt: Date.now() + 60000,
      });
      assert.equal(await cache.readObject("foreign", { use }), undefined);
      await cache.writeObject("good", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("good", { use }), value);
      assert.equal(server.entries.get("good").value, JSON.stringify(value));
      assert.equal(clients.length, 1);
      assert.equal(clients[0].isReady, true);
      assert.deepEqual(lines, [
        "Redis ready",
        "Redis refused a command, not caching it (SimpleError)",
      ]);
      server.behaviour.wrongTypeKey = undefined;
      await cache.writeObject("bad", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("bad", { use }), value);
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
      assert.equal(await cache.readObject("before", { use }), undefined);
      assert.deepEqual(lines.slice(1), [
        "Redis unavailable, caching locally (ETIMEDOUT)",
      ]);
      // The connection is gone, so nothing sent on it can still be answered,
      // and nothing is sent or waited for until a new one is ready.
      assert.equal(clients[0].isOpen, false);
      await closed(server);
      const sent = server.commands.filter((name) => name !== "CLIENT").length;
      await cache.writeObject("local", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("local", { use }), value);
      assert.equal(
        server.commands.filter((name) => name !== "CLIENT").length,
        sent,
      );
      server.behaviour.silent = false;
      await logged("Redis ready", 2);
      assert.ok(clients.length >= 2);
      held(server, "after");
      assert.deepEqual(await cache.readObject("after", { use }), {
        held: "after",
      });
      assert.equal(await cache.readObject("local", { use }), undefined);
    });
    it("retires a connection that completes TLS but never answers AUTH, then recovers", async () => {
      const server = await serve();
      server.behaviour.silent = true;
      const cache = await connect(server, { ready: false });
      await logged("Redis unavailable, caching locally (ETIMEDOUT)");
      // TLS completed and AUTH was sent: the stall is after the handshake.
      assert.ok(server.received().includes("AUTH"));
      assert.equal(clients[0].isOpen, false);
      await cache.writeObject("local", value, { seconds: 60, use });
      assert.deepEqual(await cache.readObject("local", { use }), value);
      server.behaviour.silent = false;
      await logged("Redis ready");
      held(server, "after");
      assert.deepEqual(await cache.readObject("after", { use }), {
        held: "after",
      });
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
