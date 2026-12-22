// The events a procedure declares it runs on, as `events` in blossm.yaml:
// `[{ domain, service, actions }]`. This is the one home for what that block
// comes to.

// One rule per action. Its id is the name of the topic the event store
// publishes that action to, so no two rules of one procedure share an id.
export default (events = []) =>
  events.flatMap(({ domain, service, actions, signal }) =>
    actions.map((action) => ({
      id: `${action}.${domain}.${service}`,
      action,
      domain,
      service,
      ...(signal === true && { signal: true }),
    })),
  );

// The event store each entry names.
export const eventStores = (events = []) =>
  events.map((store) => ({
    domain: store.domain,
    service: store.service,
    procedure: "event-store",
  }));

// How Pub/Sub delivers an event's notice to a command or a projection, in
// seconds and attempts. A push may run for as long as the acknowledgement
// deadline, the longest Pub/Sub allows, so a command that runs on events may
// not be given longer than that. A notice that keeps failing is sent again
// after 10 seconds at first and 600 at most, and after 20 attempts is moved
// to the project's dead-letter topic.
export const delivery = {
  ackDeadline: 600,
  retry: { min: 10, max: 600 },
  maxDeliveryAttempts: 20,
};

// The one topic and pull subscription per project that hold the notices no
// procedure could finish. Both have this name.
export const deadLetters = "event-dead-letters";

// A Cloud Run timeout as seconds: a number, or hours, minutes and seconds
// written as `1h`, `10m`, `600s` or together.
export const seconds = (timeout) => {
  if (/^\d+$/.test(`${timeout}`)) return Number(timeout);
  const parts = /^(?=.)(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(timeout);
  if (!parts) return NaN;
  const [, h = 0, m = 0, s = 0] = parts;
  return h * 3600 + m * 60 + Number(s);
};

const text = (value) => typeof value == "string" && value != "";
const members = ["domain", "service", "actions", "signal"];

// Throws for a command whose `events` the build could not deliver. Called
// before the build writes anything. `proceduresFn` gives the workspace's
// procedure configurations, `eventStore` is the kind of store its event
// stores are kept in, and `timeout` what the command's service will be given.
export const checkCommandEvents = ({
  config,
  eventStore,
  timeout,
  proceduresFn,
}) => {
  if ("rules" in config)
    throw new Error("rules is not read: the build writes it from events.");
  if (!("events" in config)) return;
  const { events } = config;
  // Written empty or blank it would run the command for nothing.
  if (!Array.isArray(events) || !events.length)
    throw new Error("events must be a list that holds at least one entry.");
  const procedures = proceduresFn();
  const seen = new Set();
  events.forEach((entry, i) => {
    const at = `events[${i}]`;
    if (entry === null || typeof entry != "object" || Array.isArray(entry))
      throw new Error(`${at} must be a map.`);
    for (const key in entry)
      if (!members.includes(key))
        throw new Error(
          `${at}.${key} is not read: an entry holds ${members.join(", ")}.`,
        );
    for (const key of ["domain", "service"])
      if (!text(entry[key])) throw new Error(`${at}.${key} is missing.`);
    if (entry.signal !== undefined && typeof entry.signal != "boolean")
      throw new Error(`${at}.signal must be true or false.`);
    if (!Array.isArray(entry.actions) || !entry.actions.length)
      throw new Error(`${at}.actions must hold at least one action.`);
    const store = procedures.find(
      (procedure) =>
        procedure.procedure == "event-store" &&
        procedure.domain == entry.domain &&
        procedure.service == entry.service,
    );
    if (!store)
      throw new Error(
        `${at} names an event store that is not in this workspace: ${entry.domain}.${entry.service}.`,
      );
    entry.actions.forEach((action, j) => {
      if (!text(action))
        throw new Error(`${at}.actions[${j}] must be an action's name.`);
      const id = `${action}.${entry.domain}.${entry.service}`;
      if (seen.has(id))
        throw new Error(
          `${at}.actions[${j}] is stated twice: ${id}. A command runs once for an event.`,
        );
      seen.add(id);
      if (!(store.actions || []).includes(action))
        throw new Error(
          `${at}.actions[${j}] is not an action of the ${entry.domain}.${entry.service} event store: ${action}.`,
        );
    });
  });
  if (eventStore != "postgres")
    throw new Error(
      "A command runs on events only when the event stores are PostgreSQL: set defaults.eventStore to postgres in config.yaml.",
    );
  if (!(seconds(timeout) <= delivery.ackDeadline))
    throw new Error(
      `A command that runs on events is given at most ${delivery.ackDeadline} seconds, the longest Pub/Sub waits for a push: its timeout is ${timeout}.`,
    );
};
