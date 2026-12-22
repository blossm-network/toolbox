import deps from "./deps.js";

const MAX_PARALLEL = 100;
const boundParallel = (value) =>
  value != undefined
    ? Math.min(MAX_PARALLEL, Math.max(1, Number(value) || 1))
    : MAX_PARALLEL;

export default ({
  mainFn,
  queryAggregatesFn,
  aggregateFn,
  readFactFn,
  streamFactFn,
  contexts,
}) => {
  return async (req, res) => {
    if (
      contexts &&
      (!req.query.context ||
        contexts.filter((c) => req.query.context[c]).length != contexts.length)
    )
      throw deps.forbiddenError.message("This context is forbidden.");

    const controller =
      typeof res.once === "function" ? new AbortController() : undefined;
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    if (controller) res.once("close", onClose);

    try {
      await mainFn({
        query: req.query.query,
        ...(req.params.root && { root: req.params.root }),
        ...(req.query.context && { context: req.query.context }),
        ...(req.query.claims && { claims: req.query.claims }),
        queryAggregatesFn: queryAggregatesFn({
          ...(req.query.context && { context: req.query.context }),
          ...(req.query.claims && { claims: req.query.claims }),
          ...(deps.forwardedToken(req) && { token: deps.forwardedToken(req) }),
        }),
        aggregateFn: aggregateFn({
          ...(req.query.context && { context: req.query.context }),
          ...(req.query.claims && { claims: req.query.claims }),
          ...(deps.forwardedToken(req) && { token: deps.forwardedToken(req) }),
        }),
        headersFn: (headers) => res.writeHead(200, headers),
        streamFn: (data) => deps.write(res, data),
        readFactFn: readFactFn({
          ...(req.query.context && { context: req.query.context }),
          ...(req.query.claims && { claims: req.query.claims }),
          ...(deps.forwardedToken(req) && { token: deps.forwardedToken(req) }),
        }),
        streamFactFn: streamFactFn({
          ...(req.query.context && { context: req.query.context }),
          ...(req.query.claims && { claims: req.query.claims }),
          ...(deps.forwardedToken(req) && { token: deps.forwardedToken(req) }),
        }),
        ...(controller && { signal: controller.signal }),
        parallel: boundParallel(req.query.parallel),
      });

      if (!res.writableEnded && !res.destroyed) res.end();
    } finally {
      if (controller) res.removeListener?.("close", onClose);
    }
  };
};
