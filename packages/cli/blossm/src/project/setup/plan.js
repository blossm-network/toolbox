import {
  agentsOf,
  baseline,
  changes,
  fixed,
  standing,
} from "@blossm/gcp-project-contract";

import { exitCode, lines } from "../check/index.js";
import { table, told } from "../check/rows.js";

// What `blossm project setup` finds and what it would do about it: the rows
// of the project contract's baseline, then of what every project holds
// after it, and nothing more, read as `blossm project check` reads them.

// The rows, the actions that would make the MISSING ones READY, and the rows
// that hold every action back. An action is planned only for a row the
// contract says it mends. Any other row that is not READY, whether MISSING,
// in DRIFT or UNKNOWN, is not setup's to change, and while there is one
// nothing is.
export const slice = async ({
  config,
  project,
  region,
  env,
  procedures,
  parent,
  billingAccount,
  account,
  read,
  shown,
}) => {
  const report = table({ project, read, shown });
  // The things are under the names setup gives them: it is refused a
  // config.yaml that gives them others.
  const known = {
    ...fixed({ project, region }),
    env,
    account,
    number: config.vendors.cloud.gcp.computeUrlIds?.[env],
    parent,
    billingAccount,
    loadBalancer: !!procedures[0].run.loadBalancer,
  };
  const { authority, ...resources } = baseline.rows;
  const rows = { ...resources, ...standing.rows };
  const services = await read(resources.apis.read(known));
  const on = (name) =>
    services.value?.some?.((service) => service?.config?.name == name);
  // With what the project's own reads say of it.
  const facts = {
    ...known,
    projectNumber: (await read(resources.project.read(known))).value
      ?.projectNumber,
    projectPolicy: (await read(authority.read(known))).value,
  };
  // A row that needs an API is read only once the project is known to have
  // it on. Until then the thing is taken to be still to make, and is read
  // when the project is looked at again with its APIs on. What is held on
  // a thing waits for the same API as the thing.
  for (const row of Object.values(rows)) {
    const needs = row.needs ?? rows[row.of]?.needs;
    if (!needs || on(needs) || (services.value && row.of))
      await told(report, row, facts);
    else if (services.value)
      report.say(
        row.capability,
        row.what(facts),
        "MISSING",
        `not read: ${needs} is not enabled`,
        undefined,
        row.absent,
        row.id,
      );
    else
      report.say(
        row.capability,
        row.what(facts),
        "UNKNOWN",
        "not read: the project's APIs could not be read",
        undefined,
        undefined,
        row.id,
      );
  }
  // Google's own accounts, of which setup makes and changes none. One that
  // is not made yet is nothing to it, and has no row. One that is there
  // without its role holds everything back.
  if (facts.projectNumber != null && facts.projectPolicy)
    for (const name of new Set(
      procedures.flatMap(({ procedure }) => agentsOf(procedure)),
    )) {
      const agent = standing.agents[name];
      const [status = "READY", detail] =
        agent.decide(facts.projectPolicy, facts) ?? [];
      if (status != "EXTERNAL")
        report.say(
          agent.capability,
          agent.what(),
          status,
          detail,
          undefined,
          undefined,
          agent.id,
        );
    }
  const planned = Object.keys(changes).filter((id) =>
    report.rows.some((row) => row.actions?.includes(id)),
  );
  // Asked of the operator only when there is something of theirs to
  // change: the baseline's roles for the baseline's actions, and the
  // others for the others.
  const changing = ({ actions }) =>
    planned.some((id) => Object.hasOwn(actions, id));
  await told(report, authority, { ...facts, changing: changing(baseline) });
  await told(report, standing.authority, {
    ...facts,
    changing: changing(standing),
  });
  const blocking = report.rows.filter(
    ({ status, actions }) => status != "READY" && !actions,
  );
  return {
    rows: report.rows,
    actions: blocking.length ? [] : planned,
    // The same, whether or not anything holds them back.
    planned,
    blocking,
    // The project's own number, as it was read.
    number: facts.projectNumber,
  };
};

//   0  nothing to change, and every row READY
//   1  there is something to change, or something MISSING or in DRIFT that
//      setup does not change
//   2  nothing is, but a read proved nothing (UNKNOWN)
// What holds setup back decides before what it would change does: a read
// that proved nothing is not hidden by a row that is only waiting.
export const code = ({ actions, blocking }) =>
  blocking.length ? exitCode(blocking) : actions.length ? 1 : 0;

// The plan as text: the rows, then what would be done, each command as it
// would be run but for the account and the two identities, whose addresses
// are never shown.
export const planned = ({ rows, actions, blocking, number }, how) =>
  [
    ...lines(rows),
    "",
    ...(blocking.length
      ? [
          `Nothing is changed while these are not READY: ${blocking
            .map(({ what }) => what)
            .join(", ")}.`,
        ]
      : !actions.length
        ? ["No changes."]
        : [
            "Plan:",
            ...actions.flatMap((id, index) => [
              `  ${index + 1}. ${changes[id].does}`,
              `     ${changes[id].argv ? how.shown(id) : `${how.path}: ${number}`}`,
            ]),
            "",
            `Nothing was changed. To make these changes: --apply --adopt ${how.project}`,
          ]),
  ].join("\n");

// What was done, and the rows as they were read afterwards.
export const changed = (applied, { rows, actions, blocking }) =>
  [
    "Changed:",
    ...applied.map(
      ({ id, failed, skipped, already }) =>
        `  ${(failed ? "failed" : skipped ? "not run" : already ? "already" : "done").padEnd(7)}  ${changes[id].does}${failed ? `: ${failed}` : ""}`,
    ),
    "",
    ...lines(rows),
    "",
    actions.length || blocking.length
      ? "Not every row is READY: plan again to see what is left."
      : "Every row is READY.",
  ].join("\n");
