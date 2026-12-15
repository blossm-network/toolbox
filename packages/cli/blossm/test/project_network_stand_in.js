import { N, P, R, failure } from "./project_check_stand_in.js";

// What a project holds for the network its services may share, as
// `blossm project setup` reads and changes it, for tests: the part of the
// stand-in for gcloud that knows Compute Engine's networks, Service
// Networking's connections and Memorystore's instances. Every name, range
// and address is made up, and nothing here reaches Google Cloud.
//
// It is written out here and not worked out from the contract, so that the
// two can be held against each other. The shape of each answer, what is
// said of a thing that is not there and what making a thing twice does are
// assumptions: no real gcloud has been asked.
//
// It keeps what an instance is reached with, since it is what gives it:
// the address, the authorities and the AUTH string, all made up, so that a
// test can look for them in everything setup said.
// Of what a secret was handed it keeps only whether it was right.
export const COMPUTE = "compute.googleapis.com";
export const REDIS = "redis.googleapis.com";
export const NETWORKING = "servicenetworking.googleapis.com";
export const VPC = "blossm-services";
export const PSA = "blossm-private-services";
export const CACHE = "blossm-cache";
export const CONNECTION = "blossm-redis-connection";
export const AUTH = "blossm-redis-auth";
export const ALLOW = "blossm-redis-egress";
export const DENY = "blossm-private-egress-deny";
// The router, the regional address and the NAT of fixed outbound, which
// share one name, and the address Google is taken to give.
export const EGRESS = "blossm-egress";
export const EGRESS_ADDRESS = "203.0.113.45";
// The range whoever runs setup gives for the subnet, in tests, and the one
// Google is taken to choose for its services.
export const RANGE = "10.20.0.0/24";
export const SERVICES_RANGE = "10.240.7.0";
const link = (path) =>
  `https://www.googleapis.com/compute/v1/projects/${P}/${path}`;
const networkLink = link(`global/networks/${VPC}`);
const gateway = link("global/gateways/default-internet-gateway");
// The route a network made in custom mode is taken to be made with.
export const defaultRoute = (network) => ({
  name: `default-route-${network}`,
  network,
  destRange: "0.0.0.0/0",
  priority: 1000,
  gateway: true,
});

export const networkState = () => ({
  // By name, each with its `auto` and its `peerings`.
  networks: {},
  // By `<region>/<name>`, each with its `network`, `range` and `access`.
  subnets: {},
  // The global addresses, by name.
  addresses: {},
  // Each with its `network`, `service`, `ranges` and `peering`.
  connections: [],
  // By name, as the command that made each asked for it.
  firewalls: {},
  // Each with its `network`, `destRange`, `priority`, and `gateway` where
  // it is to the internet, or `hop` where it is to another place.
  routes: [],
  // By `<region>/<name>`, each with its `network` and its NATs by name.
  routers: {},
  // The regional addresses, by `<region>/<name>`, each with its `tier`
  // and the `users` it is in use by.
  regional: {},
  // By `<region>/<name>`. One is CREATING for as many reads of it as its
  // `pending`, which it is made with as `caching` says.
  caches: {},
  caching: 2,
  // What an instance is reached with, which only it gives.
  endpoint: {
    host: "10.240.7.3",
    authorities: ["Zm9yLXRlc3RzLW9ubHktb25l", "Zm9yLXRlc3RzLW9ubHktdHdv"].map(
      (body) =>
        `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`,
    ),
    auth: "0f0e0d0c-0b0a-4908-8706-050403020100",
  },
  // What each Redis secret was handed, as whether it was what it is to
  // hold, in their order.
  materials: [],
});

const flag = (args, name) =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const takes = (args, ...known) =>
  args
    .filter((arg) => arg.startsWith("-"))
    .every((arg) =>
      ["project", "account", "format", ...known].includes(
        /^--([a-z-]+)(=|$)/.exec(arg)?.[1],
      ),
    );
const off = (name) =>
  failure(
    `PERMISSION_DENIED: An API has not been used in project ${P} before or it is disabled. reason: SERVICE_DISABLED service: ${name}`,
  );
