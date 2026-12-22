import deps from "./deps.js";
import translate from "./src/query.js";
import store from "./src/store.js";
import search from "./src/search.js";
import change, { taken } from "./src/write.js";

export { store };

class Noop extends Error {}

// How long one query/mutation statement may run unless the connection says
// otherwise. Applied via SET LOCAL inside transactions instead of PostgreSQL
// StartupMessage parameters so PgBouncer / Cloud SQL pooling accepts connections
// cleanly and DDL index builds are not killed by the query cap.
export const statementTimeout = 10_000;
const poolTimeouts = new WeakMap();

export const timeoutFor = (database) => poolTimeouts.get(database);

export const connect = (connection = {}) => {
  const { statement_timeout: timeout = statementTimeout, ...rest } = connection;
  const pool = deps.db.connect(rest);
  if (pool && typeof pool === "object") poolTimeouts.set(pool, timeout);
  return pool;
};

const withReadTimeout = (database, fn) => {
  const timeout = poolTimeouts.get(database);
  if (!(timeout > 0)) return fn();
  return deps.db.createTransaction({
    database,
    isolation: "READ COMMITTED",
    fn: async () => {
      await deps.db.query({
        database,
        text: `SET LOCAL statement_timeout = ${Number(timeout)}`,
      });
      return fn();
    },
  });
};

// A pattern is compiled by PostgreSQL, so one that cannot be is learned of
// there, and is the asker's mistake. Nothing else PostgreSQL raises is put
// down to the asker: a statement out of time may have waited on a lock.
const invalidPattern = "2201B";
// A write that would give two rows what a unique index lets one have.
const notUnique = "23505";
const run = async (fn) => {
  try {
    return await fn();
  } catch (error) {
    if (error.code == invalidPattern)
      throw deps.badRequestError.message("This pattern isn't valid.", {
        cause: error,
      });
    if (
      error.code == notUnique &&
      error.constraint?.startsWith("views_unique_")
    )
      throw deps.conflictError.message(
        "Another row already has what this one must have alone.",
        { cause: error },
      );
    throw error;
  }
};

// The rows a query finds and, where text is searched for, the ones that
// also hold it, best match first.
const matching = ({ store, query, text }) => {
  const { where, order, parameter, values } = translate(store);
  const found = text != null && search({ store, text, parameter });
  return {
    where: found ? `(${where(query)}) AND ${found.match}` : where(query),
    order: (sort) => (found ? `${found.rank()}, ${order(sort)}` : order(sort)),
    parameter,
    values,
  };
};

const select = ({ store, query, text, sort, limit, skip }) => {
  const { where, order, parameter, values } = matching({ store, query, text });
  let statement = `SELECT doc FROM ${store.table} WHERE ${where} ORDER BY ${order(sort)}`;
  if (limit != null) statement += ` LIMIT ${parameter(limit)}`;
  if (skip) statement += ` OFFSET ${parameter(skip)}`;
  return { text: statement, values };
};

export const find = ({ store, query, text, sort, limit, skip }) =>
  run(() =>
    withReadTimeout(store.database, async () => {
      const { rows } = await deps.db.query({
        database: store.database,
        ...select({ store, query, text, sort, limit, skip }),
      });
      return rows.map((row) => row.doc);
    }),
  );

export const count = ({ store, query, text }) =>
  run(() =>
    withReadTimeout(store.database, async () => {
      const { where, values } = matching({ store, query, text });
      const { rows } = await deps.db.query({
        database: store.database,
        text: `SELECT count(*) AS count FROM ${store.table} WHERE ${where}`,
        values,
      });
      // PostgreSQL counts in 64 bits, which arrive as text.
      const count = Number(rows[0].count);
      if (!Number.isSafeInteger(count))
        throw deps.internalServerError.message("This count is too large.");
      return count;
    }),
  );

export const findAndCount = ({ store, query, text, sort, limit, skip }) =>
  run(() =>
    deps.db.createTransaction({
      database: store.database,
      isolation: "REPEATABLE READ",
      fn: async () => {
        const timeout = poolTimeouts.get(store.database);
        if (timeout > 0) {
          await deps.db.query({
            database: store.database,
            text: `SET LOCAL statement_timeout = ${Number(timeout)}`,
          });
        }
        const { rows: docRows } = await deps.db.query({
          database: store.database,
          ...select({ store, query, text, sort, limit, skip }),
        });
        const { where, values } = matching({ store, query, text });
        const { rows: countRows } = await deps.db.query({
          database: store.database,
          text: `SELECT count(*) AS count FROM ${store.table} WHERE ${where}`,
          values,
        });
        const total = Number(countRows[0].count);
        if (!Number.isSafeInteger(total))
          throw deps.internalServerError.message("This count is too large.");
        return [docRows.map((row) => row.doc), total];
      },
    }),
  );

