import "./local_cache.js";
import { expect } from "chai";
import { fake, replace, restore, spy, useFakeTimers } from "sinon";
import { writeFileSync } from "fs";
import redis from "@blossm/redis";
import permissionsLookup from "../index.js";
import factDeps from "../../../../rpc/fact/deps.js";

const principal = { root: "user", service: "core", network: "example.test" };
const contextA = { root: "A", service: "core", network: "example.test" };
const contextB = { ...contextA, root: "B" };
const permission = { service: "core", domain: "document", privilege: "read" };

// The cache's summary lines are kept out of the test report.
const { write } = process.stdout;
beforeEach(() => {
  process.stdout.write = function (chunk, ...rest) {
    return (
      String(chunk).includes("redis_cache_summary") ||
      write.call(this, chunk, ...rest)
    );
  };
});
afterEach(() => {
  process.stdout.write = write;
});

describe("Contextual permission cache", () => {
  let network;
  let lookup;
  let held;
  beforeEach(() => {
    network = process.env.NETWORK;
    process.env.NETWORK = "example.test";
    held = [{ id: "reader", subject: contextA }];
    const cache = new Map();
    replace(redis, "readObject", async (key) => cache.get(key));
    replace(redis, "writeObject", async (key, value) => cache.set(key, value));
    replace(factDeps, "rpc", ({ operationNameComponents: [name] }) => ({
      get: () => ({
        in: () => ({
          with: async () => ({
            body: name === "roles" ? held : [permission],
          }),
        }),
      }),
    }));
    lookup = permissionsLookup({ downloadFileFn: async () => {} });
  });
  afterEach(() => {
    restore();
    if (network === undefined) delete process.env.NETWORK;
    else process.env.NETWORK = network;
  });
  it("does not grant A's permissions in B", async () => {
    expect(await lookup({ principal, context: contextA })).to.deep.equal([
      permission,
    ]);
    expect(await lookup({ principal, context: contextB })).to.deep.equal([]);
  });
  it("does not reuse B's missing permissions in A", async () => {
    expect(await lookup({ principal, context: contextB })).to.deep.equal([]);
    expect(await lookup({ principal, context: contextA })).to.deep.equal([
      permission,
    ]);
  });
  it("distinguishes unscoped and scoped permissions", async () => {
    expect(await lookup({ principal })).to.deep.equal([permission]);
    expect(await lookup({ principal, context: contextB })).to.deep.equal([]);
  });
  it("adds up what each file lets a role do", async () => {
    held = [{ id: "admin", subject: contextA }];
    const combined = permissionsLookup({
      downloadFileFn: async ({ fileName, extension }) => {
        writeFileSync(
          fileName + extension,
          "admin:\n  title: Admin\n  permissions:\n    - core:group:update\n",
        );
        writeFileSync(
          `${fileName}_1${extension}`,
          "admin:\n  permissions:\n    - system:node:delete\n",
        );
      },
    });
    expect(
      await combined({ principal, context: contextA }),
    ).to.have.deep.members([
      { service: "core", domain: "group", privilege: "update" },
      { service: "system", domain: "node", privilege: "delete" },
    ]);
  });
  it("loads role documents in memory and caches parsed defaults for five minutes", async () => {
    held = [{ id: "admin", subject: contextA }];
    const downloadContentsFn = fake.resolves([
      Buffer.from(
        "admin:\n  title: Admin\n  permissions:\n    - core:group:update\n",
      ),
      Buffer.from("admin:\n  permissions:\n    - system:node:delete\n"),
    ]);
    const inMemory = permissionsLookup({ downloadContentsFn });
    expect(
      await inMemory({ principal, context: contextA }),
    ).to.have.deep.members([
      { service: "core", domain: "group", privilege: "update" },
      { service: "system", domain: "node", privilege: "delete" },
    ]);
    // Second principal misses Redis permissions cache, but reuses cached roles YAML.
    expect(
      await inMemory({
        principal: { ...principal, root: "user-2" },
        context: contextA,
      }),
    ).to.have.deep.members([
      { service: "core", domain: "group", privilege: "update" },
      { service: "system", domain: "node", privilege: "delete" },
    ]);
    expect(downloadContentsFn.callCount).to.equal(1);
  });
  it("distinguishes the network whose roles are being resolved", async () => {
    expect(await lookup({ principal })).to.deep.equal([permission]);
    process.env.NETWORK = "another.test";
    expect(await lookup({ principal })).to.deep.equal([]);
  });
  it("counts a role on the route's own context from another network", async () => {
    process.env.NETWORK = "another.test";
    expect(await lookup({ principal, context: contextA })).to.deep.equal([
      permission,
    ]);
    expect(await lookup({ principal, context: contextB })).to.deep.equal([]);
  });
});

