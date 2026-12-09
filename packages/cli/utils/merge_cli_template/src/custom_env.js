// The variables a procedure's blossm.yaml adds to its own environment, under
// `env` for every run and `devEnv` for a local one. They are written after
// the build's own, so they could replace them. NODE_ENV is the one the build
// keeps to itself: generated code reads it to tell a local build, which has
// no keys and reaches stand-ins, from a deployment.
export default (config) => {
  for (const block of ["env", "devEnv"])
    for (const [environment, variables] of Object.entries(config[block] ?? {}))
      if (variables && "NODE_ENV" in variables)
        throw new Error(
          `blossm.yaml ${block}.${environment}.NODE_ENV is not allowed: the build sets NODE_ENV itself.`,
        );
};
