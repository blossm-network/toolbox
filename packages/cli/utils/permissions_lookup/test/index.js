import { expect } from "chai";
import { replace, restore, useFakeTimers } from "sinon";
import { writeFileSync } from "fs";
import redis from "@blossm/redis";
import permissionsLookup from "../index.js";
import factDeps from "../../../../rpc/fact/deps.js";

const principal = { root: "user", service: "core", network: "example.test" };
const contextA = { root: "A", service: "core", network: "example.test" };
const contextB = { ...contextA, root: "B" };
const permission = { service: "core", domain: "document", privilege: "read" };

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
    replace(redis, "setExpiry", async () => {});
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
  let failure;
  let lookup;
  beforeEach(() => {
    network = process.env.NETWORK;
    process.env.NETWORK = "example.test";
    held = [{ id: "reader", subject: contextA }];
    reads = 0;
    failure = undefined;
    replace(factDeps, "rpc", ({ operationNameComponents: [name] }) => ({
      get: () => ({
        in: () => ({
          with: async () => {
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
