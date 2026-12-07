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
  }) =>
  async (req, res) => {
    if (req.body.returnEvents && !findEventsFn)
      throw deps.badRequestError.message(
        "This event store does not answer stored events.",
      );

    const conflicts = await Promise.all(
      req.body.eventData.map(({ event }) =>
        event.headers.idempotency == undefined
          ? false
          : idempotencyConflictCheckFn(event.headers.idempotency),
      ),
    );
    const seen = new Set();
    const outcomes = [];
    const uniqueEventData = req.body.eventData.filter(({ event }, index) => {
      const { idempotency } = event.headers;
      const duplicate =
        idempotency != undefined && (conflicts[index] || seen.has(idempotency));
      seen.add(idempotency);
      outcomes.push(duplicate ? deps.DUPLICATE : deps.COMMITTED);
      return !duplicate;
    });

    const { events: saved = [] } =
      (await createTransactionFn(
        deps.postTransaction({
          normalizeTransactionFn,
          ...(normalizePayloadFn && { normalizePayloadFn }),
          eventData: uniqueEventData,
          tx: req.body.tx,
          saveEventsFn,
          reserveRootCountsFn,
        }),
      )) || {};

    if (process.env.NODE_ENV != "local") await publishPendingFn();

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
