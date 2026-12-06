import deps from "./deps.js";
import translate from "./src/query.js";
import store from "./src/store.js";

export { store };

// How long one statement may run. A pattern can be written to take
// PostgreSQL any amount of time, and its length does not bound that.
export const statementTimeout = 10_000;
export const connect = (connection) =>
  deps.db.connect({ statement_timeout: statementTimeout, ...connection });

// A read only ever runs the asker's query over rows that are valid JSON, so
// a value PostgreSQL cannot take (class 22: an invalid pattern, a number out
// of range, text it cannot hold) is the asker's mistake, as is a query that
// ran out of time.
const cancelled = "57014";
const run = async (fn) => {
  try {
    return await fn();
  } catch (error) {
    if (error.code == cancelled)
      throw deps.badRequestError.message("This query took too long.", {
        cause: error,
      });
    if (typeof error.code == "string" && error.code.startsWith("22"))
      throw deps.badRequestError.message("This query can't be answered.", {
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

export const stream = ({ store, query, sort, parallel, fn }) =>
  run(() =>
    deps.db.stream({
      database: store.database,
      ...select({ store, query, sort }),
      parallel,
      fn: (row) => fn(row.doc),
    }),
  );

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
