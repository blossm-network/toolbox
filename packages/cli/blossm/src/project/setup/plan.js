import { baseline, repositoryOf } from "@blossm/gcp-project-contract";

import { exitCode, lines } from "../check/index.js";
import { table, told } from "../check/rows.js";

// What `blossm project setup` finds and what it would do about it: the rows
// of the project contract's baseline and nothing more, read as `blossm
// project check` reads them.

// The rows, the actions that would make the MISSING ones READY, and the rows
// that hold every action back. An action is planned only for a row the
// contract says it mends. Any other row that is not READY, whether MISSING,
// in DRIFT or UNKNOWN, is not setup's to change, and while there is one
// nothing is.
export const slice = async ({
  config,
  project,
  env,
  registry,
  parent,
  billingAccount,
  account,
  read,
  shown,
}) => {
  const report = table({ project, read, shown });
  const facts = {
    project,
    env,
    account,
    number: config.vendors.cloud.gcp.computeUrlIds?.[env],
    parent,
    billingAccount,
    repository: repositoryOf(registry),
  };
  const { authority, ...resources } = baseline.rows;
  // A row that needs an API is read only once the project is known to have
  // it on. Until then the thing is taken to be still to make, and is read
  // when the project is looked at again with its APIs on.
  const services = await read(resources.apis.read(facts));
  for (const row of Object.values(resources))
    if (
      !row.needs ||
      services.value?.some?.((service) => service?.config?.name == row.needs)
    )
      await told(report, row, facts);
    else if (services.value)
      report.say(
        row.capability,
        row.what(facts),
        "MISSING",
        `not read: ${row.needs} is not enabled`,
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
  const planned = Object.keys(baseline.actions).filter((id) =>
    report.rows.some((row) => row.actions?.includes(id)),
  );
  // Asked of the operator only when there is something to change.
  await told(report, authority, { ...facts, changing: planned.length > 0 });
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
    number: (await read(baseline.rows.project.read(facts))).value
      ?.projectNumber,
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
// would be run but for the account, whose address is never shown.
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
              `  ${index + 1}. ${baseline.actions[id].does}`,
              `     ${baseline.actions[id].argv ? how.shown(id) : `${how.path}: ${number}`}`,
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
        `  ${(failed ? "failed" : skipped ? "not run" : already ? "already" : "done").padEnd(7)}  ${baseline.actions[id].does}${failed ? `: ${failed}` : ""}`,
    ),
    "",
    ...lines(rows),
    "",
    actions.length || blocking.length
      ? "Not every row is READY: plan again to see what is left."
      : "Every row is READY.",
  ].join("\n");