const gone = failure("NOT_FOUND: The resource was not found");
export const networkExists = failure(
  "ALREADY_EXISTS: The resource already exists",
);
const wrong = (why) => new Error(`The stand-in was asked wrongly: ${why}`);
const mine = (args) => flag(args, "project") == P;
const overlapping = (a, b) => {
  const span = (range) => {
    const [address, bits] = range.split("/");
    const base = address.split(".").reduce((sum, part) => sum * 256 + +part, 0);
    return [base, base + 2 ** (32 - bits)];
  };
  const [from, to] = span(a);
  const [start, end] = span(b);
  return from < end && start < to;
};

const address = (name, made) => ({
  name,
  address: made.address,
  prefixLength: made.prefixLength,
  addressType: made.type,
  purpose: made.purpose,
  network: link(`global/networks/${made.network}`),
  selfLink: link(`global/addresses/${name}`),
});
const regional = (key, made) => {
  const [region, name] = key.split("/");
  return {
    name,
    selfLink: link(`regions/${region}/addresses/${name}`),
    region: link(`regions/${region}`),
    address: made.address,
    addressType: "EXTERNAL",
    networkTier: made.tier,
    status: made.users.length ? "IN_USE" : "RESERVED",
    ...(made.users.length && { users: made.users }),
  };
};
const subnet = (key, made) => ({
  name: key.split("/")[1],
  network: link(`global/networks/${made.network}`),
  region: link(`regions/${key.split("/")[0]}`),
  purpose: "PRIVATE",
  stackType: "IPV4_ONLY",
  privateIpGoogleAccess: made.access,
  ipCidrRange: made.range,
  ...(made.secondary && {
    secondaryIpRanges: made.secondary.map((ipCidrRange) => ({ ipCidrRange })),
  }),
});

