import deps from "./deps.js";
import translate from "./src/query.js";
import store from "./src/store.js";
import change from "./src/write.js";

export { store };

// How long one statement may run unless the connection says otherwise. A
// pattern can be written to take PostgreSQL any amount of time, and its
// length does not bound that.
export const statementTimeout = 10_000;
export const connect = (connection) =>
  deps.db.connect({ statement_timeout: statementTimeout, ...connection });

// A pattern is compiled by PostgreSQL, so one that cannot be is learned of
// there, and is the asker's mistake. Nothing else PostgreSQL raises is put
// down to the asker: a statement out of time may have waited on a lock.
const invalidPattern = "2201B";
const run = async (fn) => {
  try {
    return await fn();
  } catch (error) {
    if (error.code == invalidPattern)
      throw deps.badRequestError.message("This pattern isn't valid.", {
        cause: error,
      });
    throw error;
  }
};

const select = ({ store, query, sort, limit, skip }) => {
  const { where, order, parameter, values } = translate(store);
  let text = `SELECT doc FROM ${store.table} WHERE ${where(query)} ORDER BY ${order(sort)}`;
  if (limit != null) text += ` LIMIT ${parameter(limit)}`;
  if (skip) text += ` OFFSET ${parameter(skip)}`;
  return { text, values };
};

export const find = ({ store, query, sort, limit, skip }) =>
  run(async () => {
    const { rows } = await deps.db.query({
      database: store.database,
      ...select({ store, query, sort, limit, skip }),
    });
    return rows.map((row) => row.doc);
  });

export const count = ({ store, query }) =>
  run(async () => {
    const { where, values } = translate(store);
    const { rows } = await deps.db.query({
      database: store.database,
      text: `SELECT count(*) AS count FROM ${store.table} WHERE ${where(query)}`,
      values,
    });
    // PostgreSQL counts in 64 bits, which arrive as text.
    const count = Number(rows[0].count);
    if (!Number.isSafeInteger(count))
      throw deps.internalServerError.message("This count is too large.");
    return count;
  });

export const stream = async ({ store, query, sort, parallel, fn }) => {
  // What the caller's own function throws is the caller's, as thrown.
  let fault;
  try {
    return await deps.db.stream({
      database: store.database,
      ...select({ store, query, sort }),
      parallel,
      fn: async (row) => {
        try {
          return await fn(row.doc);
        } catch (error) {
          fault ??= { error };
          throw error;
        }
      },
    });
  } catch (error) {
    if (fault) throw fault.error;
    return run(() => {
      throw error;
    });
  }
};

// At most one row, the first by id, as MongoDB's deleteOne removes one.
export const remove = ({ store, query }) =>
  run(async () => {
    const { where, values } = translate(store);
    const { rowCount } = await deps.db.query({
      database: store.database,
      text: `DELETE FROM ${store.table} WHERE id = (
        SELECT id FROM ${store.table} WHERE ${where(query)}
        ORDER BY id LIMIT 1 FOR UPDATE
      )`,
      values,
    });
    return { deletedCount: rowCount };
  });

// Returns the row after the write, or null where no row met the query and
// the write may not make one. A write that waited too long is the server's
// to retry, not the asker's mistake.
export const write = ({ store, query, data, arrayFilters }) =>
  run(() => change({ store, query, data, arrayFilters }));
