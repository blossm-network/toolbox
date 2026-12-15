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
    const facts = { project: "p", region: "r", subnetRange: "10.20.0.0/24" };
    for (const action of [
      { redis: true, fixedEgress: false },
      { redis: false, fixedEgress: true },
      { redis: true, fixedEgress: true },
    ].flatMap((switches) => Object.values(networkSlice(switches).actions))) {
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

  // Written out here apart from the contract: each combination's rows and
  // actions, in the order setup sees to them.
  const shared = ["network:services-vpc", "network:services-subnet"];
  const redisRows = [
    "network:psa-range",
    "network:psa-connection",
    "network:redis-allow",
    "network:private-deny",
    "cache:redis-secret:blossm-redis-connection",
    "cache:redis-secret:blossm-redis-auth",
    "cache:redis-secret-admin:blossm-redis-connection",
    "cache:redis-secret-admin:blossm-redis-auth",
    "cache:redis",
    "cache:redis-material",
  ];
  const redisAudit = [
    "cache:redis",
    "cache:redis-secret:blossm-redis-connection",
    "cache:redis-secret:blossm-redis-auth",
  ];
  const egressRows = [
    "network:internet-route",
    "network:egress-router",
    "network:egress-address",
    "network:egress-nat",
    "network:egress-observation",
  ];
  const egressAudit = ["network:egress-address", "network:egress-nat"];

  it("has each switch's rows, on or as what an off one left, after what they share", () => {
    const rows = (redis, fixedEgress) =>
      Object.keys(networkSlice({ redis, fixedEgress }).rows);
    assert.deepEqual(rows(false, false), [
      "operatorNetworkRoles",
      ...redisAudit,
      ...egressAudit,
    ]);
    assert.deepEqual(rows(true, false), [
      "network:apis",
      "operatorNetworkRoles",
      ...shared,
      ...redisRows,
      ...egressAudit,
    ]);
    assert.deepEqual(rows(false, true), [
      "network:apis",
      "operatorNetworkRoles",
      ...shared,
      ...redisAudit,
      ...egressRows,
    ]);
    assert.deepEqual(rows(true, true), [
      "network:apis",
      "operatorNetworkRoles",
      ...shared,
      ...redisRows,
      ...egressRows,
    ]);
    const audits = (redis, fixedEgress) =>
      networkSlice({ redis, fixedEgress }).audits;
    assert.deepEqual(audits(false, false), [...redisAudit, ...egressAudit]);
    assert.deepEqual(audits(true, false), egressAudit);
    assert.deepEqual(audits(false, true), redisAudit);
    assert.deepEqual(audits(true, true), []);
  });

  it("makes fixed outbound as these commands, in this order, the address last but the NAT, and billed only once accepted", () => {
    const facts = { project: "p", region: "r" };
    const { actions, billed } = networkSlice({
      redis: false,
      fixedEgress: true,
    });
    const argv = (id) => actions[id].argv(facts).join(" ");
    assert.deepEqual(Object.keys(actions), [
      "network:apis",
      "operatorNetworkRoles:roles/compute.networkViewer",
      "operatorNetworkRoles:roles/redis.viewer",
      "operatorNetworkRoles:roles/secretmanager.viewer",
      "network:services-vpc",
      "network:services-subnet",
      "network:egress-router",
      "network:egress-address",
      "network:egress-nat",
    ]);
    assert.equal(
      argv("network:apis"),
      "services enable compute.googleapis.com redis.googleapis.com",
    );
    assert.equal(
      argv("network:egress-router"),
      "compute routers create blossm-egress --region=r --network=blossm-services",
    );
    assert.equal(
      argv("network:egress-address"),
      "compute addresses create blossm-egress --region=r --network-tier=PREMIUM",
    );
    assert.equal(
      argv("network:egress-nat"),
      "compute routers nats create blossm-egress --router=blossm-egress --region=r --nat-external-ip-pool=blossm-egress --nat-custom-subnet-ip-ranges=blossm-services:ALL --endpoint-types=ENDPOINT_TYPE_VM --min-ports-per-vm=64",
    );
    for (const id of ["router", "address", "nat"])
      assert.equal(
        actions[`network:egress-${id}`].asks,
        "roles/compute.networkAdmin",
      );
    assert.deepEqual(
      billed.map(({ id, acceptance }) => [id, acceptance(facts)]),
      [["network:egress-address", "CREATE blossm-egress IN p"]],
    );
    // Both on: the cache's first, then the address's.
    assert.deepEqual(
      networkSlice({ redis: true, fixedEgress: true }).billed.map(
        ({ id }) => id,
      ),
      ["cache:redis", "network:egress-address"],
    );
    assert.equal(
      networkSlice({ redis: true, fixedEgress: true })
        .actions["network:apis"].argv(facts)
        .join(" "),
      "services enable compute.googleapis.com redis.googleapis.com servicenetworking.googleapis.com",
    );
  });

  it("what is retained is said of fixed outbound's address and NAT too, only with its switch off", () => {
    const rows = [{ id: "network:egress-address", status: "EXTERNAL" }];
    assert.equal(retained(rows, { redis: true, fixedEgress: false }), true);
    assert.equal(retained(rows, { redis: false, fixedEgress: true }), false);
  });
});
