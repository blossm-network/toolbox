import deps from "./deps.js";
import translate from "./src/query.js";
import store from "./src/store.js";

export { store };

// A pattern PostgreSQL cannot compile is the asker's mistake.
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
      text: `SELECT count(*)::int AS count FROM ${store.table} WHERE ${where(query)}`,
      values,
    });
    return rows[0].count;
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
