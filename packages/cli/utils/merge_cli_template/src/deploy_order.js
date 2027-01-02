// The order a workspace's procedures deploy in, for whoever deploys more
// than one: `blossm deploy --preflight` and a network's own scripts.
import directCallees from "./direct_callees.js";

// A build pulls the images of what its tests run against, and grants access
// on what its service calls, so those deploy first. Calls only go from a
// later kind to an earlier or the same one, which `orderProcedures` holds
// them to. Deploying kind by kind also puts the stores, facts and commands a
// gateway's suite signs in with ahead of every gateway. A view store whose
// rows belong to groups asks a fact which groups a caller is in, so facts
// come before view stores.
export const KINDS = [
  "event-store",
  "fact",
  "view-store",
  "command",
  "projection",
  "view-composite",
  "job",
  "command-gateway",
  "fact-gateway",
  "view-gateway",
];

const same = (a, b) =>
  ["procedure", "name", "domain", "service", "context"].every(
    (key) => (a[key] ?? null) == (b[key] ?? null),
  );

// `procedures`, each `{ dir, config }`, in deploy order: by kind, then by
// `dir`, with whatever one calls ahead of it. Each is given `calls`, the
// procedures among them it needs deployed first, and `missing`, its callees
// that are not among them. A kind that is not known, a call to a later
// kind, and a procedure that calls itself through others are refused.
export const orderProcedures = (procedures, { coreIsOwn = true } = {}) => {
  const rank = ({ config }) => KINDS.indexOf(config.procedure);
  const sorted = [...procedures].sort(
    (a, b) => rank(a) - rank(b) || a.dir.localeCompare(b.dir),
  );
  for (const procedure of sorted) {
    if (rank(procedure) < 0)
      throw new Error(
        `${procedure.dir}: unknown procedure "${procedure.config.procedure}"`,
      );
    procedure.calls = [];
    procedure.missing = [];
    for (const callee of directCallees(procedure.config, { coreIsOwn })) {
      const found = sorted.find(({ config }) => same(config, callee));
      if (!found) procedure.missing.push(Object.values(callee).join("."));
      else if (rank(found) > rank(procedure))
        throw new Error(
          `${procedure.dir} calls ${found.dir}, a later kind. Reorder KINDS.`,
        );
      else procedure.calls.push(found);
    }
  }
  const ordered = new Set();
  const visiting = new Set();
  const visit = (procedure) => {
    if (ordered.has(procedure)) return;
    if (visiting.has(procedure))
      throw new Error(`${procedure.dir} depends on itself`);
    visiting.add(procedure);
    procedure.calls.forEach(visit);
    visiting.delete(procedure);
    ordered.add(procedure);
  };
  sorted.forEach(visit);
  return [...ordered];
};
