import deps from "./deps.js";

export default ({
  rootStreamFn,
  findSnapshotsFn,
  findOneSnapshotFn,
  eventStreamFn,
  handlers,
  upcasters,
  schemaVersion,
  createReadTransactionFn,
}) => async (req, res) => {
  if (req.params.root) {
    const result = await deps.aggregate({
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
      ...(upcasters && { upcasters }),
      ...(schemaVersion != null && { schemaVersion }),
    })(req.params.root);

    if (!result) {
      if (req.query.notFoundThrows !== "false")
        throw deps.resourceNotFoundError.message("This root wasn't found.", {
          info: { root: req.params.root },
        });
      return res.send();
    }

    res.send(result);
  } else {
    let pairs;
    try {
      pairs = JSON.parse(req.query.pairs);
    } catch {
      throw deps.badRequestError.message("The query is not valid JSON.");
    }
    const results = await deps.query({
      rootStreamFn,
      findSnapshotsFn,
      findOneSnapshotFn,
      eventStreamFn,
      handlers,
      ...(upcasters && { upcasters }),
      ...(schemaVersion != null && { schemaVersion }),
      ...(createReadTransactionFn && { createReadTransactionFn }),
    })(pairs);
    res.send(results);
  }
};
