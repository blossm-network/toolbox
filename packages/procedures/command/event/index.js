import deps from "./deps.js";

// The step whose one event records that the whole operation finished.
export const COMPLETE = "complete";

const declared = (rules, id) => (rules || []).find((rule) => rule.id == id);

const from = (rule, { action, domain, service }) =>
  rule.action == action && rule.domain == domain && rule.service == service;

const runsFor = (rules, headers) =>
  (rules || []).some((rule) => from(rule, headers));

// Runs the command for one stored event, and answers the event that records
// its completion. Safe to run again, and by two callers at once: every write
// is a named step the event store keeps once, and a finished operation
// answers its stored completion without running the command.
export const run =
  ({
    mainFn,
    rules,
    store = true,
    readStepFn,
    commitStepFn,
    aggregateFn,
    queryAggregatesFn,
    readFactFn,
    streamFactFn,
    countFn,
    commandFn,
  }) =>
  async ({ rule, event }) => {
    const declaration = declared(rules, rule);
    if (!declaration || !event?.hash || !from(declaration, event.headers))
      throw deps.badRequestError.message(
        "This command doesn't run for this event.",
      );

    const own = { domain: process.env.DOMAIN, service: process.env.SERVICE };
    const key = {
      consumer: `${process.env.NAME}.${own.domain}.${own.service}`,
      rule,
      operation: event.hash,
    };

    // Only what the store holds counts as finished: never what the command
    // returned, and never a write the store has not confirmed. Stateless
    // event consumers (`store: false`, e.g. real-time revocation push) have no
    // event store and run idempotently on every delivery.
    const completion = async () => {
      const [stored] =
        (await readStepFn({ ...own, ...key, step: COMPLETE })) || [];
      return stored;
    };

    if (store) {
      const finished = await completion();
      if (finished) return finished;
    }

    const context = event.context;
    const claims = event.tx?.claims;
    const txId = event.tx?.id || deps.uuid();
    const path = [
      ...(event.tx?.path || []),
      {
        procedure: process.env.PROCEDURE,
        id: deps.uuid(),
        timestamp: deps.dateString(),
        name: process.env.NAME,
        domain: process.env.DOMAIN,
        service: process.env.SERVICE,
        network: process.env.NETWORK,
        host: process.env.HOST,
        hash: process.env.OPERATION_HASH,
      },
    ];

    const names = new Set([COMPLETE]);
    const name = (step) => {
      if (typeof step != "string" || !step)
        throw deps.internalServerError.message(
          "Work done for an event needs a step name.",
        );
      if (names.has(step))
        throw deps.internalServerError.message(
          "A step name is used once per event.",
          { info: { step } },
        );
      names.add(step);
    };

    const commit = async ({ step, events }) => {
      const eventData = (events || []).map(
        ({
          root,
          payload = {},
          correctNumber,
          version = 0,
          action,
          context: contextOverride,
          groupsAdded,
          groupsRemoved,
          domain = own.domain,
          service = own.service,
        }) => {
          // A root made up on each run would be a different event each time.
          if (!root)
            throw deps.internalServerError.message(
              "An event written for an event names its root.",
              { info: { step } },
            );
          return {
            event: deps.createEvent({
              root,
              payload,
              version,
              action,
              domain,
              service,
              network: process.env.NETWORK,
              ...((contextOverride || context) && {
                context: contextOverride || context,
              }),
              ...(groupsAdded && { groupsAdded }),
              ...(groupsRemoved && { groupsRemoved }),
              path,
            }),
            ...(correctNumber != undefined && { number: correctNumber }),
          };
        },
      );
      const [{ event: { headers: store } = {} } = {}] = eventData;
      if (
        !eventData.length ||
        eventData.some(
          ({ event: { headers } }) =>
            headers.domain != store.domain || headers.service != store.service,
        )
      )
        throw deps.internalServerError.message(
          "A step writes at least one event, all to one store.",
          { info: { step } },
        );
      // Such an event's own notice would start this work again, for it, and
      // that run would write another: without end.
      if (eventData.some(({ event: { headers } }) => runsFor(rules, headers)))
        throw deps.internalServerError.message(
          "A command doesn't write an event that it runs for.",
          { info: { step } },
        );

      const { events: stored } =
        (await commitStepFn({
          domain: store.domain,
          service: store.service,
          ...key,
          step,
          eventData,
          tx: { id: txId, path },
          ...(context && { context }),
          ...(claims && { claims }),
        })) || {};

      // A queued or unanswered write is not a step that happened.
      if (
        !Array.isArray(stored) ||
        stored.length != eventData.length ||
        !stored.every((event) => event?.hash)
      )
        throw deps.internalServerError.message(
          "The event store did not confirm this step.",
          { info: { step } },
        );
      return stored;
    };

    const set = {
      ...(context && { context }),
      ...(claims && { claims }),
    };

    const { events } =
      (await mainFn({
        operation: { id: event.hash, rule, source: event },
        ...set,
        aggregateFn: aggregateFn(set),
        queryAggregatesFn: queryAggregatesFn(set),
        readFactFn: readFactFn(set),
        streamFactFn: streamFactFn(set),
        countFn: countFn(set),
        // Another command, as a named step. It is sent the step's own key so
        // that a second send is one it can recognise.
        commandFn: (command) => {
          name(command.step);
          if (command.async)
            throw deps.internalServerError.message(
              "Work done for an event is not queued.",
              { info: { step: command.step } },
            );
          return commandFn({
            ...set,
            idempotency: deps.stepKey({ ...key, step: command.step }),
            txId,
            path,
          })(command);
        },
        logEventsFn: (events, { step } = {}) => {
          name(step);
          return commit({ step, events });
        },
      })) || {};

    if (!store) return { ok: true };

    if (
      !Array.isArray(events) ||
      events.length != 1 ||
      (events[0].domain || own.domain) != own.domain ||
      (events[0].service || own.service) != own.service
    )
      throw deps.internalServerError.message(
        "A command run for an event finishes with one event of its own.",
      );

    await commit({ step: COMPLETE, events });

    const stored = await completion();
    if (!stored)
      throw deps.internalServerError.message(
        "The completion of this event's work is not stored.",
      );
    return stored;
  };

