import deps from "./deps.js";

const processEvents = async ({
  events,
  addFn,
  idempotency,
  context,
  claims,
  path,
  tx,
  txId,
  // The index of an event whose stored form is needed: its store is written
  // directly and asked for the events as stored.
  stored,
}) => {
  const eventDataPerStore = {};
  const outcomes = events.map((event) => ({ event, status: deps.UNKNOWN }));
  const indexes = new Map();
  for (const {
    root,
    payload = {},
    correctNumber,
    version = 0,
    action,
    context: contextOverride,
    groupsAdded,
    groupsRemoved,
    domain = process.env.DOMAIN,
    service = process.env.SERVICE,
  } of events) {
    const event = deps.createEvent({
      ...(root && { root }),
      payload,
      version,
      action,
      domain,
      service,
      network: process.env.NETWORK,
      ...(idempotency && {
        idempotency,
      }),
      ...((contextOverride || context) && {
        context: contextOverride || context,
      }),
      ...(groupsAdded && { groupsAdded }),
      ...(groupsRemoved && { groupsRemoved }),
      path,
    });
    const normalizedEventData = {
      event,
      ...(correctNumber != undefined && { number: correctNumber }),
    };
    indexes.set(normalizedEventData, indexes.size);

    eventDataPerStore[service] = eventDataPerStore[service] || {};

    eventDataPerStore[service][domain] = eventDataPerStore[service][domain]
      ? eventDataPerStore[service][domain].concat([normalizedEventData])
      : [normalizedEventData];
  }

  // Stores with an event that must land on a specific number are written first.
  // The rest are only queued once those succeed, so a refused write doesn't
  // leave the command's other events behind.
  const guarded = [];
  const queued = [];
  for (const service in eventDataPerStore) {
    for (const domain in eventDataPerStore[service]) {
      const returnEvents = eventDataPerStore[service][domain].some(
        (normalizedEvent) => indexes.get(normalizedEvent) === stored,
      );
      const async =
        !returnEvents &&
        !eventDataPerStore[service][domain].some(
          (normalizedEvent) => normalizedEvent.number != undefined,
        );
      (async ? queued : guarded).push(() =>
        Promise.resolve(
          addFn({
            domain,
            service,
            ...(context && { context }),
            ...(claims && { claims }),
            eventData: eventDataPerStore[service][domain],
            returnOutcomes: true,
            ...(returnEvents && { returnEvents: true }),
            async,
            tx: {
              ...(tx?.callerHmac !== undefined && {
                callerHmac: tx.callerHmac,
              }),
              id: txId,
              path,
            },
          }),
        ).then((result) => {
          const { body, delivery } = result || {};
          eventDataPerStore[service][domain].forEach((entry, index) => {
            outcomes[indexes.get(entry)].status =
              delivery == deps.DELIVERY_QUEUED
                ? deps.QUEUED
                : body?.outcomes?.[index] || deps.UNKNOWN;
            if (returnEvents && body?.events?.[index])
              outcomes[indexes.get(entry)].stored = body.events[index];
          });
        }),
      );
    }
  }

  await Promise.all(guarded.map((fn) => fn()));
  await Promise.all(queued.map((fn) => fn()));
  return outcomes;
};

