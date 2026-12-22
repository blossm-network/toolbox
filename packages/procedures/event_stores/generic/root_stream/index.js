import deps from "./deps.js";

const MAX_PARALLEL = 100;
const MAX_LIMIT = 10000;
const boundParallel = (value) =>
  Math.min(MAX_PARALLEL, Math.max(1, Number(value) || 1));
const parseLimit = (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) return undefined;
  return n;
};

export default ({ rootStreamFn }) =>
  async (req, res) => {
    const controller =
      typeof res.once === "function" ? new AbortController() : undefined;
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    if (controller) res.once("close", onClose);

    const limit =
      req.query.limit != undefined ? parseLimit(req.query.limit) : undefined;
    const after =
      typeof req.query.after == "string" && req.query.after.length > 0
        ? req.query.after
        : undefined;
    const orderByRoot = req.query.order == "root" || after != undefined;

    try {
      await rootStreamFn({
        ...(req.query.parallel != undefined && {
          parallel: boundParallel(req.query.parallel),
        }),
        ...(after != undefined && { after }),
        ...(limit != undefined && { limit }),
        ...(orderByRoot && { orderByRoot: true }),
        ...(controller && { signal: controller.signal }),
        fn: async (data) => {
          if (controller?.signal.aborted) return;
          await deps.write(
            res,
            JSON.stringify({ root: data.root, updated: data.updated }),
          );
        },
      });
      if (!res.writableEnded && !res.destroyed) res.end();
    } catch (error) {
      if (!controller?.signal.aborted) throw error;
    } finally {
      if (controller) res.removeListener?.("close", onClose);
    }
  };
