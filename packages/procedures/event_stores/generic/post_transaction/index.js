import deps from "./deps.js";

const SYSTEM_ACTIONS = new Set(["step-artifact", "step-wait"]);

// The payload as it will be hashed and stored: an absent one is empty, any
// other is kept or cast by the adapter. A normalizer gets its own copy.
// Reserved workflow system events bypass Mongoose strict schema stripping.
export const castPayload = async (
  { payload = {}, headers } = {},
  normalizePayloadFn,
) =>
  normalizePayloadFn && !SYSTEM_ACTIONS.has(headers?.action)
    ? normalizePayloadFn(structuredClone(payload))
    : payload;

// What an event says, apart from when and by whom it was written.
export const hashContent = ({
  payload,
  context = {},
  groupsAdded,
  groupsRemoved,
}) => ({
  pHash: deps.hash(payload).create(),
  cHash: deps.hash(context).create(),
  ...(groupsAdded && { gaHash: deps.hash(groupsAdded).create() }),
  ...(groupsRemoved && { grHash: deps.hash(groupsRemoved).create() }),
});

export default ({
    // eventData is { event, number }, where `number` is the only acceptable number for this event.
    eventData,
    saveEventsFn,
    normalizeTransactionFn,
    // Optional adapter casting; the returned payload is hashed and persisted as is.
    normalizePayloadFn,
    reserveRootCountsFn,
    tx: { path: txPath = [], claims: txClaims, id: txId, callerHmac } = {},
  }) =>
  async (transaction) => {
    const tx = await normalizeTransactionFn({
      ...(txClaims && { claims: txClaims }),
      ...(txId && { id: txId }),
      // Kept whenever it was sent, so the schema refuses one that is not a
      // caller's name instead of the event being stored as if unnamed.
      ...(callerHmac !== undefined && { callerHmac }),
      path: txPath,
    });

    // This function reruns after a known transaction abort, so a normalizer gets
    // its own copy of the JSON payload: mutating it cannot alter the submission
    // or a later attempt. Without a normalizer the submitted payload is kept.
    const payloads = await Promise.all(
      eventData.map(({ event }) => castPayload(event, normalizePayloadFn)),
    );

    const eventRootCounts = eventData.reduce((result, { event }) => {
      if (result[event.headers.root] == undefined)
        result[event.headers.root] = 0;
      result[event.headers.root]++;
      return result;
    }, {});

    const eventNumberOffsets = {};

    const updatedCountObjects = [];
    for (const root of Object.keys(eventRootCounts).sort()) {
      updatedCountObjects.push(
        await reserveRootCountsFn({
          root,
          amount: eventRootCounts[root],
          ...(transaction && { transaction }),
        }),
      );
    }

    const currentEventCounts = updatedCountObjects.reduce(
      (result, countObject) => {
        result[countObject.root] =
          countObject.value - eventRootCounts[countObject.root];
        return result;
      },
      {},
    );

    const normalizedEvents = [];
    // The same events, in the order they were submitted.
    const submitted = [];

    const eventDataByRoot = {};
    for (const [index, { event, number }] of eventData.entries()) {
      if (eventDataByRoot[event.headers.root] == undefined)
        eventDataByRoot[event.headers.root] = [];
      eventDataByRoot[event.headers.root].push({
        event,
        number,
        payload: payloads[index],
        index,
      });
    }
    await Promise.all(
      Object.keys(eventDataByRoot).map(async (key) => {
        await Promise.all(
          eventDataByRoot[key].map(
            async ({ event, number, payload, index }) => {
              if (!eventNumberOffsets[event.headers.root])
                eventNumberOffsets[event.headers.root] = 0;

              if (
                event.headers.domain != process.env.DOMAIN ||
                event.headers.service != process.env.SERVICE ||
                event.headers.network != process.env.NETWORK
              )
                throw deps.badRequestError.message(
                  "This event store can't accept this event.",
                  {
                    info: {
                      expected: {
                        domain: process.env.DOMAIN,
                        service: process.env.SERVICE,
                        network: process.env.NETWORK,
                      },
                      actual: {
                        domain: event.headers.domain,
                        service: event.headers.service,
                        network: event.headers.network,
                      },
                    },
                  },
                );

              const allottedNumber =
                currentEventCounts[event.headers.root] +
                eventNumberOffsets[event.headers.root];

              if (number != undefined && number != allottedNumber)
                throw deps.preconditionFailedError.message(
                  "Event number incorrect.",
                  {
                    // The number the request required, and the number this
                    // event would have been given.
                    info: { expected: number, actual: allottedNumber },
                  },
                );

              eventNumberOffsets[event.headers.root]++;

              const context = event.context || {};
              const groupsAdded = event.groupsAdded;
              const groupsRemoved = event.groupsRemoved;
              const contentHashes = hashContent({
                payload,
                context,
                groupsAdded,
                groupsRemoved,
              });
              const hashedTx = deps.hash(tx).create();

              const headers = {
                root: event.headers.root,
                action: event.headers.action,
                domain: event.headers.domain,
                service: event.headers.service,
                network: event.headers.network,
                topic: event.headers.topic,
                version: event.headers.version,
                created: event.headers.created,
                idempotency: event.headers.idempotency,
                committed: deps.dateString(),
                nonce: `${event.headers.root}_${allottedNumber}`,
                number: allottedNumber,
                ...contentHashes,
                tHash: hashedTx,
              };

              const hash = deps.hash(headers).create();

              const normalizedEvent = {
                hash,
                headers,
                payload,
                context,
                ...(groupsAdded && { groupsAdded }),
                ...(groupsRemoved && { groupsRemoved }),
                tx,
              };
              normalizedEvents.push(normalizedEvent);
              submitted[index] = normalizedEvent;
            },
          ),
        );
      }),
    );

    await saveEventsFn({
      events: normalizedEvents,
      ...(transaction && { transaction }),
    });

    return {
      events: submitted,
      receipt: normalizedEvents.map((e) => ({
        topic: e.headers.topic,
        created: e.headers.created,
        action: e.headers.action,
        root: e.headers.root,
      })),
    };
  };
