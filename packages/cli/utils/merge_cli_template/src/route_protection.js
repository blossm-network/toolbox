// A gateway checks a route's privileges (a view gateway's permissions) only
// on a strict route, the default. On any other they would be ignored, and
// the route open to callers its blossm.yaml says it refuses.
export default (config) => {
  for (const block of ["commands", "facts", "views"])
    for (const { name, protection = "strict", ...route } of config[block] ?? [])
      for (const key of ["privileges", "permissions"])
        if (key in route && protection != "strict")
          throw new Error(
            `blossm.yaml ${block} route "${name}" sets ${key} but is not strictly protected, so they would be ignored. Remove its protection or its ${key}.`,
          );
};