describe("Permission cache lifetime", () => {
  let network;
  let held;
  let reads;
  let facts;
  let failure;
  let lookup;
  beforeEach(() => {
    network = process.env.NETWORK;
    process.env.NETWORK = "example.test";
    held = [{ id: "reader", subject: contextA }];
    reads = 0;
    facts = 0;
    failure = undefined;
    replace(factDeps, "rpc", ({ operationNameComponents: [name] }) => ({
      get: () => ({
        in: () => ({
          with: async () => {
            facts++;
            if (name === "roles") reads++;
            if (failure) throw failure;
            return { body: name === "roles" ? held : [permission] };
          },
        }),
      }),
    }));
    lookup = permissionsLookup({ downloadFileFn: async () => {} });
  });
  afterEach(() => {
    restore();
    if (network === undefined) delete process.env.NETWORK;
    else process.env.NETWORK = network;
  });
  it("reuses a lookup for five minutes and no longer", async () => {
    const clock = useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    try {
      const subject = { ...principal, root: "lifetime" };
      const args = { principal: subject, context: contextA };
      expect(await lookup(args)).to.deep.equal([permission]);
      held = [];
      clock.tick(300 * 1000 - 1);
      expect(await lookup(args)).to.deep.equal([permission]);
      expect(reads).to.equal(1);
      // Reading within the five minutes does not extend them.
      clock.tick(1);
      expect(await lookup(args)).to.deep.equal([]);
      expect(reads).to.equal(2);
    } finally {
      clock.restore();
    }
  });
  it("skips the roles files and every fact on a hit, and is counted as permissions", async () => {
    const downloadFileFn = fake.resolves();
    const counted = permissionsLookup({ downloadFileFn });
    const subject = { ...principal, root: "counted" };
    const args = { principal: subject, context: contextA };
    // The actual cache, which refuses any use it does not know.
    const readObject = spy(redis, "readObject");
    const writeObject = spy(redis, "writeObject");
    expect(await counted(args)).to.deep.equal([permission]);
    // The principal's roles, and the permissions of the one role it holds.
    expect([downloadFileFn.callCount, reads, facts]).to.deep.equal([1, 1, 2]);
    expect(await counted(args)).to.deep.equal([permission]);
    expect(await counted(args)).to.deep.equal([permission]);
    expect([downloadFileFn.callCount, reads, facts]).to.deep.equal([1, 1, 2]);
    const [[key]] = readObject.args;
    expect(key).to.match(/^_permissions\./);
    expect(readObject.args).to.deep.equal(
      Array(3).fill([key, { use: "permissions" }]),
    );
    expect(
      writeObject.args.map(([to, , options]) => [to, options]),
    ).to.deep.equal([[key, { seconds: 300, use: "permissions" }]]);
  });
  it("lets a failed lookup reach the caller and caches nothing", async () => {
    const subject = { ...principal, root: "failing" };
    const args = { principal: subject, context: contextA };
    failure = new Error("roles unavailable");
    let thrown;
    try {
      await lookup(args);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).to.equal(failure);
    failure = undefined;
    expect(await lookup(args)).to.deep.equal([permission]);
    expect(reads).to.equal(2);
  });
});
