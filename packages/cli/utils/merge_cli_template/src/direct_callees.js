// The services a deployed procedure calls itself, read from the same
// declarations that assemble its integration tests. Unlike the test
// dependencies, nothing here is transitive or mocked: each entry is one
// service this procedure's runtime identity must be allowed to reach.

import { eventStores } from "./event_rules.js";

// What a gateway's authorization checks read for a strict route.
const strictRouteFacts = [
  { name: "terminated", domain: "session", service: "core" },
  { name: "deleted", domain: "scene", service: "core" },
  { name: "roles", domain: "principal", service: "core" },
  { name: "permissions", domain: "role", service: "core" },
  // Asked when the token holds a key, to refuse a revoked one.
  { name: "state", domain: "key", service: "system" },
].map((fact) => ({ ...fact, procedure: "fact" }));

const isStrict = ({ protection }) =>
  protection == undefined ||
  protection == "strict" ||
  (typeof protection == "object" && protection !== null);

// A strict route that requires a privilege (or permission on views) looks the
// caller's roles up, and the lookup reads the roles bucket.
export const readsRoles = ({ commands, facts, views }) =>
  (commands || facts || []).some(
    (route) =>
      isStrict(route) && route.privileges && route.privileges != "none",
  ) ||
  (views || []).some(
    (route) =>
      isStrict(route) && route.permissions && route.permissions != "none",
  );

// A route to another network leaves through that network's gateway, and a
// local route is served by the gateway itself.
const routed = (routes = []) => routes.filter((r) => !r.network && !r.local);

// A dependency with mocks or a network stands in for something outside
// this deployment.
const declared = (config) =>
  ((config.testing || {}).dependencies || [])
    .filter((d) => d.procedure && !d.mocks && !d.network)
    .map(({ name, domain, service, context, procedure }) => ({
      ...(name && { name }),
      ...(domain && { domain }),
      ...(service && { service }),
      ...(context && { context }),
      procedure,
    }));

const needsStrictChecks = (route) =>
  isStrict(route) && route.checks != "none";

const gateway = ({ routes, coreIsOwn, callee }) => [
  ...routed(routes).map(callee),
  ...(coreIsOwn && (routes || []).some(needsStrictChecks)
    ? strictRouteFacts
    : []),
];

export default (config, { coreIsOwn = true } = {}) => {
  const { domain, service, context } = config;
  const own = [
    ...(() => {
      switch (config.procedure) {
        case "command":
          return [
            ...((config.testing || {}).store === false
              ? []
              : [{ domain, service, procedure: "event-store" }]),
            // It reads each event it runs on from that event's store.
            ...eventStores(config.events),
          ];
        case "projection":
          return [
            ...eventStores(config.events),
            { name: config.name, context, procedure: "view-store" },
            // A written view's update is pushed, to the principals of its
            // groups among others. Another network's core is reached through
            // its gateways instead. The push is called and never queued.
            ...(coreIsOwn
              ? [
                  {
                    name: "push",
                    domain: "updates",
                    service: "system",
                    procedure: "command",
                    queued: false,
                  },
                  {
                    name: "principals",
                    domain: "group",
                    service: "core",
                    procedure: "fact",
                  },
                ]
              : []),
          ];
        // A grouped store asks which groups each caller is in. Another
        // network's core is asked through its gateway, with the caller's token.
        case "view-store":
          return config.group && coreIsOwn
            ? [
                {
                  name: "groups",
                  domain: "principal",
                  service: "core",
                  procedure: "fact",
                },
              ]
            : [];
        case "command-gateway":
          return gateway({
            routes: config.commands,
            coreIsOwn,
            callee: (command) => ({
              name: command.name,
              domain,
              service: command.service || service,
              procedure: "command",
            }),
          });
        case "fact-gateway":
          return gateway({
            routes: config.facts,
            coreIsOwn,
            callee: (fact) => ({
              name: fact.name,
              ...(domain && { domain }),
              ...(service && { service }),
              procedure: "fact",
            }),
          });
        case "view-gateway":
          return gateway({
            routes: config.views,
            coreIsOwn,
            callee: (view) => ({
              name: view.name,
              context,
              procedure: view.procedure,
            }),
          });
        default:
          return [];
      }
    })(),
    ...declared(config),
  ];
  const seen = new Set();
  return own.filter((callee) => {
    const key = JSON.stringify(
      ["name", "domain", "service", "context", "procedure"].map(
        (property) => callee[property],
      ),
    );
    return !seen.has(key) && seen.add(key);
  });
};
