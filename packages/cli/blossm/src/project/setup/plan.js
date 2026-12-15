import {
  agentsOf,
  baseline,
  changesFor,
  dnsAndKeys,
  fixed,
  postgres,
  networkSlice,
  RETAINED,
  retained,
  satelliteAttachment,
  standing,
} from "@blossm/gcp-project-contract";

import { exitCode, lines } from "../check/index.js";
import { table, told, toldOnce } from "../check/rows.js";

// What `blossm project setup` finds and what it would do about it: the rows
// of the project contract's baseline, then of what every project holds
// after it, then of what one that keeps a store in PostgreSQL holds for
// it, then of the zone and the signing keys its procedures share, then,
// only where whoever runs it names the core's project, of what a network
// built around another's core holds in that core's repository, and nothing
// more, read as `blossm project check` reads them.

// The rows, the actions that would make the MISSING ones READY, and the rows
// that hold every action back. An action is planned only for a row the
// contract says it mends. Any other row that is MISSING, in DRIFT or
// UNKNOWN is not setup's to change, and while there is one nothing is. A
// row of PostgreSQL's that waits on a person, the logins made in SQL and
// the passwords they are given once they are, holds nothing else back.
//
// `stores` are the kinds of store config.yaml keeps in PostgreSQL, and
// `choices` what it chooses for the instance. `making` is whether this run
// makes the instance: one it makes is held to those choices, and one that
// was there is adopted as it is. `confirmed` is whether
// whoever runs this says the logins are made, and `flow` how far this run
// has got with each store's password. `shared` is the zone and the signing
// keys the procedures share, as config.yaml and they say them, and
// `satellite` what the network leans on in its core, where whoever runs
// this named the core's project.
// The rows that hold every action back: those that are not READY and that
// no action of setup's mends, but for a row of PostgreSQL's that waits on a
// person.
// Nor does a row of the service network's that only says what an off
// switch has left, whatever it says, or one of its that waits on what only
// a running service shows: `lenient` is those, as `leniency` gives them.
export const blockingOf = (rows, lenient = {}) =>
  rows.filter(
    ({ id, status, actions }) =>
      status != "READY" &&
      !actions &&
      !(status == "EXTERNAL" && Object.hasOwn(postgres.rows, `${id}`)) &&
      !lenient.audits?.includes(id) &&
      !(status == "EXTERNAL" && lenient.waits?.includes(id)),
  );
const leniency = ({ audits, waits }) => ({ audits, waits });

