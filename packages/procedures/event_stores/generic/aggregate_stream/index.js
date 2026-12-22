import deps from "./deps.js";

const MAX_PARALLEL = 100;
const boundParallel = (value) =>
  Math.min(MAX_PARALLEL, Math.max(1, Number(value) || 1));

export default ({
    rootStreamFn,
    findOneSnapshotFn,
    eventStreamFn,
    handlers,
    upcasters,
    schemaVersion,
  }) =>
  async (req, res) => {
    const controller =
      typeof res.once === "function" ? new AbortController() : undefined;
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    if (controller) res.once("close", onClose);

    try {
      if (req.query.root) {
        const aggregate = await deps.aggregate({
          findOneSnapshotFn,
          eventStreamFn,
          handlers,
          ...(upcasters && { upcasters }),
          ...(schemaVersion != null && { schemaVersion }),
        })(req.query.root, {
          ...(req.query.timestamp && { timestamp: req.query.timestamp }),
        });

        if (!aggregate || controller?.signal.aborted) {
          if (!res.writableEnded && !res.destroyed) res.end();
          return;
        }

        await deps.write(
          res,
          JSON.stringify({
            state: aggregate.state,
            context: aggregate.context,
            headers: aggregate.headers,
            txIds: aggregate.txIds,
          }),
        );
      } else {
        await rootStreamFn({
          ...(req.query.parallel != undefined && {
            parallel: boundParallel(req.query.parallel),
          }),
          ...(req.query.updatedOnOrAfter && {
            updatedOnOrAfter: req.query.updatedOnOrAfter,
          }),
          ...(controller && { signal: controller.signal }),
          fn: async ({ root }) => {
            if (controller?.signal.aborted) return;
            const aggregate = await deps.aggregate({
              findOneSnapshotFn,
              eventStreamFn,
              handlers,
              ...(upcasters && { upcasters }),
              ...(schemaVersion != null && { schemaVersion }),
            })(root, {
              ...(req.query.timestamp && { timestamp: req.query.timestamp }),
            });

            if (!aggregate || controller?.signal.aborted) return;

            await deps.write(
              res,
              JSON.stringify({
                state: aggregate.state,
                context: aggregate.context,
                headers: aggregate.headers,
                txIds: aggregate.txIds,
              }),
            );
          },
        });
      }
      if (!res.writableEnded && !res.destroyed) res.end();
    } catch (error) {
      if (!controller?.signal.aborted) throw error;
    } finally {
      if (controller) res.removeListener?.("close", onClose);
    }
  };
