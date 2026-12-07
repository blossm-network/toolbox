import hash from "@blossm/operation-hash";

// What a stated dependency is in a local build. One with mocks becomes an
// HTTP stand-in at the host its callers reach, answering the routes its mocks
// name. An `http` one already is that, and one without mocks is the procedure
// itself. This is the one home for those hosts and routes.
const routes = (mocks, method, route) =>
  mocks.map((mock) => ({
    method,
    path: `/${mock[route]}`,
    code: mock.code,
    response: mock.response,
    calls: mock.calls,
  }));

export default (dependency, { localNetwork, localCoreNetwork }) => {
  switch (dependency.procedure) {
    case "command-gateway":
      return {
        procedure: "http",
        host: `c.${dependency.domain}.${dependency.service}.${localCoreNetwork}`,
        mocks: routes(dependency.mocks, "post", "command"),
      };
    case "view-gateway":
      return {
        procedure: "http",
        host: `v.${dependency.context}.${localCoreNetwork}`,
        mocks: routes(dependency.mocks, "get", "view"),
      };
    case "fact-gateway":
      return {
        procedure: "http",
        host: `f${dependency.domain ? `.${dependency.domain}` : ""}${
          dependency.service ? `.${dependency.service}` : ""
        }.${dependency.network || localCoreNetwork}`,
        mocks: routes(dependency.mocks, "get", "fact"),
      };
    case "http":
      return dependency;
    default:
      if (!dependency.mocks) return dependency;
      return {
        procedure: "http",
        host: `${hash(
          ...(dependency.name ? [dependency.name] : []),
          ...(dependency.domain ? [dependency.domain] : []),
          ...(dependency.service ? [dependency.service] : []),
          ...(dependency.context || dependency.procedure == "view-composite"
            ? [dependency.context]
            : []),
          dependency.procedure,
        )}.${localNetwork}`,
        mocks: dependency.mocks,
      };
  }
};