export const stream = async ({
  store,
  query,
  text,
  sort,
  parallel,
  signal,
  fn,
}) => {
  // What the caller's own function throws is the caller's, as thrown.
  let fault;
  try {
    return await deps.db.stream({
      database: store.database,
      ...select({ store, query, text, sort }),
      parallel,
      ...(signal && { signal }),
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

// The row a removal names, where it meets the removal's query. An unconditional
// removal of an absent row still keeps its tombstone mark so an older create
// cannot resurrect it. A conditional removal (or cross-context mismatch) that
// matches no row rolls back its mark so retries can apply once conditions hold.
export const remove = ({ store, query, mark }) =>
  run(async () => {
    const id = query["headers.id"];
    const timeout = poolTimeouts.get(store.database);
    try {
      return await deps.db.createTransaction({
        database: store.database,
        isolation: "READ COMMITTED",
        fn: async () => {
          if (timeout > 0)
            await deps.db.query({
              database: store.database,
              text: `SET LOCAL statement_timeout = ${Number(timeout)}`,
            });
          if (!(await taken({ store, id, mark }))) return { deletedCount: 0 };
          const { where, values } = translate(store);
          const { rowCount } = await deps.db.query({
            database: store.database,
            text: `DELETE FROM ${store.table} WHERE id = (
              SELECT id FROM ${store.table} WHERE ${where(query)}
              ORDER BY id LIMIT 1 FOR UPDATE
            )`,
            values,
          });
          if (rowCount === 0) {
            if (deps.conditions(query)) throw new Noop();
            if ("headers.context" in query) {
              const { rows } = await deps.db.query({
                database: store.database,
                text: `SELECT 1 FROM ${store.table} WHERE id = $1`,
                values: [id],
              });
              if (rows.length > 0) throw new Noop();
            }
          }
          return { deletedCount: rowCount };
        },
      });
    } catch (error) {
      if (error instanceof Noop) return { deletedCount: 0 };
      throw error;
    }
  });

// A replay's generation: a whole number above zero, higher than any this
// store gave before, from a sequence beside the rows. Two asked at once get
// two numbers, and no clock is read.
export const generation = ({ store }) =>
  run(async () => {
    const { rows } = await deps.db.query({
      database: store.database,
      text: "SELECT nextval($1::regclass) AS generation",
      values: [store.generations],
    });
    return Number(rows[0].generation);
  });

// Returns the row after the write, or null where no row met the query and
// the write may not make one. A write that waited too long is the server's
// to retry, not the asker's mistake.
export const write = ({ store, query, data, arrayFilters, mark }) =>
  run(() =>
    change({
      store,
      query,
      data,
      arrayFilters,
      mark,
      timeoutMs: poolTimeouts.get(store.database),
    }),
  );

// A view store server on PostgreSQL: the store made for what the view
// declares, behind the routes every view store has (@blossm/view-store).
// It takes what the MongoDB view store does, and `connection` and
// `namespace` in place of that store's own settings.
export default async ({
  schema,
  indexes,
  sorts,
  connection,
  namespace,
  prune,
  ...server
} = {}) => {
  const declared = deps.viewIndexes({
    indexes,
    sorts,
    context: process.env.CONTEXT,
  });
  const database = connect(connection);
  try {
    const views = await store({
      database,
      namespace,
      schema,
      indexes: declared.indexes,
      filters: declared.filters,
      sorts: declared.sorts,
      ...(prune !== undefined && { prune }),
    });
    return await deps.viewStore({
      ...server,
      findFn: ({ query, text, sort, limit, skip }) =>
        find({ store: views, query, text, sort, limit, skip }),
      countFn: ({ query, text }) => count({ store: views, query, text }),
      findAndCountFn: ({ query, text, sort, limit, skip }) =>
        findAndCount({ store: views, query, text, sort, limit, skip }),
      streamFn: ({ query, text, sort, parallel, signal, fn }) =>
        stream({ store: views, query, text, sort, parallel, signal, fn }),
      writeFn: ({ query, data, arrayFilters, mark }) =>
        write({ store: views, query, data, arrayFilters, mark }),
      removeFn: (query, { mark }) => remove({ store: views, query, mark }),
      generationFn: () => generation({ store: views }),
      onShutdown: () => views.database.end(),
    });
  } catch (err) {
    try {
      await database.end();
    } catch {
      // Retain the original startup error.
    }
    throw err;
  }
};
