import deps from "./deps.js";

export default ({ eventStore }) =>
  ({ parallel = 1, query, sort, limit, signal, fn, transaction }) =>
    deps.db.stream({
      store: eventStore,
      query,
      ...(sort && { sort }),
      ...(limit != undefined && { limit }),
      parallel,
      ...(signal && { signal }),
      fn,
      transaction,
    });