// A read, as what it answers, or nothing for a command that is not one of
// these reads.
export const networkAnswer = (state, args) => {
  if (!mine(args)) return;
  const found = (value) => {
    if (value === undefined) throw gone;
    return JSON.stringify(value);
  };
  const needs = (api) => {
    if (!state.apis.includes(api)) throw off(api);
  };
  const words = args.filter((arg) => !arg.startsWith("-")).join(" ");
  const name = args.filter((arg) => !arg.startsWith("-")).at(-1);
  if (words == `compute networks describe ${name}` && takes(args)) {
    needs(COMPUTE);
    const made = state.networks[name];
    return found(
      made && {
        name,
        selfLink: link(`global/networks/${name}`),
        autoCreateSubnetworks: made.auto,
        ...(made.peerings.length && { peerings: made.peerings }),
      },
    );
  }
  if (
    words == `compute networks subnets describe ${name}` &&
    takes(args, "region")
  ) {
    needs(COMPUTE);
    const key = `${flag(args, "region")}/${name}`;
    return found(state.subnets[key] && subnet(key, state.subnets[key]));
  }
  if (words == "compute networks subnets list" && takes(args)) {
    needs(COMPUTE);
    return found(
      Object.entries(state.subnets).map(([key, made]) => subnet(key, made)),
    );
  }
  if (
    words == `compute addresses describe ${name}` &&
    takes(args, "global") &&
    args.includes("--global")
  ) {
    needs(COMPUTE);
    return found(state.addresses[name] && address(name, state.addresses[name]));
  }
  if (
    words == "compute addresses list" &&
    takes(args, "global") &&
    args.includes("--global")
  ) {
    needs(COMPUTE);
    return found(
      Object.entries(state.addresses).map(([name, made]) =>
        address(name, made),
      ),
    );
  }
  if (words == "compute routes list" && takes(args)) {
    needs(COMPUTE);
    return found(
      state.routes.map((made) => ({
        name: made.name,
        network: link(`global/networks/${made.network}`),
        destRange: made.destRange,
        priority: made.priority,
        ...(made.tags && { tags: made.tags }),
        ...(made.gateway
          ? { nextHopGateway: gateway }
          : { nextHopIp: made.hop }),
      })),
    );
  }
  // Every router of the regions asked for, each with its NATs.
  if (words == "compute routers list" && takes(args, "regions")) {
    needs(COMPUTE);
    const regions = flag(args, "regions").split(",");
    return found(
      Object.entries(state.routers)
        .filter(([key]) => regions.includes(key.split("/")[0]))
        .map(([key, made]) => {
          const [region, name] = key.split("/");
          return {
            name,
            selfLink: link(`regions/${region}/routers/${name}`),
            region: link(`regions/${region}`),
            network: link(`global/networks/${made.network}`),
            nats: Object.entries(made.nats).map(([name, nat]) =>
              natOf(region, name, nat),
            ),
          };
        }),
    );
  }
  if (
    words == `compute addresses describe ${name}` &&
    takes(args, "region") &&
    flag(args, "region")
  ) {
    needs(COMPUTE);
    const key = `${flag(args, "region")}/${name}`;
    return found(state.regional[key] && regional(key, state.regional[key]));
  }
  // Assumed: a NAT of a router that is not there is not there either.
  if (
    words == `compute routers nats describe ${name}` &&
    takes(args, "router", "region")
  ) {
    needs(COMPUTE);
    const region = flag(args, "region");
    const made = state.routers[`${region}/${flag(args, "router")}`]?.nats[name];
    return found(made && natOf(region, name, made));
  }
  if (words == `compute firewall-rules describe ${name}` && takes(args)) {
    needs(COMPUTE);
    const made = state.firewalls[name];
    return found(
      made && {
        name,
        network: link(`global/networks/${made.network}`),
        direction: made.direction,
        priority: made.priority,
        targetTags: made.tags,
        destinationRanges: made.ranges,
        [made.action == "ALLOW" ? "allowed" : "denied"]: made.rules,
        disabled: false,
      },
    );
  }
  if (
    words == "services vpc-peerings list" &&
    takes(args, "network", "service")
  ) {
    needs(NETWORKING);
    // Assumed: a network that is not there has no connection, and is not
    // itself said to be missing.
    return found(
      state.connections
        .filter(
          (made) =>
            made.network == flag(args, "network") &&
            made.service == flag(args, "service"),
        )
        .map((made) => ({
          network: `projects/${N}/global/networks/${made.network}`,
          peering: made.peering,
          reservedPeeringRanges: made.ranges,
          service: `services/${made.service}`,
        })),
    );
  }
  if (words == `redis instances describe ${name}` && takes(args, "region")) {
    needs(REDIS);
    const made = state.caches[`${flag(args, "region")}/${name}`];
    if (!made) throw gone;
    // On its way for so many reads, and READY for the one after. Where
    // it is and what verifies it are said only once it is.
    const said = made.state;
    if (said == "CREATING" && --made.pending <= 0) made.state = "READY";
    return found({
      name: `projects/${P}/locations/${flag(args, "region")}/instances/${name}`,
      state: said,
      tier: made.tier,
      memorySizeGb: made.size,
      redisVersion: made.version,
      authorizedNetwork: made.network,
      connectMode: made.connect,
      authEnabled: made.auth,
      transitEncryptionMode: made.transit,
      persistenceConfig: { persistenceMode: made.persistence },
      port: made.port,
      ...(said == "READY" && {
        host: made.host ?? state.endpoint.host,
        serverCaCerts: state.endpoint.authorities.map((cert) => ({ cert })),
      }),
    });
  }
  // The one command that gives what a secret is to hold: answered only as
  // setup asks it, in bytes, with the line ending gcloud prints.
  if (words == `redis instances get-auth-string ${name}`) {
    needs(REDIS);
    if (
      !takes(args, "region") ||
      !args.includes("--format=get[private](authString)")
    )
      throw wrong("an AUTH string asked for any other way");
    const made = state.caches[`${flag(args, "region")}/${name}`];
    if (!made) throw gone;
    return Buffer.from(`${state.endpoint.auth}\n`);
  }
  // Nothing of a connector is ever asked.
  if (/vpc-access|vpcaccess/.test(args.join(" ")))
    throw wrong("a command of a VPC connector");
};

