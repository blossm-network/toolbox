import assert from "node:assert/strict";
import { stub, replace, restore, useFakeTimers } from "sinon";
import deps from "../deps.js";

const value = { some: "value" };
let sequence = 0;
const load = async () =>
  (await import(`../index.js?test=${sequence++}`)).default;

describe("Redis cache", () => {
  let previous;
  let client;
  let createClient;
  beforeEach(() => {
    previous = [process.env.REDIS_HOST, process.env.REDIS_PORT];
    process.env.REDIS_HOST = "unused.invalid";
    process.env.REDIS_PORT = "6379";
    const actualClient = deps.redis.createClient();
    assert.equal(typeof actualClient.HSET, "function");
    client = {
      isReady: true,
      HSET: stub().resolves(),
      HGETALL: stub().resolves(value),
      EXPIRE: stub().resolves(),
      on: stub(),
      connect: stub().resolves(),
    };
    createClient = stub().returns(client);
    replace(deps, "redis", { createClient });
  });
  afterEach(() => {
    restore();
    for (const [index, key] of ["REDIS_HOST", "REDIS_PORT"].entries()) {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }
  });
  it("writes a hash and its expiry together, and touches with EXPIRE", async () => {
    const cache = await load();
    await cache.writeObject("key", value, { seconds: 2 });
    assert.deepEqual(client.HSET.firstCall.args, ["key", value]);
    assert.deepEqual(client.EXPIRE.firstCall.args, ["key", 2]);
    assert.ok(client.HSET.calledBefore(client.EXPIRE));
    assert.equal(await cache.readObject("key"), value);
    await cache.touch("key", { seconds: 3 });
    assert.deepEqual(client.EXPIRE.secondCall.args, ["key", 3]);
  });
  it("connects to the configured host and port", async () => {
    await load();
    assert.deepEqual(createClient.firstCall.args, [
      { socket: { host: "unused.invalid", port: "6379" } },
    ]);
    assert.equal(client.connect.callCount, 1);
  });
  it("creates no client unless both host and port are set", async () => {
    delete process.env.REDIS_PORT;
    await load();
    assert.equal(createClient.callCount, 0);
  });
  it("keeps values cached during an outage out of Redis", async () => {
    client.isReady = false;
    const cache = await load();
    await cache.writeObject("key", { local: "value" }, { seconds: 60 });
    client.isReady = true;
    assert.equal(await cache.readObject("key"), value);
    assert.equal(client.HSET.callCount, 0);
  });
  it("expires fallback values without Redis configuration", async () => {
    delete process.env.REDIS_HOST;
    const clock = useFakeTimers({ now: 1000 });
    try {
      const cache = await load();
      await cache.writeObject("key", value, { seconds: 2 });
      clock.tick(1999);
      assert.deepEqual(await cache.readObject("key"), value);
      clock.tick(1);
      assert.equal(await cache.readObject("key"), undefined);
    } finally {
      clock.restore();
    }
  });
  it("touches fallback values while Redis is not ready", async () => {
    client.isReady = false;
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
      assert.equal(client.EXPIRE.callCount, 0);
    } finally {
      clock.restore();
    }
  });
  it("starts a fresh TTL on every fallback write", async () => {
    client.isReady = false;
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
  it("does not create or revive a fallback entry by touching it", async () => {
    client.isReady = false;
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
