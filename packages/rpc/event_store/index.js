import deps from "./deps.js";

export default ({
  domain,
  service = process.env.SERVICE,
  region = process.env.GCP_REGION,
} = {}) => {
  const add =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
      enqueue: { fn: enqueueFn, wait: enqueueWait } = {},
    } = {}) =>
    ({
      eventData,
      returnOutcomes,
      returnEvents,
      tx: { id: txId, path: txPath, callerHmac } = {},
    }) => {
      return deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .post({
          eventData,
          ...(returnOutcomes && { returnOutcomes: true }),
          ...(returnEvents && { returnEvents: true }),
          ...((claims || txId || txPath || callerHmac !== undefined) && {
            tx: {
              ...(claims && { claims }),
              ...(txPath && { path: txPath }),
              ...(callerHmac !== undefined && { callerHmac }),
              ...(txId && { id: txId }),
            },
          }),
        })
        .in({
          ...(context && { context }),
        })
        .with({
          ...((returnOutcomes || returnEvents) && { includeDelivery: true }),
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
          ...(enqueueFn && {
            enqueueFn: enqueueFn({
              queue: `event-store-${service}-${domain}`,
              ...(enqueueWait && { wait: enqueueWait }),
            }),
          }),
        });
    };

  const aggregate =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    (root, { notFoundThrows } = {}) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .get({
          id: root,
          ...(notFoundThrows != undefined && { notFoundThrows }),
        })
        .in({
          ...(context && { context }),
        })
        .with({
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  const query =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    (queryPairs) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .get({ pairs: JSON.stringify(queryPairs) })
        .in({
          ...(context && { context }),
        })
        .with({
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });
  const aggregateStream =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    (fn, { timestamp, updatedOnOrAfter, parallel, root }) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .stream(fn, {
          ...(timestamp && { timestamp }),
          ...(updatedOnOrAfter && { updatedOnOrAfter }),
          ...(parallel && { parallel }),
          ...(root && { root }),
        })
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/stream-aggregates`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  const rootStream =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    (fn, { parallel, after, limit, order } = {}) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .stream(fn, {
          ...(parallel && { parallel }),
          ...(after != undefined && { after }),
          ...(limit != undefined && { limit }),
          ...(order && { order }),
        })
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/roots`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  const count =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    (root) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .get({ id: root })
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/count`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  // One event exactly as stored: by its hash, or by { root, number }.
  const event =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    (reference) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .get(
          typeof reference == "string"
            ? { id: reference }
            : { root: reference.root, number: reference.number },
        )
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/events`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  const events =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    ({ root, action }) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .get({ root, action })
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/events`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  // What a named step wrote, in order.
  const step =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    ({ consumer, rule, operation, step }) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .get({ consumer, rule, operation, step })
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/steps`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  // Writes a named step's events, or answers what it already wrote. Always
  // sent directly: a queued step would have no answer.
  const commitStep =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    ({
      consumer,
      rule,
      operation,
      step,
      eventData,
      tx: { id: txId, path: txPath, callerHmac } = {},
    }) =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .post({
          consumer,
          rule,
          operation,
          step,
          eventData,
          ...((claims || txId || txPath || callerHmac !== undefined) && {
            tx: {
              ...(claims && { claims }),
              ...(txPath && { path: txPath }),
              ...(callerHmac !== undefined && { callerHmac }),
              ...(txId && { id: txId }),
            },
          }),
        })
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/steps`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
        });

  const createBlock =
    ({
      context,
      claims,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
      enqueue: { fn: enqueueFn, wait: enqueueWait } = {},
    } = {}) =>
    () =>
      deps
        .rpc({
          region,
          operationNameComponents: [domain, service, "event-store"],
        })
        .post()
        .in({
          ...(context && { context }),
        })
        .with({
          path: `/create-block`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(claims && { claims }),
          ...(enqueueFn && {
            enqueueFn: enqueueFn({
              queue: `event-store-${service}-${domain}-create-block`,
              ...(enqueueWait && { wait: enqueueWait }),
            }),
          }),
        });

  return {
    set: ({ context, claims, token, enqueue } = {}) => {
      return {
        add: add({ context, claims, token, enqueue }),
        query: query({ context, claims, token }),
        aggregateStream: aggregateStream({ context, claims, token }),
        rootStream: rootStream({ context, claims, token }),
        count: count({ context, claims, token }),
        aggregate: aggregate({ context, claims, token }),
        createBlock: createBlock({ context, claims, token, enqueue }),
        event: event({ context, claims, token }),
        events: events({ context, claims, token }),
        step: step({ context, claims, token }),
        commitStep: commitStep({ context, claims, token }),
      };
    },
    add: add(),
    aggregate: aggregate(),
    query: query(),
    aggregateStream: aggregateStream(),
    rootStream: rootStream(),
    count: count(),
    createBlock: createBlock(),
    event: event(),
    events: events(),
    step: step(),
    commitStep: commitStep(),
  };
};
