import assert from "node:assert/strict";

import { redisNetworking } from "../index.js";

// What each row of the service network holds an answer to, one setting at
// a time: every setting is put wrong, and then left out, in an answer that
// is otherwise right. A row that stops looking at a setting fails here.
// Every value is made up.
const project = "example-network-development";
const region = "us-east1";
const facts = { project, region, projectNumber: "123456789012" };
const link = (path) =>
  `https://www.googleapis.com/compute/v1/projects/${project}/${path}`;
const network = link("global/networks/blossm-services");
const { rows, actions, authority } = redisNetworking({
  redis: true,
  fixedEgress: false,
});

// `decide` for an answer, as a status: READY where it answers nothing.
const status = (answered) => answered?.[0] ?? "READY";
// `wrong` is each setting with a value it must not have. Left out, a
// setting proves nothing, but for those in `optional`, which an answer may
// leave unsaid.
const mutated = (decide, good, wrong, optional = []) => {
  assert.equal(status(decide(good)), "READY", JSON.stringify(decide(good)));
  for (const [setting, value] of Object.entries(wrong)) {
    assert.equal(
      status(decide({ ...good, [setting]: value })),
      "DRIFT",
      `${setting} put wrong`,
    );
    const { [setting]: _, ...without } = good;
    assert.equal(
      status(decide(without)),
      optional.includes(setting) ? "READY" : "UNKNOWN",
      `${setting} left out`,
    );
  }
  for (const nonsense of [null, [], "text", 7])
    assert.equal(status(decide(nonsense)), "UNKNOWN", `${nonsense}`);
};

