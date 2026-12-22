import deps from "./deps.js";

export default ({
  name,
  domain,
  service = process.env.SERVICE,
  region = process.env.GCP_REGION,
  network,
}) => {
  const internal = !network || network == process.env.NETWORK;
  const buildData = (
    payload = {},
    {
      root,
      options,
      headers: { idempotency } = {},
      tx: { callerHmac, id, path } = {},
    } = {},
  ) => ({
    payload,
    headers: {
      issued: deps.dateString(),
      ...(idempotency && { idempotency }),
    },
    tx: {
      ...(callerHmac !== undefined && { callerHmac }),
      ...(id && { id }),
      ...(path && { path }),
    },
    ...(root && { root }),
    ...(options && { options }),
  });

  const issue =
    ({
      context,
      claims,
      currentToken,
      token: {
        internalFn: internalTokenFn,
        externalFn: externalTokenFn,
        vouchFn: vouchTokenFn,
      } = {},
      enqueue: { fn: enqueueFn, wait: enqueueWait } = {},
    } = {}) =>
    (
      payload = {},
      {
        root,
        options,
        headers,
        tx,
        timeout,
        signal,
      } = {},
    ) => {
      const data = buildData(payload, { root, options, headers, tx });
      return deps
        .rpc({
          region,
          operationNameComponents: [name, domain, service, "command"],
        })
        .post(data)
        .in({
          ...(context && { context }),
          ...(!internal && {
            network,
            host: `c.${domain}.${service}.${network}`,
          }),
        })
        .with({
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(vouchTokenFn && { vouchTokenFn }),
          ...(currentToken && { currentToken }),
          ...(enqueueFn && {
            enqueueFn: enqueueFn({
              queue: `command-${service}-${domain}-${name}`,
              ...(enqueueWait && { wait: enqueueWait }),
            }),
          }),
          ...(claims && { claims }),
          ...(!internal && { path: `/${name}` }),
          ...(timeout !== undefined && { timeout }),
          ...(signal && { signal }),
        });
    };

  const stream =
    ({
      context,
      claims,
      currentToken,
      token: {
        internalFn: internalTokenFn,
        externalFn: externalTokenFn,
        vouchFn: vouchTokenFn,
      } = {},
    } = {}) =>
    (
      onDataFn,
      payload = {},
      {
        root,
        options,
        headers,
        tx,
        raw = true,
        onResponseFn,
        timeout,
        signal,
      } = {},
    ) => {
      const data = buildData(payload, { root, options, headers, tx });
      return deps
        .rpc({
          region,
          operationNameComponents: [name, domain, service, "command"],
        })
        .streamPost(onDataFn, data, {
          raw,
          ...(onResponseFn && { onResponseFn }),
          ...(timeout !== undefined && { timeout }),
          ...(signal && { signal }),
        })
        .in({
          ...(context && { context }),
          ...(!internal && {
            network,
            host: `c.${domain}.${service}.${network}`,
          }),
        })
        .with({
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(vouchTokenFn && { vouchTokenFn }),
          ...(currentToken && { currentToken }),
          ...(claims && { claims }),
          ...(!internal && { path: `/${name}` }),
          ...(timeout !== undefined && { timeout }),
          ...(signal && { signal }),
        });
    };

  return {
    set: ({ context, claims, token, currentToken, enqueue }) => {
      return {
        issue: issue({
          context,
          claims,
          token,
          currentToken,
          enqueue,
        }),
        stream: stream({
          context,
          claims,
          token,
          currentToken,
        }),
      };
    },
    issue: issue(),
    stream: stream(),
  };
};
