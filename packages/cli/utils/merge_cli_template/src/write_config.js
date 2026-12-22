import fs from "fs-extra";
import path from "path";
import rootDir from "@blossm/cli-root-dir";
import realOverStandIn from "./real_over_stand_in.js";
import standIn from "./stand_in.js";
import { eventStores } from "./event_rules.js";
import { buildGatewaySpec } from "./spec.js";
import resolveTransientInfo, {
  examplePayloads,
} from "./resolve_transient_info.js";

const topicsForDependencies = (config, events) => {
  const array = (events || [])
    .map((e) =>
      e.actions.map((a) => `${a}.${e.domain}.${e.service || config.service}`),
    )
    .flat();
  return [...new Set(array)];
};

const eventStoreDependencies = ({ dependencies }) => {
  let result = [];
  for (const dependency of dependencies) {
    if (
      dependency.procedure == "command" &&
      ![...dependencies, ...result].some(
        (d) =>
          d.procedure == "event-store" &&
          d.domain == dependency.domain &&
          d.service == dependency.service,
      )
    ) {
      result.push({
        procedure: "event-store",
        service: dependency.service,
        domain: dependency.domain,
      });
    }
  }
  return result;
};

const addDefaultDependencies = ({ config, localNetwork, localCoreNetwork }) => {
  // A call into the network's own core goes straight to the procedure, and
  // one into another network's core goes through its gateway. A stand-in has
  // to be where the call lands.
  const coreIsOwn = localCoreNetwork == localNetwork;
  const tokenDependencies = [
    {
      name: "upgrade",
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "command",
    },
    // The upgrade signs nothing; the suite's token comes from this one.
    {
      name: "access",
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "command",
    },
    {
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      domain: "role",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      domain: "principal",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      domain: "account",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
    {
      name: "terminated",
      domain: "session",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    {
      name: "permissions",
      domain: "role",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    // A route that requires a privilege asks for the principal's roles.
    {
      name: "roles",
      domain: "principal",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    // A token that names a scene is checked against the scene's deletion.
    {
      name: "deleted",
      domain: "scene",
      service: "core",
      network: localCoreNetwork,
      procedure: "fact",
    },
    {
      domain: "scene",
      service: "core",
      network: localCoreNetwork,
      procedure: "event-store",
    },
  ];

  const groups = {
    code: 200,
    response: [
      {
        root: "some-group-root",
        service: "some-group-service",
        network: "some-group-network",
      },
    ],
  };
  const groupsFactProcedure = coreIsOwn
    ? {
        procedure: "fact",
        name: "groups",
        domain: "principal",
        service: "core",
        mocks: [{ method: "get", path: "", ...groups }],
      }
    : {
        procedure: "fact-gateway",
        domain: "principal",
        service: "core",
        network: localCoreNetwork,
        mocks: [{ fact: "groups", ...groups }],
      };

  switch (config.procedure) {
    case "command": {
      const dependencies = [
        ...config.testing.dependencies,
        ...eventStoreDependencies({
          dependencies: config.testing.dependencies,
        }),
        ...(config.testing.store !== false
          ? [
              {
                domain: config.domain,
                service: config.service,
                procedure: "event-store",
              },
            ]
          : []),
      ];
      return [
        ...dependencies,
        // The stores of the events the command runs on, as a projection's
        // are, unless the store is already beside it.
        ...eventStores(config.events).filter(
          (source) =>
            !dependencies.some(
              (d) =>
                d.procedure == "event-store" &&
                !d.mocks &&
                d.domain == source.domain &&
                d.service == source.service,
            ),
        ),
      ];
    }
    case "projection":
      return [
        ...config.testing.dependencies,
        ...eventStores(config.events),
        {
          name: config.name,
          context: config.context,
          procedure: "view-store",
        },
        // Where a written view's update is pushed.
        coreIsOwn
          ? {
              procedure: "command",
              name: "push",
              domain: "updates",
              service: "system",
              mocks: [{ method: "post", path: "", code: 202 }],
            }
          : {
              domain: "updates",
              service: "system",
              network: localCoreNetwork,
              procedure: "command-gateway",
              mocks: [{ command: "push", code: 202 }],
            },
        groupsFactProcedure,
      ];
    case "command-gateway": {
      const dependencies = [
        ...(config.commands.some(
          (c) =>
            c.protection == undefined ||
            c.protection == "strict" ||
            (typeof c.protection == "object" && c.protection !== null),
        )
          ? tokenDependencies
          : []),
        ...config.commands
          .filter((c) => c.network == undefined && !c.local)
          .map((command) => ({
            name: command.name,
            domain: config.domain,
            service: config.service,
            procedure: "command",
          })),
        // A route to another network's core leaves through that core's
        // gateway. One stand-in per gateway answers every route sent to it
        // with what the suite expects of the route: a route kept by another
        // key than the access key must come back 401, and any other must not
        // fail.
        ...(coreIsOwn
          ? []
          : Object.entries(
              Object.groupBy(
                config.commands.filter((c) => c.network == "$core" && !c.local),
                (c) => c.service || config.service,
              ),
            ).map(([service, commands]) => ({
              procedure: "command-gateway",
              domain: config.domain,
              service,
              mocks: commands.map((c) => ({
                command: c.name,
                code: c.key && c.key != "access" ? 401 : 202,
              })),
            }))),
      ];
      return dependencies;
      // ...(!config.testing || config.testing.store !== false
      //   ? eventStoreDependencies({ dependencies })
      //   : []),
    }
    case "view-gateway":
      return [
        ...(config.views.some(
          (s) =>
            s.protection == undefined ||
            s.protection == "strict" ||
            (typeof s.protection == "object" && s.protection !== null),
        )
          ? tokenDependencies
          : []),
        ...config.views
          .filter((v) => v.network == undefined && !v.local)
          .map((view) => {
            return {
              name: view.name,
              context: config.context,
              procedure: view.procedure,
            };
          }),
        // A grouped store behind the gateway asks which groups the caller is
        // in, as it does when tested alone.
        groupsFactProcedure,
      ];
    case "fact-gateway": {
      return [
        ...(config.facts.some(
          (f) =>
            f.protection == undefined ||
            f.protection == "strict" ||
            (typeof f.protection == "object" && f.protection !== null),
        )
          ? tokenDependencies
          : []),
        ...config.facts
          .filter((f) => f.network == undefined && !f.local)
          .map((fact) => {
            return {
              name: fact.name,
              ...(config.domain && { domain: config.domain }),
              ...(config.service && { service: config.service }),
              procedure: "fact",
            };
          }),
      ];
    }
    case "view-store":
      return [groupsFactProcedure];
    default:
      return config.testing.dependencies;
  }
};

export default ({
  config,
  computeUrlId,
  localNetwork,
  localCoreNetwork,
  workingDir,
  // Where the other procedures it names are looked up.
  workspace = rootDir.path(),
}) => {
  const newConfigPath = path.resolve(workingDir, "config.json");
  if (!config.testing) config.testing = {};
  if (!config.testing.dependencies) config.testing.dependencies = [];

  const { dependencies: resolved, events } = resolveTransientInfo(
    addDefaultDependencies({ config, localNetwork, localCoreNetwork }),
    workspace,
  );
  const dependencies = realOverStandIn(resolved);
  const adjustedDependencies = dependencies.map((dependency) =>
    standIn(dependency, { localNetwork, localCoreNetwork }),
  );

  // A stated stand-in has to be the one thing at its host. It is not when it
  // gave way to the procedure itself, or when the build adds a different
  // stand-in there, which would replace it. Either way its mocks would answer
  // nothing, so that is said instead.
  const unread = config.testing.dependencies.findIndex((stated) => {
    if (!stated.mocks) return false;
    const own = adjustedDependencies[dependencies.indexOf(stated)];
    return (
      !own ||
      adjustedDependencies.some(
        (other) =>
          other.host == own.host &&
          JSON.stringify(other) != JSON.stringify(own),
      )
    );
  });
  if (unread >= 0)
    throw new Error(
      `testing.dependencies[${unread}] is not read: the build itself runs or stands in for the same thing, so these mocks would answer nothing.`,
    );

  config.testing = {
    ...config.testing,
    dependencies: adjustedDependencies,
    topics: topicsForDependencies(config, events),
    // The gateway suite sends each command a payload that passes validation.
    ...(config.procedure == "command-gateway" && {
      payloads: examplePayloads(config, workspace),
    }),
  };

  delete config.testing.events;

  const gatewaySpec = buildGatewaySpec({ config, workspace });
  if (gatewaySpec) config.spec = gatewaySpec;

  fs.writeFileSync(newConfigPath, JSON.stringify(config));
};
