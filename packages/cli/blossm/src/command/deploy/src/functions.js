import command from "@blossm/command-rpc";
import fact from "@blossm/fact-rpc";
import eventStore from "@blossm/event-store-rpc";
import nodeExternalToken from "@blossm/node-external-token";
import gcpToken from "@blossm/gcp-token";
import gcpQueue from "@blossm/gcp-queue";

// How a command reaches other procedures. The entrypoint gives these to the
// command procedure, and the base suite runs the command with the same ones.
export default {
  aggregateFn:
    ({ context, claims, token }) =>
    async (
      root,
      {
        domain = process.env.DOMAIN,
        service = process.env.SERVICE,
        network = process.env.NETWORK,
        notFoundThrows = true,
      } = {},
    ) => {
      const { body: aggregate } = await eventStore({ domain, service, network })
        .set({
          ...(context && { context }),
          ...(claims && { claims }),
          ...(token && { currentToken: token }),
          token: { internalFn: gcpToken },
        })
        .aggregate(root, { notFoundThrows });

      return (
        aggregate && {
          lastEventNumber: aggregate.headers.lastEventNumber,
          state: aggregate.state,
          root: aggregate.headers.root,
          service: aggregate.headers.service,
          network: aggregate.headers.network,
          groups: aggregate.groups,
        }
      );
    },
  commandFn:
    ({ path, idempotency, context, claims, token, txId, callerHmac }) =>
    ({
      name,
      domain,
      service,
      network,
      payload,
      root,
      options,
      context: contextOverride = context,
      claims: claimsOverride = claims,
      async = false,
      wait = 0,
      principal = "issuer",
    }) =>
      command({
        name,
        domain,
        ...(service && { service }),
        ...(network && { network }),
      })
        .set({
          ...(contextOverride && { context: contextOverride }),
          ...(claimsOverride && { claims: claimsOverride }),
          ...(token && { currentToken: token }),
          token: {
            internalFn: gcpToken,
            externalFn: ({ network } = {}) =>
              principal == "user" || principal == "issuer"
                ? { token, type: "Bearer" }
                : nodeExternalToken({ network }),
            // A command sent to another network for the user carries this
            // network's own token beside the user's.
            vouchFn: ({ network } = {}) =>
              principal == "user" || principal == "issuer"
                ? nodeExternalToken({ network })
                : null,
          },
          ...(async && { enqueue: { fn: gcpQueue.enqueue, wait } }),
        })
        .issue(payload, {
          ...(root && { root }),
          ...(options && { options }),
          headers: {
            ...(idempotency && { idempotency }),
          },
          tx: {
            ...(callerHmac !== undefined && { callerHmac }),
            ...(txId && { id: txId }),
            ...(path && { path }),
          },
        }),
  queryAggregatesFn:
    ({ context, claims, token }) =>
    async ({
      domain,
      service,
      network,
      queryPairs,
      context: contextOverride = context,
      claims: claimsOverride = claims,
      principal = "issuer",
    }) => {
      const { body: aggregates } = await eventStore({
        domain,
        ...(service && { service }),
        ...(network && { network }),
      })
        .set({
          ...(contextOverride && { context: contextOverride }),
          ...(claimsOverride && { claims: claimsOverride }),
          ...(token && { currentToken: token }),
          token: {
            internalFn: gcpToken,
            externalFn: ({ network } = {}) =>
              principal == "user" || principal == "issuer"
                ? { token, type: "Bearer" }
                : nodeExternalToken({ network }),
          },
        })
        .query(queryPairs);
      return aggregates.map((aggregate) => ({
        root: aggregate.headers.root,
        service: aggregate.headers.service,
        network: aggregate.headers.network,
        state: aggregate.state,
      }));
    },
  readFactFn:
    ({ context, claims, token }) =>
    ({
      name,
      domain,
      service,
      network,
      query,
      root,
      context: contextOverride = context,
      claims: claimsOverride = claims,
      principal = "issuer",
    }) =>
      fact({
        name,
        ...(domain && { domain }),
        service,
        ...(network && { network }),
      })
        .set({
          ...(contextOverride && { context: contextOverride }),
          ...(claimsOverride && { claims: claimsOverride }),
          ...(token && { currentToken: token }),
          token: {
            internalFn: gcpToken,
            externalFn: ({ network } = {}) =>
              principal == "user" || principal == "issuer"
                ? { token, type: "Bearer" }
                : nodeExternalToken({ network }),
          },
        })
        .read({ query, root }),
  streamFactFn:
    ({ context, claims, token }) =>
    ({
      name,
      domain,
      service,
      network,
      query,
      root,
      context: contextOverride = context,
      claims: claimsOverride = claims,
      principal = "user",
      fn,
    }) =>
      fact({
        name,
        domain,
        ...(service && { service }),
        ...(network && { network }),
      })
        .set({
          ...(contextOverride && { context: contextOverride }),
          ...(claimsOverride && { claims: claimsOverride }),
          ...(token && { currentToken: token }),
          token: {
            internalFn: gcpToken,
            externalFn: ({ network } = {}) =>
              principal == "user"
                ? { token, type: "Bearer" }
                : nodeExternalToken({ network }),
          },
        })
        .stream(fn, { query, root }),
  addFn: ({
    domain,
    service,
    context,
    claims,
    eventData,
    tx,
    async,
    returnOutcomes,
    returnEvents,
  }) =>
    eventStore({ domain, service })
      .set({
        ...(context && { context }),
        ...(claims && { claims }),
        token: {
          internalFn: gcpToken,
        },
        ...(async && { enqueue: { fn: gcpQueue.enqueue } }),
      })
      .add({
        eventData,
        tx,
        ...(returnOutcomes && { returnOutcomes }),
        ...(returnEvents && { returnEvents }),
      }),
  countFn:
    ({ context, claims, token }) =>
    async ({ domain, service, root }) => {
      const {
        body: { count },
      } = await eventStore({ domain, service })
        .set({
          ...(context && { context }),
          ...(claims && { claims }),
          ...(token && { currentToken: token }),
          token: {
            internalFn: gcpToken,
          },
        })
        .count(root);

      return count;
    },
  // The three below are how a command that runs on events reaches event
  // stores: for the exact event a notice names, and for its named steps.
  eventFn: async ({ domain, service, hash, root, number }) =>
    (
      await eventStore({ domain, service })
        .set({ token: { internalFn: gcpToken } })
        .event(hash ?? { root, number })
    ).body,
  findEventsFn: async ({ domain, service, root, action }) =>
    (
      await eventStore({ domain, service })
        .set({ token: { internalFn: gcpToken } })
        .events({ root, action })
    ).body?.events || [],
  readStepFn: async ({ domain, service, ...step }) =>
    (
      await eventStore({ domain, service })
        .set({ token: { internalFn: gcpToken } })
        .step(step)
    ).body.events,
  commitStepFn: async ({ domain, service, context, claims, ...step }) =>
    (
      await eventStore({ domain, service })
        .set({
          ...(context && { context }),
          ...(claims && { claims }),
          token: { internalFn: gcpToken },
        })
        .commitStep(step)
    ).body,
};
