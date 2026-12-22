import deps from "./deps.js";

export default ({
  name,
  context = process.env.CONTEXT,
  region = process.env.GCP_REGION,
  network,
}) => {
  const internal = !network || network == process.env.NETWORK;
  const read =
    ({
      contexts,
      currentToken,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    ({
      query,
      sort,
      download,
      text,
      vector,
      vectorField,
      cursor,
      includeCount,
      id,
      skip,
      limit,
      bootstrap,
    } = {}) =>
      deps
        .rpc({
          region,
          operationNameComponents: [
            name,
            ...(context ? [context] : []),
            "view-store",
          ],
        })
        .get({
          ...(query && { query }),
          ...(text && { text }),
          ...(vector && { vector }),
          ...(vectorField && { vectorField }),
          ...(cursor && { cursor }),
          ...(includeCount != undefined && { includeCount }),
          ...(skip && { skip }),
          ...(limit && { limit }),
          ...(bootstrap && { bootstrap }),
          ...(sort && { sort }),
          ...(download && { download }),
          ...(id && { id }),
        })
        .in({
          ...(contexts && { context: contexts }),
          ...(!internal && {
            network,
            host: `v${context ? `.${context}` : ""}.${network}`,
          }),
        })
        .with({
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(currentToken && { currentToken }),
          ...(!internal && { path: `/${name}` }),
        });
  const idStream =
    ({
      contexts,
      currentToken,
      token: { internalFn: internalTokenFn, externalFn: externalTokenFn } = {},
    } = {}) =>
    (fn, { query, sort, parallel } = {}) =>
      deps
        .rpc({
          region,
          operationNameComponents: [
            name,
            ...(context ? [context] : []),
            "view-store",
          ],
        })
        .stream(fn, {
          ...(query && { query }),
          ...(sort && { sort }),
          ...(parallel && { parallel }),
        })
        .in({
          ...(contexts && { context: contexts }),
          ...(!internal && {
            network,
            host: `v${context ? `.${context}` : ""}.${network}`,
          }),
        })
        .with({
          path: `/${internal ? "" : `${name}/`}stream-ids`,
          ...(internalTokenFn && { internalTokenFn }),
          ...(externalTokenFn && { externalTokenFn }),
          ...(currentToken && { currentToken }),
        });
  const update =
    ({
      contexts,
      token: { internalFn: internalTokenFn } = {},
      enqueue: { fn: enqueueFn, wait: enqueueWait } = {},
    } = {}) =>
    ({ id, query, update, groups, trace, arrayFilters, mark }) =>
      deps
        .rpc({
          region,
          operationNameComponents: [
            name,
            ...(context ? [context] : []),
            "view-store",
          ],
        })
        .put(id, {
          ...(trace && { trace }),
          ...(query && { query }),
          ...(groups && { groups }),
          ...(arrayFilters && { arrayFilters }),
          ...(mark && { mark }),
          update,
        })
        .in({
          ...(contexts && { context: contexts }),
        })
        .with({
          ...(internalTokenFn && { internalTokenFn }),
          ...(enqueueFn && {
            enqueueFn: enqueueFn({
              queue: `view-store${context ? `-${context}` : ""}-${name}`,
              ...(enqueueWait && { wait: enqueueWait }),
            }),
          }),
        });
  const del =
    ({ contexts, token: { internalFn: internalTokenFn } = {} } = {}) =>
    (id, { query, mark } = {}) =>
      deps
        .rpc({
          region,
          operationNameComponents: [
            name,
            ...(context ? [context] : []),
            "view-store",
          ],
        })
        .del(id, {
          ...(query && { query }),
          ...(mark && { mark }),
        })
        .in({
          ...(contexts && { context: contexts }),
        })
        .with({
          ...(internalTokenFn && { internalTokenFn }),
        });
  // A replay's generation, which the view store allocates: asked once
  // before a replay reads any root. Answers `{ body: { generation } }`.
  const replayGeneration =
    ({ token: { internalFn: internalTokenFn } = {} } = {}) =>
    () =>
      deps
        .rpc({
          region,
          operationNameComponents: [
            name,
            ...(context ? [context] : []),
            "view-store",
          ],
        })
        .post({})
        .in({})
        .with({
          path: "/replay-generation",
          ...(internalTokenFn && { internalTokenFn }),
        });
  return {
    set: ({ context: contexts, token, currentToken, enqueue }) => {
      return {
        read: read({ contexts, token, currentToken }),
        idStream: idStream({ contexts, token, currentToken }),
        update: update({ contexts, token, enqueue }),
        delete: del({ contexts, token }),
        replayGeneration: replayGeneration({ token }),
      };
    },
    read: read(),
    idStream: idStream(),
    update: update(),
    delete: del(),
    replayGeneration: replayGeneration(),
  };
};