export const slice = async ({
  config,
  project,
  region,
  env,
  procedures,
  parent,
  billingAccount,
  account,
  stores = [],
  shared,
  satellite,
  networking,
  subnetRange,
  choices,
  making,
  confirmed,
  flow,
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
    choices,
    making,
    confirmed,
    flow,
    subnetRange,
  };
  const { authority, ...resources } = baseline.rows;
  const network = networkSlice(networking);
  const kept = stores.length
    ? Object.values(postgres.rows).filter(
        ({ store }) => !store || stores.includes(store),
      )
    : [];
  // What setup sees to, in the order it sees to it: each with its rows,
  // its actions and the row that asks for what its changes are made with.
  const descriptors = [
    { ...baseline, rows: resources },
    standing,
    ...(kept.length ? [{ ...postgres, rows: kept }] : []),
    // Only where the procedures share a zone or a key.
    ...[dnsAndKeys(shared)].filter(({ rows }) => Object.keys(rows).length),
    // Only where config.yaml has the switches of the service network.
    ...(networking ? [network] : []),
    // Last, and only where the core's project was named: the one role
    // given in another project. The key the core gives is not setup's.
    ...(satellite ? [satelliteAttachment(satellite)] : []),
  ];
  const changes = changesFor(shared, satellite, networking);
  const rows = descriptors.flatMap(({ rows }) => Object.values(rows));
  const services = await read(resources.apis.read(known));
  // With what the project's own reads say of it.
  const facts = {
    ...known,
    projectNumber: (await read(resources.project.read(known))).value
      ?.projectNumber,
    projectPolicy: (await read(authority.read(known))).value,
  };
  // Each read only once the project is known to have its API on, and not
  // at all while what is on is not known.
  for (const row of rows)
    await toldOnce(
      report,
      row,
      facts,
      services,
      "not read: the project's APIs could not be read",
    );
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
  // change: the baseline's roles for the baseline's actions, and each
  // other's for its own.
  for (const { actions, authority: asks = authority } of descriptors)
    await told(report, asks, {
      ...facts,
      changing: planned.some((id) => Object.hasOwn(actions, id)),
      planned,
    });
  const lenient = leniency(network);
  const blocking = blockingOf(report.rows, lenient);
  return {
    rows: report.rows,
    lenient,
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
//   3  nothing is left but what a person does: the logins, made in SQL
// What holds setup back decides before what it would change does: a read
// that proved nothing is not hidden by a row that is only waiting.
export const code = ({ rows = [], actions, blocking }) =>
  blocking.length
    ? exitCode(blocking)
    : actions.length
      ? 1
      : // A row that holds nothing back and proves nothing is still said.
        rows.some(({ status }) => status == "UNKNOWN")
        ? 2
        : rows.some(({ status }) => status == "EXTERNAL")
          ? 3
          : 0;

// The one row of an instance, read alone and afresh: what setup waits on
// while an instance is made. `row` is the row a wait is of: the Cloud SQL
// instance's, or the Redis instance's.
export const instance = async ({
  row,
  project,
  region,
  number,
  networking,
  choices,
  making,
  read,
  shown,
}) => {
  const report = table({ project, read, shown });
  await told(
    report,
    { ...postgres.rows, ...networkSlice(networking).rows }[row],
    {
      ...fixed({ project, region }),
      projectNumber: number,
      choices,
      making,
    },
  );
  return report.rows[0];
};

// What was found, with one row as it was last read alone: what holds
// setup back is worked out again, and nothing else is read.
export const holding = (found, row) => {
  const rows = found.rows.map((old) => (old.id == row.id ? row : old));
  const blocking = blockingOf(rows, found.lenient);
  return {
    ...found,
    rows,
    blocking,
    actions: blocking.length ? [] : found.planned,
  };
};

// What is said when only the logins are left: the SQL a person runs for
// each store that is not yet paired, the query that says each login is as
// it is to be, and how setup is then told. No password is in any of it.
const handoff = ({ rows }, { project, region, stores }) => {
  if (
    !rows.some(
      ({ id, status }) =>
        status == "EXTERNAL" && stores.some((store) => id == `${store}Login`),
    )
  )
    return [];
  const facts = fixed({ project, region });
  const paired = (store) =>
    rows.find(({ id }) => id == `${store}Password`)?.status == "READY";
  return [
    "",
    `Left to a person: the database logins. Setup makes none and reads none. For each database below, connect to it on ${facts.sql.instance} as an administrator, by a way of your own.`,
    "",
    "What this SQL does, and all it does: it makes each login with no password and none of a superuser's attributes, takes PUBLIC's privileges from that login's own database, and gives the login CONNECT and CREATE there. It does not close any other database on the instance to the login: PostgreSQL lets every login connect to, and make temporary tables in, each database PUBLIC still holds those on, `postgres` among them. Take those from PUBLIC yourself if the instance is to keep them apart.",
    ...stores.flatMap((store) => {
      const { database, create, verify } = postgres.handoff(store, facts);
      return [
        ...(paired(store)
          ? []
          : ["", `-- Connected to ${database}, run once:`, create]),
        "",
        `-- Connected to ${database}, this must answer one row with every value true:`,
        verify,
      ];
    }),
    "",
    `Only once ${stores.every(paired) ? "every query" : "each block has succeeded and every query"} answers true throughout, run setup again with: --confirm-sql-roles=${facts.sql.instance}`,
  ];
};

// The plan as text: the rows, then what would be done, each command as it
// would be run but for the account and the two identities, whose addresses
// are never shown. An instance that would be made is shown first, as
// what it will be billed for.
export const planned = (found, how) => {
  const { rows, actions, blocking, number } = found;
  const { changes } = how;
  const line = (id) =>
    ({
      "write-number": () => `${how.path}: ${number}`,
      wait: () =>
        "reads it again every 10 seconds, for 60 minutes at most in one run",
    })[changes[id].kind]?.() ?? how.shown(id);
  return [
    ...lines(rows),
    "",
    ...(blocking.length
      ? [
          `Nothing is changed while these are not READY: ${blocking
            .map(({ what }) => what)
            .join(", ")}.`,
        ]
      : !actions.length
        ? ["No changes.", ...(code(found) == 3 ? handoff(found, how) : [])]
        : [
            ...(how.panel.length ? [...how.panel, ""] : []),
            "Plan:",
            ...actions.flatMap((id, index) => [
              `  ${index + 1}. ${changes[id].does}`,
              `     ${line(id)}`,
            ]),
            "",
            `Nothing was changed. To make these changes: --apply --adopt ${how.project}${how.attaching ? " --adopt-core <core-project>" : ""}${how.ranging ? " --service-subnet-range=<an unused private range of /26 or larger>" : ""}`,
          ]),
    ...(retained(rows, how.networking) ? ["", RETAINED] : []),
  ].join("\n");
};

// What is said where an instance, or another billed thing, that would be
// made was not accepted.
export const declined = ({ rows }, accepting, thing = "the instance") =>
  [
    ...lines(rows),
    "",
    `Nothing was changed: ${thing} was not accepted. It is accepted at a terminal, by typing exactly: ${accepting}`,
  ].join("\n");

// What is said where the range of the service subnet was given and no
// subnet is to be made, or one is to be made and no range was given.
export const unranged = ({ rows }, given) =>
  [
    ...lines(rows),
    "",
    given
      ? "Nothing was changed: --service-subnet-range is given only when the service subnet is to be made, and it is not."
      : "Nothing was changed: the service subnet is to be made, and its range is yours to choose. Give one that nothing in the project uses: --service-subnet-range=<a private range of /26 or larger>",
  ].join("\n");

// What is said where setup was told to stop before it did anything.
const STOPPED = "Stopped: it was told to stop, and did nothing further.";
export const stopped = ({ rows }) => [...lines(rows), "", STOPPED].join("\n");

// What was done, and the rows as they were read afterwards. `halted` is
// whether it was told to stop before it had done it all.
export const changed = (applied, found, how, halted) =>
  [
    "Changed:",
    ...applied.map(
      ({ id, failed, skipped, already }) =>
        `  ${(failed ? "failed" : skipped ? "not run" : already ? "already" : "done").padEnd(7)}  ${how.changes[id].does}${failed ? `: ${failed}` : ""}`,
    ),
    "",
    ...lines(found.rows),
    "",
    ...(found.actions.length || found.blocking.length
      ? ["Not every row is READY: plan again to see what is left."]
      : ({
          // A row that holds nothing back and could not be read.
          2: ["Not every row is READY: some could not be read, as said above."],
          3: ["Every row setup sees to is READY.", ...handoff(found, how)],
        }[code(found)] ?? ["Every row is READY."])),
    ...(retained(found.rows, how.networking) ? ["", RETAINED] : []),
    ...(halted ? ["", STOPPED] : []),
  ].join("\n");
