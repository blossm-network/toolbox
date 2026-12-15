import assert from "node:assert/strict";

import {
  changesFor,
  networkSlice,
  retained,
  serviceNetwork,
  serviceNetworking,
  subnetRange,
} from "../index.js";

const at = "vendors.cloud.gcp.projectSetup.development.serviceNetworking";

describe("the service network's switches", () => {
  it("are exactly redis and fixedEgress, each true or false, with fixed outbound left off", () => {
    assert.deepEqual(
      serviceNetworking({ redis: true, fixedEgress: false }, at),
      {
        redis: true,
        fixedEgress: false,
      },
    );
    for (const value of [
      null,
      [],
      {},
      { redis: true },
      { redis: 1, fixedEgress: 0 },
    ])
      assert.throws(() => serviceNetworking(value, at), /must hold exactly/);
    assert.throws(
      () => serviceNetworking({ redis: false, fixedEgress: true }, at),
      /fixedEgress must be false/,
    );
  });

  it("with none, there is no row, action, role, audit, wait or billed thing", () => {
    assert.deepEqual(networkSlice(undefined), {
      rows: {},
      actions: {},
      roles: [],
      audits: [],
      waits: [],
      billed: [],
    });
    assert.deepEqual(changesFor({}, undefined, undefined), changesFor({}));
  });

  it("never names a connector, a delete, an update or a force in a command", () => {
    const { actions } = networkSlice({ redis: true, fixedEgress: false });
    const facts = { project: "p", region: "r", subnetRange: "10.20.0.0/24" };
    for (const action of Object.values(actions)) {
      const words = [
        ...(action.argv?.(facts, "m", "10.0.0.0/24") ?? []),
        ...(action.reads?.(facts) ?? []).flat(),
        ...(action.fetch?.(facts) ?? []),
      ].join(" ");
      assert(
        !/vpc-access|connector|delete|update|--force|--quiet|versions access/.test(
          words,
        ),
        words,
      );
    }
  });

  it("names six consumers, and the two secrets each at version 1", () => {
    assert.equal(serviceNetwork.redis.consumers.length, 6);
    assert.equal(serviceNetwork.redis.version, "1");
  });

  it("a range for the subnet is one private range of /26 or larger, as it begins, and is not said back", () => {
    assert.equal(subnetRange(undefined), null);
    assert.equal(subnetRange(["10.20.0.0/24"]), "10.20.0.0/24");
    assert.equal(subnetRange(["192.168.4.64/26"]), "192.168.4.64/26");
    for (const given of [
      "10.20.0.9/24",
      "10.20.0.0/27",
      "198.51.100.0/24",
      "x",
    ])
      assert.throws(
        () => subnetRange([given]),
        (error) => !error.message.includes(given),
      );
    assert.throws(() => subnetRange(["10.20.0.0/24", "10.21.0.0/24"]), /once/);
  });

  it("what is retained may still bill only with the switch off and a row EXTERNAL", () => {
    const off = { redis: false, fixedEgress: false };
    const rows = [{ id: "cache:redis", status: "EXTERNAL" }];
    assert.equal(retained(rows, off), true);
    assert.equal(retained(rows, { redis: true, fixedEgress: false }), false);
    assert.equal(retained(rows, undefined), false);
    assert.equal(
      retained([{ id: "cache:redis", status: "READY" }], off),
      false,
    );
  });
});
