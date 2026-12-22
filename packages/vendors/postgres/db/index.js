import { AsyncLocalStorage } from "node:async_hooks";
import deps from "./deps.js";

const transactions = new AsyncLocalStorage();
const clientQueues = new WeakMap();
let cursorCount = 0;

const serializeClientQuery = (client, text, values) => {
  const prev = clientQueues.get(client) ?? Promise.resolve();
  const run = prev.then(
    () => client.query(text, values),
    () => client.query(text, values),
  );
  const settled = run.then(
    () => {},
    () => {},
  );
  clientQueues.set(client, settled);
  return run;
};

const connect = (connection) => {
  const database = new deps.Pool(connection);
  database.on("error", (err) =>
    deps.logger.error("Database has errored.", { err }),
  );
  return database;
};

const query = ({ database, text, values = [], transaction }) => {
  const client = transaction || transactions.getStore()?.get(database);
  if (client) return serializeClientQuery(client, text, values);
  return database.query(text, values);
};

// Repeatable read sees one snapshot throughout. Read committed sees, in each
// statement, what was committed before it: what a transaction needs when it
// waits for a lock and must then read what the holder wrote.
const isolations = ["REPEATABLE READ", "READ COMMITTED"];
const isolationOf = new WeakMap();

const runTransaction = async ({
  database,
  fn,
  attempts,
  isolation = "REPEATABLE READ",
}) => {
  if (!isolations.includes(isolation))
    throw new TypeError(`Unsupported transaction isolation: ${isolation}.`);
  const current = transactions.getStore()?.get(database);
  if (current) {
    // A transaction's isolation is fixed when it begins.
    if (isolationOf.get(current) != isolation)
      throw new Error(
        `A ${isolation} transaction cannot run inside a ${isolationOf.get(current)} one.`,
      );
    return fn(current);
  }

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const transaction = await database.connect();
    // pg-pool removes its error listener at checkout. An unhandled client
    // "error" event would crash the process; its queries already reject.
    const ignore = () => {};
    transaction.on("error", ignore);
    let committing = false;
    let discard = false;

    try {
      await transaction.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      isolationOf.set(transaction, isolation);
      const context = new Map(transactions.getStore());
      context.set(database, transaction);
      const result = await transactions.run(context, () => fn(transaction));
      committing = true;
      const { command } = await transaction.query("COMMIT");
      // PostgreSQL answers COMMIT of an aborted transaction with ROLLBACK.
      if (command === "ROLLBACK")
        throw new Error("Transaction was aborted; COMMIT rolled it back.");
      return result;
    } catch (error) {
      discard = committing;
      try {
        await transaction.query("ROLLBACK");
      } catch {
        discard = true;
      }
      if (
        discard ||
        attempt === attempts ||
        !["40001", "40P01"].includes(error.code)
      )
        throw error;
    } finally {
      transaction.removeListener("error", ignore);
      transaction.release(discard);
    }
    await deps.sleep(10 * 2 ** (attempt - 1) + Math.random() * 20);
  }
};

const createTransaction = ({ database, fn, isolation }) =>
  runTransaction({ database, fn, attempts: 5, isolation });

const MAX_PARALLEL = 100;

const stream = async ({
  database,
  text,
  values = [],
  transaction,
  parallel = 1,
  limit = Infinity,
  signal,
  fn,
}) => {
  if (signal?.aborted) return;
  parallel = Math.min(MAX_PARALLEL, Math.max(1, Number(parallel) || 1));
  const read = async (client) => {
    if (signal?.aborted) return;
    const cursor = `blossm_cursor_${++cursorCount}`;
    await serializeClientQuery(
      client,
      `DECLARE ${cursor} NO SCROLL CURSOR FOR ${text}`,
      values,
    );
    let remaining = limit;
    let failure;

    try {
      while (remaining > 0 && !signal?.aborted) {
        const { rows } = await serializeClientQuery(
          client,
          `FETCH FORWARD ${Math.min(100, remaining)} FROM ${cursor}`,
        );
        if (!rows.length) break;
        remaining -= rows.length;
        for (let i = 0; i < rows.length && !signal?.aborted; i += parallel) {
          const results = await Promise.allSettled(
            rows.slice(i, i + parallel).map(async (row) => fn(row)),
          );
          const rejected = results.find(({ status }) => status === "rejected");
          if (rejected) throw rejected.reason;
        }
      }
    } catch (error) {
      failure = { error };
    }
    // Always close; a close failure never replaces the original failure.
    try {
      await serializeClientQuery(client, `CLOSE ${cursor}`);
    } catch (error) {
      failure ??= { error };
    }
    if (failure) throw failure.error;
  };

  const current = transaction || transactions.getStore()?.get(database);
  if (current) {
    const context = new Map(transactions.getStore());
    context.set(database, current);
    return transactions.run(context, () => read(current));
  }
  // Callbacks may have side effects, so an owned stream is never replayed.
  return runTransaction({ database, fn: read, attempts: 1 });
};

const identifier = (name) => `"${name.replace(/"/g, '""')}"`;

// A store's own schema, quoted. PostgreSQL truncates longer identifiers, and
// UTF-8 encoding replaces every unpaired surrogate with U+FFFD. Either would
// alias two namespaces.
const schema = (namespace) => {
  if (
    typeof namespace !== "string" ||
    !namespace.length ||
    namespace.includes("\0") ||
    !namespace.isWellFormed() ||
    Buffer.byteLength(namespace, "utf8") > 63
  )
    throw new TypeError(
      "PostgreSQL namespace must be well-formed Unicode of 1 to 63 UTF-8 bytes without NUL.",
    );
  return identifier(namespace);
};

export { connect, query, createTransaction, stream, identifier, schema };