export default ({
    mainFn,
    validateFn,
    normalizeFn,
    fillFn,
    aggregateFn,
    commandFn,
    queryAggregatesFn,
    readFactFn,
    streamFactFn,
    countFn,
    addFn,
    contexts,
    requiresRoot,
    streaming,
    eventFn,
    runEventFn,
  }) =>
  async (req, res) => {
    if (
      contexts &&
      (!req.body.context ||
        contexts.filter((c) => req.body.context[c]).length != contexts.length)
    )
      throw deps.forbiddenError.message("This context is forbidden.");

    if (requiresRoot && !req.body.root)
      throw deps.badRequestError.message("A root is required.");

    if (validateFn) {
      await validateFn(req.body.payload, {
        ...(req.body.context && { context: req.body.context }),
      });
    }
    if (fillFn) req.body.payload = await fillFn(req.body.payload);
    if (normalizeFn) req.body.payload = await normalizeFn(req.body.payload);

    const commandId = deps.uuid();
    const txId = (req.body.tx && req.body.tx.id) || deps.uuid();

    const path = [
      ...((req.body.tx && req.body.tx.path) || []),
      {
        procedure: process.env.PROCEDURE,
        id: commandId,
        timestamp: deps.dateString(),
        issued: req.body.headers.issued,
        name: process.env.NAME,
        domain: process.env.DOMAIN,
        service: process.env.SERVICE,
        network: process.env.NETWORK,
        host: process.env.HOST,
        hash: process.env.OPERATION_HASH,
      },
    ];

    let sseFlushed = false;
    let sseClosed = false;
    const sseController = streaming === "sse" ? new AbortController() : null;
    const onDisconnect = () => {
      sseClosed = true;
      sseController?.abort();
    };
    if (sseController) {
      res.once?.("close", onDisconnect);
    }

    const ensureSseHeaders = () => {
      if (sseFlushed) return;
      sseFlushed = true;
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders?.();
    };

    const stream = sseController
      ? {
          signal: sseController.signal,
          send: async (data, { event, id } = {}) => {
            if (sseClosed) return;
            ensureSseHeaders();
            const lines = [];
            if (id !== undefined) lines.push(`id: ${String(id).replace(/[\r\n]/g, "")}`);
            if (event) lines.push(`event: ${String(event).replace(/[\r\n]/g, "")}`);
            const text = typeof data === "string" ? data : JSON.stringify(data);
            for (const line of text.split(/\r?\n/)) lines.push(`data: ${line}`);
            await deps.write(res, `${lines.join("\n")}\n\n`);
          },
          comment: async (text = "") => {
            if (sseClosed) return;
            ensureSseHeaders();
            await deps.write(res, `: ${String(text).replace(/[\r\n]/g, " ")}\n\n`);
          },
          close: () => {
            if (sseClosed) return;
            sseClosed = true;
            if (sseFlushed) res.end();
          },
        }
      : undefined;

    try {
      let {
        events = [],
        response,
        headers = {},
        statusCode,
        thenFn,
        tokens,
        revoke,
        afterCommit,
      } = (await mainFn({
        payload: req.body.payload,
        ...(stream && { stream }),
        ...(req.body.headers.idempotency && {
          idempotency: req.body.headers.idempotency,
        }),
        ...(req.body.root && { root: req.body.root }),
        ...(req.body.options && { options: req.body.options }),
        ...(req.body.claims && { claims: req.body.claims }),
        ...(req.body.context && { context: req.body.context }),
        ...(req.body.token && { token: req.body.token }),
        ...(req.body.tx?.callerHmac !== undefined && {
          callerHmac: req.body.tx.callerHmac,
        }),
        aggregateFn: aggregateFn({
          ...(req.body.context && { context: req.body.context }),
          ...(req.body.claims && { claims: req.body.claims }),
          ...(req.body.token && { token: req.body.token }),
        }),
        queryAggregatesFn: queryAggregatesFn({
          ...(req.body.context && { context: req.body.context }),
          ...(req.body.claims && { claims: req.body.claims }),
          ...(req.body.token && { token: req.body.token }),
        }),
        readFactFn: readFactFn({
          ...(req.body.context && { context: req.body.context }),
          ...(req.body.claims && { claims: req.body.claims }),
          ...(req.body.token && { token: req.body.token }),
        }),
        streamFactFn: streamFactFn({
          ...(req.body.context && { context: req.body.context }),
          ...(req.body.claims && { claims: req.body.claims }),
          ...(req.body.token && { token: req.body.token }),
        }),
        commandFn: commandFn({
          ...(req.body.claims && { claims: req.body.claims }),
          ...(req.body.context && { context: req.body.context }),
          ...(req.body.token && { token: req.body.token }),
          ...(req.body.tx?.callerHmac !== undefined && {
            callerHmac: req.body.tx.callerHmac,
          }),
          ...(req.body.headers.idempotency && {
            idempotency: req.body.headers.idempotency,
          }),
          txId,
          path,
        }),
        countFn: countFn({
          ...(req.body.context && { context: req.body.context }),
          ...(req.body.claims && { claims: req.body.claims }),
          ...(req.body.token && { token: req.body.token }),
        }),
        logEventsFn: (events) =>
          processEvents({
            events,
            addFn,
            ...(req.body.headers.idempotency && {
              idempotency: req.body.headers.idempotency,
            }),
            ...(req.body.context && { context: req.body.context }),
            ...(req.body.claims && { claims: req.body.claims }),
            path,
            ...(req.body.tx && { tx: req.body.tx }),
            txId,
          }),
        generateRootFn: deps.uuid,
      })) || {};

      const outcomes = await processEvents({
        events,
        addFn,
        ...(req.body.headers.idempotency && {
          idempotency: req.body.headers.idempotency,
        }),
        ...(req.body.context && { context: req.body.context }),
        ...(req.body.claims && { claims: req.body.claims }),
        path,
        ...(req.body.tx && { tx: req.body.tx }),
        txId,
        ...(Number.isInteger(afterCommit?.event) && {
          stored: afterCommit.event,
        }),
      });

      // Work that must follow a stored event is run here, by the same runner
      // that its saved notice reaches. Whichever gets there second finds it done.
      let completion;
      if (afterCommit) {
        if (!runEventFn)
          throw deps.internalServerError.message(
            "This command declares no work for events.",
          );
        const source = Number.isInteger(afterCommit.event)
          ? outcomes[afterCommit.event]?.stored
          : afterCommit.event &&
            (await eventFn({
              domain: process.env.DOMAIN,
              service: process.env.SERVICE,
              ...afterCommit.event,
            }));
        if (!source?.hash)
          throw deps.internalServerError.message(
            "The event to continue from is not stored.",
          );
        completion = await runEventFn({ rule: afterCommit.rule, event: source });
      }

      if (thenFn) {
        const result =
          (await thenFn({ outcomes, ...(completion && { completion }) })) || {};

        if (result.response != undefined)
          response = { ...response, ...result.response };
        if (result.headers != undefined)
          headers = { ...headers, ...result.headers };
        if (result.tokens != undefined)
          tokens = [...(tokens || []), ...result.tokens];
        if (result.revoke != undefined)
          revoke = [...(revoke || []), ...result.revoke];
        if (result.statusCode != undefined) statusCode = result.statusCode;
      }

      if (sseFlushed) {
        if (!sseClosed) {
          if (response !== undefined) {
            await stream.send(response, { event: "done" });
          }
          res.end();
        }
        return;
      }

      if (tokens || revoke) {
        if (!response) response = {};
        response._tokens = tokens;
        response._revoke = revoke;
      }

      if (response || events.length) {
        res
          .set(headers)
          .status(statusCode || (events.length ? 202 : 200))
          .send({
            ...response,
            ...(events.length && { _id: commandId, _tx: txId }),
          });
      } else {
        res.set(headers).sendStatus(statusCode || 204);
      }
    } finally {
      if (sseController) res.off?.("close", onDisconnect);
    }
  };
