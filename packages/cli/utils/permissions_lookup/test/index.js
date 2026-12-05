import { expect } from "chai";
import { replace, restore } from "sinon";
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
  let asked;
  beforeEach(() => {
    network = process.env.NETWORK;
    process.env.NETWORK = "example.test";
    held = [{ id: "reader", subject: contextA }];
    asked = [];
    const cache = new Map();
    replace(redis, "readObject", async (key) => cache.get(key));
    replace(redis, "writeObject", async (key, value) => cache.set(key, value));
    replace(redis, "setExpiry", async () => {});
    replace(factDeps, "rpc", ({ operationNameComponents: [name] }) => ({
      get: (query) => ({
        in: () => ({
          with: async () => ({
            body: name === "roles" ? (asked.push(query), held) : [permission],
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
  it("names the route's context when asking for roles, and nothing without one", async () => {
    await lookup({ principal, context: contextA });
    await lookup({ principal });
    expect(asked).to.deep.equal([{ query: { subject: contextA } }, {}]);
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