// A change, as what it does to the project, or nothing for a command that
// is not one of these. `kept` is what the rest of the stand-in would do
// for the same command: a version added to one of the two Redis secrets is
// added as any version is, once what it was handed has been looked at.
export const networkChange = (state, args, line, input, kept) => {
  if (!mine(args)) return;
  const needs = (api) => {
    if (!state.apis.includes(api)) throw off(api);
  };
  const words = args.filter((arg) => !arg.startsWith("-")).join(" ");
  const name = args.filter((arg) => !arg.startsWith("-")).at(-1);
  if (
    [CONNECTION, AUTH].some(
      (secret) => line.startsWith(`secrets versions add ${secret} `) && kept,
    )
  )
    return () => {
      const { host, authorities, auth } = state.endpoint;
      let right = false;
      try {
        right =
          name == AUTH
            ? input.equals(Buffer.from(auth))
            : JSON.stringify(JSON.parse(input.toString())) ==
              JSON.stringify({ host, port: 6378, ca: authorities });
      } catch {
        // Not JSON: not right.
      }
      kept();
      state.materials.push({ secret: name, right });
    };
  if (input) return;
  if (words == `compute networks create ${name}` && takes(args, "subnet-mode"))
    return () => {
      needs(COMPUTE);
      if (state.networks[name]) throw networkExists;
      state.networks[name] = {
        auto: flag(args, "subnet-mode") != "custom",
        peerings: [],
      };
      state.routes.push(defaultRoute(name));
    };
  if (
    words == `compute routers create ${name}` &&
    takes(args, "region", "network")
  )
    return () => {
      needs(COMPUTE);
      const key = `${flag(args, "region")}/${name}`;
      if (state.routers[key]) throw networkExists;
      if (!state.networks[flag(args, "network")]) throw gone;
      state.routers[key] = { network: flag(args, "network"), nats: {} };
    };
  // Assumed: asked for no address, Google gives one.
  if (
    words == `compute addresses create ${name}` &&
    takes(args, "region", "network-tier") &&
    flag(args, "region")
  )
    return () => {
      needs(COMPUTE);
      const key = `${flag(args, "region")}/${name}`;
      if (state.regional[key]) throw networkExists;
      state.regional[key] = {
        address: EGRESS_ADDRESS,
        tier: flag(args, "network-tier"),
        users: [],
      };
    };
  // Assumed: the address it is given is then in use by the router.
  if (
    words == `compute routers nats create ${name}` &&
    takes(
      args,
      ...["router", "region", "nat-external-ip-pool"],
      ...["nat-custom-subnet-ip-ranges", "endpoint-types", "min-ports-per-vm"],
    )
  )
    return () => {
      needs(COMPUTE);
      const region = flag(args, "region");
      const router = state.routers[`${region}/${flag(args, "router")}`];
      if (!router) throw gone;
      if (router.nats[name]) throw networkExists;
      const pool = flag(args, "nat-external-ip-pool").split(",");
      if (!pool.every((address) => state.regional[`${region}/${address}`]))
        throw gone;
      const subnets = flag(args, "nat-custom-subnet-ip-ranges")
        .split(",")
        .map((range) => {
          const [subnet, which] = range.split(":");
          if (which != "ALL") throw wrong("a NAT of only some ranges");
          if (!state.subnets[`${region}/${subnet}`]) throw gone;
          return subnet;
        });
      router.nats[name] = {
        pool,
        subnets,
        endpoints: flag(args, "endpoint-types").split(","),
        ports: Number(flag(args, "min-ports-per-vm")),
      };
      for (const address of pool)
        state.regional[`${region}/${address}`].users.push(
          link(`regions/${region}/routers/${flag(args, "router")}`),
        );
    };
  if (
    words == `compute networks subnets create ${name}` &&
    takes(args, "network", "region", "range", "enable-private-ip-google-access")
  )
    return () => {
      needs(COMPUTE);
      const key = `${flag(args, "region")}/${name}`;
      if (state.subnets[key]) throw networkExists;
      if (!state.networks[flag(args, "network")]) throw gone;
      const range = flag(args, "range");
      if (
        Object.values(state.subnets).some((made) =>
          overlapping(made.range, range),
        )
      )
        throw failure("INVALID_ARGUMENT: the range conflicts with another");
      state.subnets[key] = {
        network: flag(args, "network"),
        range,
        access: args.includes("--enable-private-ip-google-access"),
      };
    };
  // Assumed: asked for a length and no address, Google chooses the range.
  if (
    words == `compute addresses create ${name}` &&
    takes(args, "global", "purpose", "prefix-length", "network") &&
    args.includes("--global")
  )
    return () => {
      needs(COMPUTE);
      if (state.addresses[name]) throw networkExists;
      if (!state.networks[flag(args, "network")]) throw gone;
      state.addresses[name] = {
        address: SERVICES_RANGE,
        prefixLength: Number(flag(args, "prefix-length")),
        type: "INTERNAL",
        purpose: flag(args, "purpose"),
        network: flag(args, "network"),
      };
    };
  // Assumed: the connection is there, and its peering ACTIVE, once the
  // command answers.
  if (
    words == "services vpc-peerings connect" &&
    takes(args, "network", "service", "ranges")
  )
    return () => {
      needs(NETWORKING);
      const network = flag(args, "network");
      const ranges = flag(args, "ranges").split(",");
      if (!state.networks[network]) throw gone;
      if (!ranges.every((range) => state.addresses[range])) throw gone;
      if (state.connections.some((made) => made.network == network))
        throw networkExists;
      const peering = "servicenetworking-googleapis-com";
      state.connections.push({
        network,
        service: flag(args, "service"),
        ranges,
        peering,
      });
      state.networks[network].peerings.push({ name: peering, state: "ACTIVE" });
    };
  if (
    words == `compute firewall-rules create ${name}` &&
    takes(
      args,
      ...["network", "direction", "priority", "target-tags"],
      ...["destination-ranges", "action", "rules"],
    )
  )
    return () => {
      needs(COMPUTE);
      if (state.firewalls[name]) throw networkExists;
      if (!state.networks[flag(args, "network")]) throw gone;
      state.firewalls[name] = {
        network: flag(args, "network"),
        direction: flag(args, "direction"),
        priority: Number(flag(args, "priority")),
        tags: flag(args, "target-tags").split(","),
        ranges: flag(args, "destination-ranges").split(","),
        action: flag(args, "action"),
        rules: flag(args, "rules")
          .split(",")
          .map((rule) => {
            const [IPProtocol, port] = rule.split(":");
            return { IPProtocol, ...(port && { ports: [port] }) };
          }),
      };
    };
  // An instance is as the command asks for it, and no more. Assumed: it
  // is asked for and not waited on, cannot be made twice, and is made only
  // on a network that is connected to Google's services.
  if (
    words == `redis instances create ${name}` &&
    takes(
      args,
      ...["region", "tier", "size", "redis-version", "network"],
      ...["connect-mode", "enable-auth", "transit-encryption-mode"],
      ...["persistence-mode", "async"],
    )
  )
    return () => {
      needs(REDIS);
      const key = `${flag(args, "region")}/${name}`;
      if (state.caches[key]) throw networkExists;
      if (!args.includes("--async"))
        throw wrong("an instance that is waited on");
      if (
        !state.connections.some(
          (made) =>
            `projects/${P}/global/networks/${made.network}` ==
            flag(args, "network"),
        )
      )
        throw failure("FAILED_PRECONDITION: the network is not connected");
      state.caches[key] = {
        state: "CREATING",
        pending: state.caching,
        tier: flag(args, "tier").toUpperCase(),
        size: Number(flag(args, "size")),
        version: flag(args, "redis-version").toUpperCase(),
        network: flag(args, "network"),
        connect: flag(args, "connect-mode").toUpperCase().replaceAll("-", "_"),
        auth: args.includes("--enable-auth"),
        transit: (flag(args, "transit-encryption-mode") ?? "disabled")
          .toUpperCase()
          .replaceAll("-", "_"),
        persistence: (
          flag(args, "persistence-mode") ?? "disabled"
        ).toUpperCase(),
        port: args.includes("--transit-encryption-mode=server-authentication")
          ? 6378
          : 6379,
      };
    };
  // Nothing here is ever deleted, updated or forced.
  if (
    /^(compute|redis|services vpc-peerings) /.test(words) &&
    !/ (describe|list|get-auth-string)( |$)/.test(words)
  )
    throw wrong(`a change it does not know: ${words}`);
};

