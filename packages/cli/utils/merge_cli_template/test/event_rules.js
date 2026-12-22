import assert from "node:assert/strict";
import eventRules, {
  checkCommandEvents,
  delivery,
  eventStores,
} from "../src/event_rules.js";

const events = [
  { domain: "challenge", service: "core", actions: ["issue", "answer"] },
  { domain: "scene", service: "core", actions: ["register"] },
];
const procedures = [
  {
    procedure: "event-store",
    domain: "challenge",
    service: "core",
    actions: ["issue", "answer", "complete"],
  },
  {
    procedure: "event-store",
    domain: "scene",
    service: "core",
    actions: ["register"],
  },
  // Not a store, whatever it is called.
  { procedure: "command", name: "x", domain: "group", service: "core" },
];
const check = (config, given = {}) =>
  checkCommandEvents({
    config: { procedure: "command", ...config },
    eventStore: "postgres",
    timeout: "120s",
    proceduresFn: () => procedures,
    ...given,
  });
const refuses = (config, message, given) =>
  assert.throws(() => check(config, given), { message });

describe("The events a procedure runs on", () => {
  it("come to one rule per action, named as its topic, in the order written", () => {
    const rules = [
      {
        id: "issue.challenge.core",
        action: "issue",
        domain: "challenge",
        service: "core",
      },
      {
        id: "answer.challenge.core",
        action: "answer",
        domain: "challenge",
        service: "core",
      },
      {
        id: "register.scene.core",
        action: "register",
        domain: "scene",
        service: "core",
      },
    ];
    assert.deepEqual(eventRules(events), rules);
    assert.deepEqual(eventRules(structuredClone(events)), rules);
    assert.deepEqual(eventRules(), []);
    assert.deepEqual(eventStores(events), [
      { domain: "challenge", service: "core", procedure: "event-store" },
      { domain: "scene", service: "core", procedure: "event-store" },
    ]);
    assert.deepEqual(eventStores(), []);
  });

  it("are taken for a command as a projection writes them, and not needed", () => {
    check({ events });
    // Without events the workspace is not even read.
    check({}, { proceduresFn: () => assert.fail() });
  });

  it("are refused for a command when a member is unknown, missing or empty", () => {
    const [entry] = events;
    for (const written of [[], null, entry])
      refuses(
        { events: written },
        "events must be a list that holds at least one entry.",
      );
    refuses({ events: ["issue"] }, "events[0] must be a map.");
    refuses(
      { events: [{ ...entry, id: "send" }] },
      "events[0].id is not read: an entry holds domain, service, actions, signal.",
    );
    refuses(
      { events: [entry, { ...entry, payload: "/delivery" }] },
      "events[1].payload is not read: an entry holds domain, service, actions, signal.",
    );
    for (const member of ["domain", "service"])
      refuses(
        { events: [{ ...entry, [member]: undefined }] },
        `events[0].${member} is missing.`,
      );
    for (const actions of [undefined, [], "issue"])
      refuses(
        { events: [{ ...entry, actions }] },
        "events[0].actions must hold at least one action.",
      );
    refuses(
      { events: [{ ...entry, actions: ["issue", ""] }] },
      "events[0].actions[1] must be an action's name.",
    );
    // An id is made from the events, never written.
    refuses(
      { events, rules: [{ id: "send" }] },
      "rules is not read: the build writes it from events.",
    );
  });

  it("are refused for a command when one is stated twice", () => {
    const [entry] = events;
    refuses(
      { events: [{ ...entry, actions: ["issue", "issue"] }] },
      "events[0].actions[1] is stated twice: issue.challenge.core. A command runs once for an event.",
    );
    refuses(
      { events: [entry, { ...entry, actions: ["answer"] }] },
      "events[1].actions[0] is stated twice: answer.challenge.core. A command runs once for an event.",
    );
  });

  it("are refused for a command when nothing publishes them", () => {
    refuses(
      { events: [{ domain: "group", service: "core", actions: ["add"] }] },
      "events[0] names an event store that is not in this workspace: group.core.",
    );
    refuses(
      {
        events: [{ domain: "scene", service: "core", actions: ["delete"] }],
      },
      "events[0].actions[0] is not an action of the scene.core event store: delete.",
    );
  });

  it("are refused for a command when the event stores are not PostgreSQL", () => {
    for (const eventStore of ["mongodb", undefined])
      refuses(
        { events },
        "A command runs on events only when the event stores are PostgreSQL: set defaults.eventStore to postgres in config.yaml.",
        { eventStore },
      );
    // Without events the store is not this check's concern.
    check({}, { eventStore: "mongodb" });
  });

  it("are refused for a command given longer than Pub/Sub waits for a push", () => {
    assert.equal(delivery.ackDeadline, 600);
    for (const timeout of [600, "600", "600s", "10m", "9m59s", "0h10m", 1])
      check({ events }, { timeout });
    for (const timeout of [
      601,
      "601s",
      "11m",
      "10m1s",
      "1h",
      "900",
      // Not a time the check can read, so not one it can pass.
      "",
      undefined,
      "ten minutes",
      "600 s",
    ])
      refuses(
        { events },
        `A command that runs on events is given at most 600 seconds, the longest Pub/Sub waits for a push: its timeout is ${timeout}.`,
        { timeout },
      );
    check({}, { timeout: "1h" });
  });
});