const notice = (req) => {
  try {
    const data = JSON.parse(
      Buffer.from(req.body.message.data, "base64").toString().trim(),
    );
    if (data && typeof data == "object") return data;
  } catch {
    // Refused below.
  }
  throw deps.badRequestError.message("Invalid data format.");
};

// The route Pub/Sub pushes a saved event's notice to. Answers 204 only once
// the operation's completion is stored. A notice that can never succeed is
// answered 400 or 409 (Pub/Sub treats 4xx as NACK so the message is routed
// to event-dead-letters after max-delivery-attempts rather than silently
// dropped); transient failures answer 503 for retry.
export default ({ rules, eventFn, runFn }) =>
  async (req, res) => {
    const context = { rule: req.params.rule };
    try {
      const rule = declared(rules, req.params.rule);
      if (!rule)
        throw deps.badRequestError.message("This rule isn't declared.");

      const { hash, ...coordinates } = notice(req);
      context.eventHash = context.operationId = hash;
      if (
        typeof hash != "string" ||
        !hash ||
        !from(rule, coordinates) ||
        coordinates.network != process.env.NETWORK
      )
        throw deps.badRequestError.message("This notice isn't for this rule.");

      let event;
      try {
        event = await eventFn({
          domain: rule.domain,
          service: rule.service,
          hash,
        });
      } catch (error) {
        if (error.statusCode != 404) throw error;
      }
      // The notice is only sent once its event is stored, so an event that is
      // missing or is another one will not appear later.
      if (
        event?.hash != hash ||
        event.headers.root != coordinates.root ||
        !from(rule, event.headers) ||
        event.headers.network != coordinates.network
      )
        throw deps.badRequestError.message(
          "The stored event doesn't match this notice.",
        );

      await runFn({ rule: rule.id, event });
    } catch (error) {
      const terminal = error.statusCode == 400 || error.statusCode == 409;
      deps.logger.error("An event's work did not finish.", {
        ...context,
        terminal,
        statusCode: error.statusCode,
        errorType: error.name,
        code: error.code,
      });
      if (terminal) throw error;
      return res.sendStatus(503);
    }
    res.sendStatus(204);
  };
