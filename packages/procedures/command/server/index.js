import deps from "./deps.js";

export default async ({
  version,
  mainFn,
  validateFn,
  normalizeFn,
  commandFn,
  aggregateFn,
  queryAggregatesFn,
  readFactFn,
  streamFactFn,
  addFn,
  fillFn,
  countFn,
  contexts,
  requiresRoot,
  // Work this command does because an event was saved: each rule is
  // { id, action, domain, service }, and the three functions reach event
  // stores for an exact event and for named steps.
  rules,
  store = true,
  eventFn,
  readStepFn,
  commitStepFn,
} = {}) => {
  const runEventFn =
    rules?.length &&
    deps.run({
      mainFn,
      rules,
      store,
      readStepFn,
      commitStepFn,
      aggregateFn,
      queryAggregatesFn,
      readFactFn,
      streamFactFn,
      countFn,
      commandFn,
    });
  const server = runEventFn
    ? deps.server().post(deps.event({ rules, eventFn, runFn: runEventFn }), {
        path: "/_events/:rule",
      })
    : deps.server();
  return server
    .post(
      deps.post({
        version,
        mainFn,
        aggregateFn,
        commandFn,
        queryAggregatesFn,
        readFactFn,
        streamFactFn,
        addFn,
        ...(fillFn && { fillFn }),
        ...(validateFn && { validateFn }),
        ...(normalizeFn && { normalizeFn }),
        ...(countFn && { countFn }),
        ...(contexts && { contexts }),
        ...(requiresRoot && { requiresRoot }),
        ...(runEventFn && { eventFn, runEventFn }),
      }),
    )
    .listen();
};
