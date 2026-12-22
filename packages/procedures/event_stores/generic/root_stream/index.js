import deps from "./deps.js";

const MAX_PARALLEL = 100;
const boundParallel = (value) =>
  Math.min(MAX_PARALLEL, Math.max(1, Number(value) || 1));

export default ({ rootStreamFn }) =>
  async (req, res) => {
    const controller =
      typeof res.once === "function" ? new AbortController() : undefined;
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    if (controller) res.once("close", onClose);

    try {
      await rootStreamFn({
        ...(req.query.parallel != undefined && {
          parallel: boundParallel(req.query.parallel),
        }),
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
