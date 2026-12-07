// The events a procedure declares it runs on, as `events` in blossm.yaml:
// `[{ domain, service, actions }]`. This is the one home for what that block
// comes to.

// One rule per action. Its id is the name of the topic the event store
// publishes that action to, so no two rules of one procedure share an id.
export default (events = []) =>
  events.flatMap(({ domain, service, actions }) =>
    actions.map((action) => ({
      id: `${action}.${domain}.${service}`,
      action,
      domain,
      service,
    })),
  );

// The event store each entry names.
export const eventStores = (events = []) =>
  events.map((store) => ({
    domain: store.domain,
    service: store.service,
    procedure: "event-store",
  }));
