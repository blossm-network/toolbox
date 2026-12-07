// A default stand-in gives way to the real procedure of the same identity
// when a suite already runs it: both would claim one container name.
export const identity = (dependency) =>
  ["procedure", "name", "domain", "service", "context"]
    .map((key) => dependency[key] ?? "")
    .join("|");

export default (dependencies) => {
  const real = new Set(
    dependencies.filter((d) => d.procedure && !d.mocks).map(identity),
  );
  return dependencies.filter((d) => !(d.mocks && real.has(identity(d))));
};
