import rootDir from "@blossm/cli-root-dir";

import procedureConfigs from "./procedure_configs.js";

// Whether a procedure configuration is the one a dependency names.
export const dependencyIsConfig = (dependency, config) => {
  if (config.procedure != dependency.procedure) return false;
  for (const property in dependency) {
    if (config[property] != dependency[property]) return false;
  }
  return true;
};

const objectsEqual = (obj0, obj1) => {
  for (const property in obj0) {
    if (obj1[property] != obj0[property]) return false;
  }
  return true;
};

const resolveTransientDependencies = (config) => {
  switch (config.procedure) {
    case "command":
      return [
        ...(config.testing.dependencies || []),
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
    case "projection":
      return [
        ...(config.testing.dependencies || []),
        {
          name: config.name,
          domain: config.domain,
          service: config.service,
          procedure: "view-store",
        },
      ];
    default:
      return (config.testing || {}).dependencies || [];
  }
};

// The blossm.yaml of a procedure in the workspace.
const findConfig = (dependency, dir) =>
  procedureConfigs(dir).find(({ config }) =>
    dependencyIsConfig(dependency, config),
  )?.config;

const findDependenciesAndEventsForDependency = (dependency, dir) => {
  const blossmConfig = findConfig(dependency, dir);
  if (!blossmConfig) return { dependencies: [], events: [] };
  return {
    dependencies: resolveTransientDependencies(blossmConfig),
    events:
      blossmConfig.procedure == "event-store"
        ? [
            {
              domain: blossmConfig.domain,
              service: blossmConfig.service,
              actions: blossmConfig.actions,
            },
          ]
        : [],
  };
};

const findDependenciesAndEvents = (
  dependencies,
  dir,
  allDependencies,
  allEvents,
) => {
  const newDependencies = [];
  const newEvents = [];
  for (const dependency of dependencies) {
    const { dependencies: foundDependencies, events: foundEvents } =
      findDependenciesAndEventsForDependency(dependency, dir);
    const filteredFoundDependencies = foundDependencies.filter((p) => {
      for (const s of newDependencies) {
        if (objectsEqual(s, p)) return false;
      }
      return true;
    });
    const filteredFoundEvents = foundEvents.filter((e) => {
      for (const s of newEvents) {
        if (objectsEqual(s, e)) return false;
      }
      return true;
    });
    newDependencies.push(...filteredFoundDependencies);
    newEvents.push(...filteredFoundEvents);
  }

  const dependencyDifference = newDependencies.filter((p) => {
    for (const dependency of allDependencies) {
      if (objectsEqual(dependency, p)) return false;
    }
    return true;
  });

  const eventDifference = newEvents.filter((e) => {
    for (const event of allEvents) {
      if (objectsEqual(event, e)) return false;
    }
    return true;
  });

  if (dependencyDifference.length == 0)
    return {
      dependencies: allDependencies,
      events: [...allEvents, ...eventDifference],
    };

  return findDependenciesAndEvents(
    dependencyDifference,
    dir,
    [...allDependencies, ...dependencyDifference],
    [...allEvents, ...eventDifference],
  );
};

// The first valid payload each of a gateway's own commands declares, by
// command name. A command without one is absent.
export const examplePayloads = (
  { commands = [], domain, service },
  dir = rootDir.path(),
) =>
  Object.fromEntries(
    commands
      .filter((command) => command.network == undefined && !command.local)
      .map(({ name }) => [
        name,
        findConfig({ name, domain, service, procedure: "command" }, dir)
          ?.testing?.validate?.ok?.[0],
      ])
      .filter(([, payload]) => payload),
  );

export default (dependencies) => {
  if (!dependencies) return;
  const dir = rootDir.path();
  return findDependenciesAndEvents(dependencies, dir, dependencies, []);
};