describe("What each row of the service network holds an answer to", () => {
  it("the network", () => {
    mutated(
      (found) => rows["network:services-vpc"].decide(found, facts),
      {
        name: "blossm-services",
        selfLink: network,
        autoCreateSubnetworks: false,
      },
      {
        name: "another",
        selfLink: link("global/networks/another"),
        autoCreateSubnetworks: true,
      },
    );
  });

  const subnet = {
    name: "blossm-services",
    network,
    region: link(`regions/${region}`),
    purpose: "PRIVATE",
    stackType: "IPV4_ONLY",
    privateIpGoogleAccess: true,
    ipCidrRange: "10.20.0.0/24",
  };
  const address = {
    name: "blossm-private-services",
    address: "10.240.7.0",
    prefixLength: 24,
    addressType: "INTERNAL",
    purpose: "VPC_PEERING",
    network,
  };

  it("the subnet, in the list of every subnet", () => {
    const decide = (found) =>
      rows["network:services-subnet"].decide([found], facts, {
        beside: [address],
      });
    assert.equal(status(decide(subnet)), "READY");
    for (const [setting, value] of Object.entries({
      network: link("global/networks/another"),
      purpose: "REGIONAL_MANAGED_PROXY",
      stackType: "IPV4_IPV6",
      privateIpGoogleAccess: false,
      ipCidrRange: "10.20.0.0/28",
    }))
      assert.equal(
        status(decide({ ...subnet, [setting]: value })),
        "DRIFT",
        setting,
      );
    for (const setting of ["network", "purpose", "privateIpGoogleAccess"]) {
      const { [setting]: _, ...without } = subnet;
      assert.equal(status(decide(without)), "UNKNOWN", setting);
    }
    // Another's name, or another region, and it is not the subnet at all.
    for (const other of [
      { ...subnet, name: "another" },
      { ...subnet, region: link("regions/another-region") },
    ])
      assert.equal(status(decide(other)), "MISSING");
  });

  it("the range set apart, in the list of every address", () => {
    const decide = (found) =>
      rows["network:psa-range"].decide([subnet], facts, { beside: [found] });
    assert.equal(status(decide(address)), "READY");
    for (const [setting, value] of Object.entries({
      network: link("global/networks/another"),
      addressType: "EXTERNAL",
      purpose: "GCE_ENDPOINT",
      prefixLength: 20,
      address: "198.51.100.0",
    }))
      assert.equal(
        status(decide({ ...address, [setting]: value })),
        "DRIFT",
        setting,
      );
    for (const setting of ["network", "addressType", "prefixLength"]) {
      const { [setting]: _, ...without } = address;
      assert.equal(status(decide(without)), "UNKNOWN", setting);
    }
    assert.equal(status(decide({ ...address, name: "another" })), "MISSING");
  });

  it("the connection, and the peering it made", () => {
    const connection = {
      network: `projects/${facts.projectNumber}/global/networks/blossm-services`,
      peering: "servicenetworking-googleapis-com",
      reservedPeeringRanges: ["blossm-private-services"],
      service: "services/servicenetworking.googleapis.com",
    };
    const vpc = (state) => ({
      name: "blossm-services",
      peerings: [{ name: connection.peering, state }],
    });
    const decide = (found, state = "ACTIVE") =>
      rows["network:psa-connection"].decide(vpc(state), facts, {
        beside: [found],
      });
    assert.equal(status(decide(connection)), "READY");
    for (const [setting, value] of Object.entries({
      network: "projects/1/global/networks/blossm-services",
      reservedPeeringRanges: ["blossm-private-services", "another"],
      service: "services/another.googleapis.com",
    })) {
      assert.equal(
        status(decide({ ...connection, [setting]: value })),
        "DRIFT",
        setting,
      );
      const { [setting]: _, ...without } = connection;
      assert.equal(status(decide(without)), "UNKNOWN", setting);
    }
    assert.equal(status(decide(connection, "INACTIVE")), "MISSING");
    // No action: only time makes a peering ACTIVE.
    assert.equal(decide(connection, "INACTIVE")[2], undefined);
  });

  const rule = (name, priority, ranges, action, rules) => ({
    name,
    network,
    direction: "EGRESS",
    priority,
    targetTags: ["blossm-redis"],
    destinationRanges: ranges,
    [action]: rules,
    disabled: false,
  });
  const ruleWrong = {
    name: "another",
    network: link("global/networks/another"),
    direction: "INGRESS",
    priority: 1,
    targetTags: ["blossm-redis", "another"],
    destinationRanges: ["0.0.0.0/0"],
    disabled: true,
  };

  it("the rule that lets Redis be reached", () => {
    const good = rule(
      "blossm-redis-egress",
      900,
      ["10.240.7.0/24"],
      "allowed",
      [{ IPProtocol: "tcp", ports: ["6378"] }],
    );
    const decide = (found) =>
      rows["network:redis-allow"].decide(address, facts, { beside: found });
    mutated(
      decide,
      good,
      ruleWrong,
      // No rules is the wrong rules, and one not said to be disabled is not.
      ["disabled"],
    );
    for (const allowed of [
      undefined,
      [],
      [{ IPProtocol: "tcp", ports: ["6379"] }],
      [{ IPProtocol: "all" }],
      [{ IPProtocol: "tcp" }],
      [
        { IPProtocol: "tcp", ports: ["6378"] },
        { IPProtocol: "udp", ports: ["6378"] },
      ],
    ])
      assert.equal(status(decide({ ...good, allowed })), "DRIFT");
    assert.equal(
      status(decide({ ...good, denied: [{ IPProtocol: "all" }] })),
      "DRIFT",
    );
  });

  it("the rule that keeps every other private address out of reach", () => {
    const good = rule(
      "blossm-private-egress-deny",
      1000,
      [
        ...["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
        ...["100.64.0.0/10", "240.0.0.0/4"],
      ],
      "denied",
      [{ IPProtocol: "all" }],
    );
    const decide = (found) => rows["network:private-deny"].decide(found, facts);
    assert.equal(status(decide(good)), "READY");
    for (const [setting, value] of Object.entries({
      ...ruleWrong,
      denied: [{ IPProtocol: "tcp" }],
    }))
      assert.equal(
        status(decide({ ...good, [setting]: value })),
        "DRIFT",
        setting,
      );
    // One range fewer leaves a private address in reach.
    assert.equal(
      status(
        decide({ ...good, destinationRanges: good.destinationRanges.slice(1) }),
      ),
      "DRIFT",
    );
  });

  it("the instance", () => {
    const good = {
      name: `projects/${project}/locations/${region}/instances/blossm-cache`,
      state: "READY",
      tier: "BASIC",
      memorySizeGb: 1,
      redisVersion: "REDIS_7_2",
      authorizedNetwork: `projects/${project}/global/networks/blossm-services`,
      connectMode: "PRIVATE_SERVICE_ACCESS",
      authEnabled: true,
      transitEncryptionMode: "SERVER_AUTHENTICATION",
      persistenceConfig: { persistenceMode: "DISABLED" },
      port: 6378,
      host: "10.240.7.3",
      serverCaCerts: [{ cert: "made up" }],
    };
    const decide = (found) =>
      rows["cache:redis"].decide(address, facts, { beside: found });
    mutated(decide, good, {
      name: `projects/${project}/locations/${region}/instances/another`,
      tier: "STANDARD_HA",
      memorySizeGb: 2,
      redisVersion: "REDIS_6_X",
      authorizedNetwork: `projects/${project}/global/networks/another`,
      connectMode: "DIRECT_PEERING",
      authEnabled: false,
      transitEncryptionMode: "DISABLED",
      persistenceConfig: { persistenceMode: "RDB" },
      port: 6379,
      host: "10.99.0.3",
      state: "DELETING",
    });
    for (const serverCaCerts of [undefined, [], [{}], [{ cert: "" }], "text"])
      assert.equal(status(decide({ ...good, serverCaCerts })), "UNKNOWN");
    for (const state of ["CREATING", "UPDATING", "REPAIRING"]) {
      const [said, , waits] = decide({ ...good, state });
      assert.deepEqual([said, waits], ["MISSING", ["cache:redis:ready"]]);
    }
  });

  it("what each action asks of whoever runs it: nothing to wait, and both roles to move the AUTH string", () => {
    assert.deepEqual(actions["cache:redis:ready"].asks, []);
    assert.deepEqual(actions["cache:redis-material:auth"].asks, [
      "roles/redis.admin",
      "roles/secretmanager.admin",
    ]);
    assert.equal(
      actions["cache:redis-material:connection"].asks,
      "roles/secretmanager.admin",
    );
    const policy = (roles) => ({
      bindings: roles.map((role) => ({
        role,
        members: ["user:operator@example.test"],
      })),
    });
    const lacks = (roles, planned) =>
      authority.decide(policy(roles), {
        account: "operator@example.test",
        changing: true,
        planned,
      });
    // Waiting needs nothing held.
    assert.equal(status(lacks([], ["cache:redis:ready"])), "READY");
    for (const held of [["roles/redis.admin"], ["roles/secretmanager.admin"]])
      assert.equal(
        status(lacks(held, ["cache:redis-material:auth"])),
        "MISSING",
      );
    assert.equal(
      status(
        lacks(
          ["roles/redis.admin", "roles/secretmanager.admin"],
          ["cache:redis:ready", "cache:redis-material:auth"],
        ),
      ),
      "READY",
    );
  });
});