// A project with the whole of what the Redis switch asks for, as setup
// would leave it: the instance READY and each secret with its one version.
export const cached = (state, { range = RANGE, region = R } = {}) => {
  state.apis = [...new Set([...state.apis, COMPUTE, REDIS, NETWORKING])];
  const peering = "servicenetworking-googleapis-com";
  shared(state, { range, region });
  state.networks[VPC].peerings.push({ name: peering, state: "ACTIVE" });
  state.addresses[PSA] = {
    address: SERVICES_RANGE,
    prefixLength: 24,
    type: "INTERNAL",
    purpose: "VPC_PEERING",
    network: VPC,
  };
  state.connections.push({
    network: VPC,
    service: NETWORKING,
    ranges: [PSA],
    peering,
  });
  const rule = (priority, ranges, action, rules) => ({
    network: VPC,
    direction: "EGRESS",
    priority,
    tags: ["blossm-redis"],
    ranges,
    action,
    rules,
  });
  state.firewalls[ALLOW] = rule(900, [`${SERVICES_RANGE}/24`], "ALLOW", [
    { IPProtocol: "tcp", ports: ["6378"] },
  ]);
  state.firewalls[DENY] = rule(
    1000,
    [
      ...["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
      ...["100.64.0.0/10", "240.0.0.0/4"],
    ],
    "DENY",
    [{ IPProtocol: "all" }],
  );
  state.caches[`${region}/${CACHE}`] = {
    state: "READY",
    tier: "BASIC",
    size: 1,
    version: "REDIS_7_2",
    network: `projects/${P}/global/networks/${VPC}`,
    connect: "PRIVATE_SERVICE_ACCESS",
    auth: true,
    transit: "SERVER_AUTHENTICATION",
    persistence: "DISABLED",
    port: 6378,
  };
  for (const secret of [CONNECTION, AUTH])
    state.secrets[secret] = {
      labels: {},
      etag: 1,
      versions: [{ number: 1, state: "ENABLED" }],
      bindings: [],
    };
  return state;
};
// The network and its subnet alone, as either switch would leave them.
// A NAT as Compute Engine is taken to say it. `ranges` is what it
// translates where that is not the subnets it lists.
const natOf = (region, name, made) => ({
  name,
  type: "PUBLIC",
  natIpAllocateOption: "MANUAL_ONLY",
  natIps: made.pool.map((address) =>
    link(`regions/${region}/addresses/${address}`),
  ),
  sourceSubnetworkIpRangesToNat: made.ranges ?? "LIST_OF_SUBNETWORKS",
  ...(!made.ranges && {
    subnetworks: made.subnets.map((subnet) => ({
      name: link(`regions/${region}/subnetworks/${subnet}`),
      sourceIpRangesToNat: ["ALL_IP_RANGES"],
    })),
  }),
  endpointTypes: made.endpoints,
  minPortsPerVm: made.ports,
  ...(made.logging && { logConfig: { enable: true, filter: "ALL" } }),
});

const shared = (state, { range = RANGE, region = R } = {}) => {
  if (state.networks[VPC]) return state;
  state.networks[VPC] = { auto: false, peerings: [] };
  state.routes.push(defaultRoute(VPC));
  state.subnets[`${region}/${VPC}`] = { network: VPC, range, access: true };
  return state;
};

// A project with the whole of what the fixed outbound switch asks for, as
// setup would leave it.
export const egressed = (state, { range = RANGE, region = R } = {}) => {
  state.apis = [...new Set([...state.apis, COMPUTE, REDIS])];
  shared(state, { range, region });
  state.routers[`${region}/${EGRESS}`] = {
    network: VPC,
    nats: {
      [EGRESS]: {
        pool: [EGRESS],
        subnets: [VPC],
        endpoints: ["ENDPOINT_TYPE_VM"],
        ports: 64,
      },
    },
  };
  state.regional[`${region}/${EGRESS}`] = {
    address: EGRESS_ADDRESS,
    tier: "PREMIUM",
    users: [link(`regions/${region}/routers/${EGRESS}`)],
  };
  return state;
};
export { networkLink };
