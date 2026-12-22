import deps from "./deps.js";

const keyFn = ({ consumer, rule, operation, step }) => {
  // Derived here, never taken from the caller.
  try {
    deps.stepKey({ consumer, rule, operation, step });
  } catch (error) {
    throw deps.badRequestError.message(error.message);
  }
  return (ordinal) =>
    deps.stepKey({ consumer, rule, operation, step, ordinal });
};

const findFn = (findEventsFn) => async (key) => {
  const [event] = await findEventsFn({ query: { "headers.idempotency": key } });
  return event;
};

// The events a step has written, in order. Empty when it has not run.
export const read =
  ({ findEventsFn }) =>
  async (req, res) => {
    const key = keyFn(req.query);
    const find = findFn(findEventsFn);
    const events = [];
    for (let event; (event = await find(key(events.length)));)
      events.push(event);
    res.send({ events });
  };

// Writes a step's events in one transaction, or answers the events the step
// already wrote. The same step asked to write something else is refused.
export default ({
    findEventsFn,
    createTransactionFn,
    saveEventsFn,
    reserveRootCountsFn,
    normalizeTransactionFn,
    normalizePayloadFn,
    publishPendingFn,
    onEventsCommittedFn,
  }) =>
  async (req, res) => {
    const { eventData, tx } = req.body;
    if (!Array.isArray(eventData) || !eventData.length)
      throw deps.badRequestError.message("A step writes at least one event.");

    const key = keyFn(req.body);
    const find = findFn(findEventsFn);

    const keyed = eventData.map(({ event, number }, ordinal) => ({
      event: {
        ...event,
        headers: { ...event.headers, idempotency: key(ordinal) },
      },
      ...(number != undefined && { number }),
    }));

    const intents = await Promise.all(
      keyed.map(async ({ event, number }) => ({
        root: event.headers.root,
        action: event.headers.action,
        domain: event.headers.domain,
        service: event.headers.service,
        network: event.headers.network,
        version: event.headers.version,
        gaHash: undefined,
        grHash: undefined,
        ...deps.hashContent({
          ...event,
          payload: await deps.castPayload(event, normalizePayloadFn),
        }),
        ...(number != undefined && { number }),
      })),
    );

    const stored = async () => {
      // One past the end too: a step that wrote more before is another step.
      let events = await Promise.all(
        [...keyed.keys(), keyed.length].map((ordinal) => find(key(ordinal))),
      );
      // Each event is read on its own, so a step committed between the reads
      // shows in part. A step is written whole: once any of it is seen, the
      // ones not seen are read again and that answer is final.
      if (events.some(Boolean))
        events = await Promise.all(
          events.map((event, ordinal) => event || find(key(ordinal))),
        );
      const extra = events.pop();
      if (!extra && !events.some(Boolean)) return;
      // A step is written whole, so a different count is a different step.
      const same =
        !extra &&
        events.every(Boolean) &&
        events.every(({ headers }, index) =>
          Object.entries(intents[index]).every(
            ([name, value]) => headers[name] === value,
          ),
        );
      if (!same)
        throw deps.conflictError.message(
          "This step already wrote something else.",
          { info: { step: req.body.step } },
        );
      return events;
    };

    let events = await stored();
    const outcome = events ? deps.DUPLICATE : deps.COMMITTED;

    if (!events) {
      try {
        ({ events } = await createTransactionFn(
          deps.postTransaction({
            normalizeTransactionFn,
            ...(normalizePayloadFn && { normalizePayloadFn }),
            eventData: keyed,
            tx,
            saveEventsFn,
            reserveRootCountsFn,
          }),
        ));
      } catch (error) {
        // Another writer of this step may have won; then its events are the answer.
        if (error.statusCode != 412) throw error;
        events = await stored();
        if (!events) throw error;
        return res.send({ outcome: deps.DUPLICATE, events });
      }
      if (process.env.NODE_ENV != "local") await publishPendingFn();
      if (onEventsCommittedFn && events?.length)
        await onEventsCommittedFn(events);
    }

    res.send({ outcome, events });
  };
