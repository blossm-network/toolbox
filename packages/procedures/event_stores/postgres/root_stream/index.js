import deps from "./deps.js";

export default ({ countsStore, snapshotStore }) =>
  ({
    parallel = 1,
    unsnapshottedOnly = false,
    updatedOnOrAfter,
    updatedBefore,
    after,
    orderByRoot = false,
    limit,
    reverse = false,
    signal,
    fn,
    transaction,
  }) => {
    const byRoot = orderByRoot || after != undefined;
    return (unsnapshottedOnly ? deps.db.streamPendingRoots : deps.db.stream)({
      ...(unsnapshottedOnly && { snapshotStore }),
      store: countsStore,
      query: {
        ...(after != undefined && { root: { $gt: after } }),
        ...((updatedOnOrAfter != undefined || updatedBefore != undefined) && {
          updated: {
            ...(updatedOnOrAfter != undefined && { $gte: updatedOnOrAfter }),
            ...(updatedBefore != undefined && { $lt: updatedBefore }),
          },
        }),
      },
      sort: byRoot ? { root: 1 } : { updated: reverse ? 1 : -1, root: 1 },
      ...(limit != undefined && { limit }),
      parallel,
      ...(signal && { signal }),
      fn,
      transaction,
    });
  };
