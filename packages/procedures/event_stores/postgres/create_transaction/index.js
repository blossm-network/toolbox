import deps from "./deps.js";

// `isolation` is the vendor's: repeatable read unless another is asked for.
export default ({ database, isolation }) =>
  (fn) =>
    deps.db.createTransaction({
      database,
      fn,
      ...(isolation && { isolation }),
    });
