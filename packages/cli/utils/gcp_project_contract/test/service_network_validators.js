import assert from "node:assert/strict";

import { networkSlice } from "../index.js";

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
const { rows, actions, authority } = networkSlice({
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
    // A network said without its project is not this project's.
    assert.equal(
      status(decide({ ...subnet, network: "global/networks/blossm-services" })),
      "UNKNOWN",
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
    // A firewall rule may give its network without its project.
    assert.equal(
      status(decide({ ...good, network: "global/networks/blossm-services" })),
      "READY",
    );
    assert.equal(
      status(decide({ ...good, network: "global/networks/another" })),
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

describe("What each row of fixed outbound holds an answer to", () => {
  const on = networkSlice({ redis: false, fixedEgress: true });
  const router = link(`regions/${region}/routers/blossm-egress`);
  const egress = link(`regions/${region}/addresses/blossm-egress`);
  const subnetwork = link(`regions/${region}/subnetworks/blossm-services`);
  const gateway = link("global/gateways/default-internet-gateway");

  it("the network's default route to the internet, which setup never makes", () => {
    const decide = (routes) =>
      on.rows["network:internet-route"].decide(routes, facts);
    const route = {
      name: "default-route-made-up",
      network,
      destRange: "0.0.0.0/0",
      priority: 1000,
      nextHopGateway: gateway,
    };
    // Another network's routes, and this one's to its subnet, are no matter.
    const beside = [
      { ...route, network: link("global/networks/another"), priority: 1 },
      {
        name: "subnet",
        network,
        destRange: "10.20.0.0/24",
        priority: 0,
        nextHopNetwork: network,
      },
    ];
    assert.equal(status(decide([route, ...beside])), "READY");
    // Not decided by a read while the network is still to be made: it
    // comes with it.
    assert.deepEqual(decide(undefined), [
      "MISSING",
      "made with the network",
      "network:services-vpc",
    ]);
    for (const routes of [
      [],
      beside,
      [{ ...route, tags: ["some-tag"] }],
      [{ ...route, nextHopGateway: undefined, nextHopIp: "10.20.0.9" }],
      // Another way out taken first, or as soon.
      [route, { ...route, nextHopGateway: undefined, nextHopIp: "10.0.0.9" }],
      [
        route,
        { ...route, nextHopGateway: undefined, nextHopIlb: "x", priority: 1 },
      ],
      // A gateway, but not the internet's.
      [{ ...route, nextHopGateway: link("global/gateways/another") }],
    ])
      assert.equal(status(decide(routes)), "DRIFT", JSON.stringify(routes));
    // Taken after the one to the internet, it is no matter.
    assert.equal(
      status(
        decide([
          route,
          {
            ...route,
            nextHopGateway: undefined,
            nextHopIp: "x",
            priority: 2000,
          },
        ]),
      ),
      "READY",
    );
    for (const routes of [
      null,
      "text",
      [null],
      [{ ...route, network: 7 }],
      // A route whose network is not a link cannot be passed over: it may
      // be this network's, taken first.
      [
        route,
        {
          ...route,
          network: "blossm-services",
          nextHopGateway: undefined,
          nextHopIp: "10.0.0.9",
          priority: 1,
        },
      ],
      [{ ...route, destRange: undefined }],
      [{ ...route, priority: "1000" }],
      [{ ...route, tags: "some-tag" }],
      [{ ...route, nextHopGateway: 7 }],
    ])
      assert.equal(status(decide(routes)), "UNKNOWN", JSON.stringify(routes));
  });

  const ours = { name: "blossm-egress", selfLink: router, network };
  it("the router, read among every router of the region", () => {
    const decide = (found) =>
      on.rows["network:egress-router"].decide(found, facts);
    // Held as it is found among the rest.
    assert.equal(status(decide([ours])), "READY");
    for (const [setting, value] of Object.entries({
      selfLink: link(`regions/another-region/routers/blossm-egress`),
      network: link("global/networks/another"),
    })) {
      assert.equal(status(decide([{ ...ours, [setting]: value }])), "DRIFT");
      const { [setting]: _, ...without } = ours;
      assert.equal(status(decide([without])), "UNKNOWN", setting);
    }
    for (const routers of [undefined, [], [{ ...ours, name: "another" }]])
      assert.deepEqual(decide(routers), [
        "MISSING",
        "not there",
        "network:egress-router",
      ]);
    // Another NAT that translates the subnet leaves no room for this one.
    const theirs = (nat, on = network) => ({
      name: "theirs",
      network: on,
      nats: [{ name: "their-nat", ...nat }],
    });
    // Every form Compute Engine gives a link in: in full with or without
    // a version, and from the project on.
    for (const form of [
      (path) =>
        `https://www.googleapis.com/compute/v1/projects/${project}/${path}`,
      (path) =>
        `https://www.googleapis.com/compute/projects/${project}/${path}`,
      (path) =>
        `https://www.googleapis.com/compute/beta/projects/${project}/${path}`,
      (path) => `projects/${project}/${path}`,
    ]) {
      const formed = {
        name: "blossm-egress",
        selfLink: form(`regions/${region}/routers/blossm-egress`),
        network: form("global/networks/blossm-services"),
      };
      assert.equal(status(decide([formed])), "READY", formed.network);
      assert.equal(
        status(
          decide([
            formed,
            {
              name: "theirs",
              network: form("global/networks/blossm-services"),
              nats: [
                {
                  name: "their-nat",
                  sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
                  subnetworks: [
                    {
                      name: form(
                        `regions/${region}/subnetworks/blossm-services`,
                      ),
                    },
                  ],
                },
              ],
            },
          ]),
        ),
        "DRIFT",
        formed.network,
      );
    }
    // What follows the project alone says no project: it is a firewall
    // rule's network's form, and no router's, subnet's or address's.
    const implicit = {
      name: "blossm-egress",
      selfLink: `regions/${region}/routers/blossm-egress`,
      network: "global/networks/blossm-services",
    };
    assert.equal(status(decide([implicit])), "UNKNOWN");
    assert.equal(
      status(decide([{ ...ours, selfLink: implicit.selfLink }])),
      "UNKNOWN",
    );
    for (const nat of [
      {
        sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
        subnetworks: [
          { name: `regions/${region}/subnetworks/blossm-services` },
        ],
      },
      {
        sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES",
        natIps: [`regions/${region}/addresses/blossm-egress`],
      },
    ])
      assert.equal(status(decide([ours, theirs(nat)])), "UNKNOWN");
    // A NAT that has the address through a rule of its own.
    const listed = {
      sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
      subnetworks: [{ name: link(`regions/${region}/subnetworks/another`) }],
    };
    for (const action of [
      { sourceNatActiveIps: [egress] },
      { sourceNatDrainIps: [egress] },
    ])
      assert.equal(
        status(
          decide([
            ours,
            theirs({
              ...listed,
              rules: [{ ruleNumber: 1, match: "true", action }],
            }),
          ]),
        ),
        "DRIFT",
        JSON.stringify(action),
      );
    assert.equal(
      status(
        decide([
          ours,
          theirs({
            ...listed,
            rules: [
              {
                ruleNumber: 1,
                match: "true",
                action: {
                  sourceNatActiveIps: [
                    link(`regions/${region}/addresses/theirs`),
                  ],
                },
              },
            ],
          }),
        ]),
      ),
      "READY",
    );
    for (const rules of [
      "text",
      [null],
      // A rule that sends from no pool.
      [{ ruleNumber: 1, match: "true" }],
      [{ ruleNumber: 1, match: "true", action: {} }],
      [{ ruleNumber: 1, match: "true", action: { sourceNatActiveIps: [] } }],
      [{ match: "true" }],
      [{ ruleNumber: 1, unknown: true }],
      [{ ruleNumber: 1, action: { sourceNatSomething: [egress] } }],
      [{ ruleNumber: 1, action: { sourceNatActiveIps: ["blossm-egress"] } }],
      [{ ruleNumber: 1, action: { sourceNatActiveIps: "text" } }],
    ])
      assert.equal(
        status(decide([ours, theirs({ ...listed, rules })])),
        "UNKNOWN",
        JSON.stringify(rules),
      );
    // Nor of another project, in any form.
    for (const network of [
      "https://www.googleapis.com/compute/v1/projects/another/global/networks/blossm-services",
      "projects/another/global/networks/blossm-services",
    ])
      assert.equal(status(decide([{ ...ours, network }])), "DRIFT", network);
    // A NAT of any router that already has the address, as its own or one
    // it drains, though it translates nothing of the subnet.
    for (const ips of [{ natIps: [egress] }, { drainNatIps: [egress] }])
      for (const on of [network, link("global/networks/another")])
        assert.deepEqual(
          decide([
            ours,
            theirs(
              {
                sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
                subnetworks: [
                  { name: link(`regions/${region}/subnetworks/another`) },
                ],
                ...ips,
              },
              on,
            ),
          ]),
          [
            "DRIFT",
            "another NAT already has the address blossm-egress: theirs/their-nat",
          ],
        );
    assert.equal(
      status(
        decide([
          ours,
          {
            ...theirs({
              sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES",
            }),
            nats: [
              {
                name: "x",
                sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES",
                natIps: "text",
              },
            ],
          },
        ]),
      ),
      "UNKNOWN",
    );
    for (const nat of [
      { sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES" },
      {
        type: "PUBLIC",
        sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_PRIMARY_IP_RANGES",
      },
      {
        sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
        subnetworks: [
          { name: subnetwork, sourceIpRangesToNat: ["PRIMARY_IP_RANGE"] },
        ],
      },
    ]) {
      for (const routers of [[theirs(nat)], [ours, theirs(nat)]])
        assert.deepEqual(decide(routers), [
          "DRIFT",
          "another Public NAT already translates blossm-services: theirs/their-nat",
        ]);
      // On our router, under another name, too.
      assert.equal(
        status(decide([{ ...ours, nats: [{ name: "another", ...nat }] }])),
        "DRIFT",
      );
      // Of another network, or private, it is no matter.
      assert.equal(
        status(decide([ours, theirs(nat, link("global/networks/another"))])),
        "READY",
      );
      assert.equal(
        status(decide([ours, theirs({ ...nat, type: "PRIVATE" })])),
        "READY",
      );
    }
    // Nor is one for other subnets, or ours.
    for (const nat of [
      {
        sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
        subnetworks: [{ name: link(`regions/${region}/subnetworks/another`) }],
      },
    ])
      assert.equal(status(decide([ours, theirs(nat)])), "READY");
    assert.equal(
      status(
        decide([
          {
            ...ours,
            nats: [
              {
                name: "blossm-egress",
                sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
                subnetworks: [{ name: subnetwork }],
              },
            ],
          },
        ]),
      ),
      "READY",
    );
    for (const routers of [
      null,
      "text",
      [null],
      [{ ...ours, nats: "text" }],
      [{ ...ours, nats: [{ name: "x" }] }],
      [
        {
          ...ours,
          nats: [
            {
              name: "x",
              sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
              subnetworks: [7],
            },
          ],
        },
      ],
      [{ ...ours, name: 7 }],
      // Any router of the region, on whatever network, that cannot be told
      // apart: it could be the one in the way.
      [ours, { name: "theirs" }],
      [ours, { name: "theirs", network: "somewhere" }],
      // A link that only ends as one does, or a subnet named by anything
      // but its link, is not taken for one.
      [ours, { name: "theirs", network: "not-a-link/global/networks/theirs" }],
      [
        {
          ...ours,
          network: `https://compute.example.test/projects/${project}/global/networks/blossm-services`,
        },
      ],
      [
        ours,
        theirs({
          sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
          subnetworks: [{ name: "blossm-services" }],
        }),
      ],
      [
        ours,
        {
          ...theirs({
            sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES",
          }),
          network: undefined,
        },
      ],
      [
        ours,
        theirs({
          type: "SOMETHING",
          sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES",
        }),
      ],
      [ours, theirs({ sourceSubnetworkIpRangesToNat: "SOME_SUBNETWORKS" })],
      [ours, theirs({ sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS" })],
      [
        ours,
        theirs({
          sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
          subnetworks: [{ name: subnetwork, sourceIpRangesToNat: ["SOME"] }],
        }),
      ],
      [
        ours,
        theirs(
          {
            type: "SOMETHING",
            sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES",
          },
          link("global/networks/another"),
        ),
      ],
    ])
      assert.equal(status(decide(routers)), "UNKNOWN", JSON.stringify(routers));
  });

  const address = {
    name: "blossm-egress",
    selfLink: egress,
    address: "203.0.113.45",
    addressType: "EXTERNAL",
    ipVersion: "IPV4",
    networkTier: "PREMIUM",
    status: "RESERVED",
  };

  it("the address, which is never said", () => {
    const decide = (found) =>
      on.rows["network:egress-address"].decide(found, facts);
    mutated(
      decide,
      address,
      {
        selfLink: link(`regions/${region}/addresses/another`),
        address: "not an address",
        addressType: "INTERNAL",
        ipVersion: "IPV6",
        networkTier: "STANDARD",
        status: "DELETING",
      },
      ["ipVersion"],
    );
    // In use by the router alone, and by nothing while only reserved.
    const used = { ...address, status: "IN_USE", users: [router] };
    assert.equal(status(decide(used)), "READY");
    for (const wrong of [
      { ...used, users: [] },
      { ...used, users: [link(`zones/${region}-b/instances/vm`)] },
      { ...used, users: [router, link(`zones/${region}-b/instances/vm`)] },
      { ...address, users: [router] },
    ])
      assert.equal(status(decide(wrong)), "DRIFT", JSON.stringify(wrong));
    assert.equal(status(decide({ ...used, users: "text" })), "UNKNOWN");
    // A link that says no project is not one of this project's.
    for (const wrong of [
      { ...address, selfLink: `regions/${region}/addresses/blossm-egress` },
      {
        ...address,
        status: "IN_USE",
        users: [`regions/${region}/routers/blossm-egress`],
      },
    ])
      assert.equal(status(decide(wrong)), "UNKNOWN", JSON.stringify(wrong));
    for (const setting of ["users", "ipVersion"])
      assert.equal(
        status(decide({ ...address, [setting]: null })),
        "UNKNOWN",
        setting,
      );
    assert.deepEqual(decide({ ...address, status: "RESERVING" }), [
      "MISSING",
      "not reserved yet: run setup again once it is",
    ]);
    for (const answer of [
      decide({ ...address, address: "198.51.100.7" }),
      decide({ ...address, networkTier: "STANDARD" }),
    ])
      assert(!/203\.0\.113|198\.51\.100/.test(`${JSON.stringify(answer)}`));
  });

  const nat = {
    name: "blossm-egress",
    type: "PUBLIC",
    natIpAllocateOption: "MANUAL_ONLY",
    natIps: [egress],
    drainNatIps: [],
    sourceSubnetworkIpRangesToNat: "LIST_OF_SUBNETWORKS",
    subnetworks: [{ name: subnetwork, sourceIpRangesToNat: ["ALL_IP_RANGES"] }],
    endpointTypes: ["ENDPOINT_TYPE_VM"],
    rules: [],
    minPortsPerVm: 64,
  };

  it("the NAT", () => {
    const decide = (found) =>
      on.rows["network:egress-nat"].decide(found, facts);
    mutated(
      decide,
      nat,
      {
        name: "another",
        type: "PRIVATE",
        natIpAllocateOption: "AUTO_ONLY",
        natIps: [link(`regions/${region}/addresses/another`)],
        drainNatIps: [egress],
        sourceSubnetworkIpRangesToNat: "ALL_SUBNETWORKS_ALL_IP_RANGES",
        subnetworks: [
          { name: subnetwork, sourceIpRangesToNat: ["PRIMARY_IP_RANGE"] },
        ],
        endpointTypes: ["ENDPOINT_TYPE_SWG"],
        rules: [{ ruleNumber: 1 }],
        minPortsPerVm: 32,
      },
      ["type", "drainNatIps", "endpointTypes", "rules", "minPortsPerVm"],
    );
    for (const wrong of [
      { natIps: [egress, link(`regions/${region}/addresses/another`)] },
      { natIps: [] },
      { subnetworks: [] },
      {
        subnetworks: [
          ...nat.subnetworks,
          {
            name: link(`regions/${region}/subnetworks/another`),
            sourceIpRangesToNat: ["ALL_IP_RANGES"],
          },
        ],
      },
      { endpointTypes: ["ENDPOINT_TYPE_VM", "ENDPOINT_TYPE_SWG"] },
    ])
      assert.equal(
        status(decide({ ...nat, ...wrong })),
        "DRIFT",
        JSON.stringify(wrong),
      );
    // The subnet named, alone, is ours and no other.
    assert.equal(
      status(
        decide({
          ...nat,
          subnetworks: [
            {
              name: link(`regions/${region}/subnetworks/another`),
              sourceIpRangesToNat: ["ALL_IP_RANGES"],
            },
          ],
        }),
      ),
      "DRIFT",
    );
    for (const wrong of [
      { natIps: [`regions/${region}/addresses/blossm-egress`] },
      {
        subnetworks: [
          {
            name: `regions/${region}/subnetworks/blossm-services`,
            sourceIpRangesToNat: ["ALL_IP_RANGES"],
          },
        ],
      },
    ])
      assert.equal(
        status(decide({ ...nat, ...wrong })),
        "UNKNOWN",
        JSON.stringify(wrong),
      );
    // An empty list of endpoints is Google's default: VMs.
    assert.equal(status(decide({ ...nat, endpointTypes: [] })), "READY");
    // Ports left out are 64, or 32 where they are given as asked for.
    const { minPortsPerVm: _, ...unported } = nat;
    assert.equal(status(decide(unported)), "READY");
    assert.equal(
      status(decide({ ...unported, enableDynamicPortAllocation: false })),
      "READY",
    );
    assert.equal(
      status(decide({ ...unported, enableDynamicPortAllocation: true })),
      "DRIFT",
    );
    assert.equal(
      status(decide({ ...nat, enableDynamicPortAllocation: true })),
      "READY",
    );
    // Said as null, or not in its form, nothing is taken for a default.
    for (const setting of [
      "type",
      "drainNatIps",
      "endpointTypes",
      "rules",
      "minPortsPerVm",
      "enableDynamicPortAllocation",
      "logConfig",
    ])
      assert.equal(
        status(decide({ ...nat, [setting]: null })),
        "UNKNOWN",
        setting,
      );
    for (const wrong of [
      { logConfig: "text" },
      { logConfig: { enable: "true" } },
      { enableDynamicPortAllocation: "true" },
    ])
      assert.equal(
        status(decide({ ...nat, ...wrong })),
        "UNKNOWN",
        JSON.stringify(wrong),
      );
    // What a person may choose besides is said, and is theirs.
    for (const chosen of [
      { minPortsPerVm: 128 },
      { logConfig: { enable: true } },
    ])
      assert.equal(status(decide({ ...nat, ...chosen })), "EXTERNAL");
    assert.equal(
      status(decide({ ...nat, logConfig: { enable: false } })),
      "READY",
    );
    assert.deepEqual(on.waits, [
      "network:egress-nat",
      "network:egress-observation",
    ]);
  });

  it("what is left while the switch is off, which is never held back on", () => {
    const off = networkSlice({ redis: true, fixedEgress: false });
    const address_ = off.rows["network:egress-address"];
    const nat_ = off.rows["network:egress-nat"];
    assert.deepEqual(address_.vacant, ["READY", "none, as its switch is off"]);
    assert.deepEqual(nat_.vacant, ["READY", "none, as its switch is off"]);
    assert.equal(status(address_.decide(address, facts)), "EXTERNAL");
    assert.equal(status(nat_.decide(nat, facts)), "EXTERNAL");
    for (const wrong of [null, "text", { ...address, selfLink: undefined }])
      assert.equal(status(address_.decide(wrong, facts)), "UNKNOWN");
    for (const wrong of [null, { ...nat, name: "another" }])
      assert.equal(status(nat_.decide(wrong, facts)), "UNKNOWN");
    assert.deepEqual(
      off.audits.filter((id) => id.startsWith("network:egress")),
      ["network:egress-address", "network:egress-nat"],
    );
    assert.deepEqual(
      Object.keys(off.actions).filter((id) => /egress/.test(id)),
      [],
    );
  });
});
