import { serviceNetwork } from "@blossm/gcp-project-contract";

// What a `gcloud run deploy` is given for the two things Cloud Run keeps
// across deploys unless it is told otherwise: the way a service has into a
// VPC, and the secrets bound into it. Every deploy says both, so that a
// switch turned off, or a procedure given a network of its own, takes
// effect at the next revision.
const { network, subnet, redis: cache } = serviceNetwork;

// A service has one way into a VPC or none. A procedure's own network
// always wins: only its private traffic goes through it, and it carries no
// tag of the cache. Else a service is on the services' network where it is
// attached to the cache (`redis`), under the tag the cache's firewall rules
// are for, or where fixed outbound is on (`egress`), with no tag but the
// cache's. With fixed outbound on all its traffic goes through the network
// and out by the one address; with it off only private traffic does. Any
// other service has no network, and a service with none has no tags to
// clear: gcloud takes `--clear-network` alone.
export const networkArguments = ({ vpcNetwork, redis, egress }) =>
  vpcNetwork
    ? [
        `--network=${vpcNetwork.network}`,
        `--subnet=${vpcNetwork.subnet}`,
        "--vpc-egress=private-ranges-only",
        "--clear-network-tags",
      ]
    : redis || egress
      ? [
          `--network=${network}`,
          `--subnet=${subnet}`,
          `--vpc-egress=${egress ? "all-traffic" : "private-ranges-only"}`,
          redis ? `--network-tags=${cache.tag}` : "--clear-network-tags",
        ]
      : ["--clear-network"];

// Secret values are bound by Cloud Run, never written to the build.
// `secrets` is each variable with the secret and version it is bound to.
// The cache's two are added for a service attached to it, and taken away
// by name from one that config.yaml's switches leave detached: no other
// binding a service has is touched. With no switches in config.yaml the
// cache is never named at all.
const cached = Object.fromEntries(
  Object.entries(cache.env).map(([which, variable]) => [
    variable,
    `${cache.secrets[which]}:${cache.version}`,
  ]),
);
export const secretArguments = ({ secrets = {}, redis, redisDetached }) => {
  const bound = { ...secrets, ...(redis && cached) };
  return [
    ...(Object.keys(bound).length
      ? [
          `--update-secrets=${Object.entries(bound)
            .map(([key, value]) => `${key}=${value}`)
            .join(",")}`,
        ]
      : []),
    ...(redisDetached
      ? [`--remove-secrets=${Object.keys(cached).join(",")}`]
      : []),
  ];
};

// What a service attached to the cache must hold before its revision
// starts: the reading of the two secrets, and of nothing else. Both
// policies can hold conditional bindings, so the unconditional choice is
// stated.
export const redisBindings = Object.values(cache.secrets).map((name) => ({
  group: ["secrets"],
  name,
  flags: ["--condition=None"],
  role: cache.accessor,
}));
