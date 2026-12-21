// A gateway checks a route's privileges (a view gateway's permissions) only
// on a strict route, the default (or an object-scoped strict route). On any
// other route, or under the wrong key name, they would be silently ignored.
const isStrict = (protection) =>
  protection == "strict" || (typeof protection == "object" && protection !== null);

export default (config) => {
  for (const [block, expectedKey, wrongKey] of [
    ["commands", "privileges", "permissions"],
    ["facts", "privileges", "permissions"],
    ["views", "permissions", "privileges"],
  ]) {
    for (const { name, protection = "strict", ...route } of config[block] ?? []) {
      if (wrongKey in route)
        throw new Error(
          `blossm.yaml ${block} route "${name}" sets ${wrongKey}, which is ignored on ${block}. Use ${expectedKey} instead.`,
        );
      if (expectedKey in route && !isStrict(protection))
        throw new Error(
          `blossm.yaml ${block} route "${name}" sets ${expectedKey} but is not strictly protected, so they would be ignored. Remove its protection or its ${expectedKey}.`,
        );
    }
  }
};
