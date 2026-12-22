import deps from "./deps.js";

export default ({
    saveEventsFn,
    normalizeTransactionFn,
    normalizePayloadFn,
    reserveRootCountsFn,
    publishPendingFn,
    createTransactionFn,
    idempotencyConflictCheckFn,
    findEventsFn,
    onEventsCommittedFn,
  }) =>
  async (req, res) => {
    if (req.body.returnEvents && !findEventsFn)
      throw deps.badRequestError.message(
        "This event store does not answer stored events.",
      );

    for (const item of req.body.eventData) {
      const idempotency = item?.event?.headers?.idempotency;
      if (typeof idempotency !== "string" || !idempotency.trim()) {
        throw deps.badRequestError.message(
          "Each event must include headers.idempotency.",
        );
      }
    }

    const lookup = () =>
      Promise.all(
        req.body.eventData.map(({ event }) =>
          idempotencyConflictCheckFn(event.headers.idempotency),
        ),
      );
    const conflicts = await lookup();
    const seen = new Set();
    const outcomes = [];
    const uniqueEventData = req.body.eventData.filter(({ event }, index) => {
      const { idempotency } = event.headers;
      const duplicate = conflicts[index] || seen.has(idempotency);
      seen.add(idempotency);
      outcomes.push(duplicate ? deps.DUPLICATE : deps.COMMITTED);
      return !duplicate;
    });

    let saved = [];
    if (uniqueEventData.length > 0) {
      try {
        ({ events: saved = [] } =
          (await createTransactionFn(
            deps.postTransaction({
              normalizeTransactionFn,
              ...(normalizePayloadFn && { normalizePayloadFn }),
              eventData: uniqueEventData,
              tx: req.body.tx,
              saveEventsFn,
              reserveRootCountsFn,
            }),
          )) || {});
      } catch (error) {
        // Another writer of the same events may have won after the lookup; then
        // every event is a duplicate. If any is still not stored, the 412 stands.
        if (error.statusCode != 412) throw error;
        if (!(await lookup()).every(Boolean)) throw error;
        outcomes.fill(deps.DUPLICATE);
      }
    }

    if (process.env.NODE_ENV != "local") await publishPendingFn();
    if (onEventsCommittedFn && saved.length) await onEventsCommittedFn(saved);

    if (req.body.returnEvents) {
      // Each event as it is stored: the one just saved, or for a duplicate
      // the one its key already named.
      let next = 0;
      const events = await Promise.all(
        outcomes.map(async (outcome, index) => {
          if (outcome == deps.COMMITTED) return saved[next++];
          const [stored] = await findEventsFn({
            query: {
              "headers.idempotency":
                req.body.eventData[index].event.headers.idempotency,
            },
          });
          return stored;
        }),
      );
      res.send({ outcomes, events });
    } else if (req.body.returnOutcomes) res.send({ outcomes });
    else res.sendStatus(204);
  };
