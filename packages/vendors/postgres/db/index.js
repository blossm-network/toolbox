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

const MAX_NOTIFY_BYTES = 7900;

const envConnection = (env = process.env) => {
  if (!env.PG_HOST || !env.PG_DATABASE || !env.PG_USER) return null;
  const max = Number(env.PG_MAX);
  const port = env.PG_PORT ? Number(env.PG_PORT) : undefined;
  return {
    host: env.PG_HOST,
    database: env.PG_DATABASE,
    user: env.PG_USER,
    password: env.PG_PASSWORD,
    ...(Number.isSafeInteger(port) && port > 0 && { port }),
    ...(Number.isSafeInteger(max) && max > 0 && { max }),
  };
};

// Publishes a notification payload on a validated PostgreSQL LISTEN/NOTIFY
// channel. Payloads are bounded below PostgreSQL's 8000-byte limit.
const notify = async ({ database, channel = "blossm_updates", payload }) => {
  schema(channel);
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  if (Buffer.byteLength(text, "utf8") > MAX_NOTIFY_BYTES)
    throw new RangeError(
      `PostgreSQL NOTIFY payload exceeds ${MAX_NOTIFY_BYTES} UTF-8 bytes.`,
    );
  await query({
    database,
    text: "SELECT pg_notify($1, $2)",
    values: [channel, text],
  });
};

// Opens a dedicated non-pooled pg.Client subscribed to one LISTEN channel,
// reconnecting with jittered exponential backoff after drops and invoking
// onReconnect once re-subscribed so callers can signal clients to resync.
const listen = async ({
  connection,
  channel = "blossm_updates",
  onMessage,
  onReconnect,
  onError,
  backoffMs = 500,
  maxBackoffMs = 15_000,
}) => {
  const quotedChannel = schema(channel);
  let closed = false;
  let client;
  let reconnectTimer;
  let attempts = 0;

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    const delay =
      Math.min(backoffMs * 2 ** attempts, maxBackoffMs) +
      Math.floor(Math.random() * 250);
    attempts++;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = undefined;
      if (closed) return;
      try {
        await start(true);
      } catch (err) {
        onError?.(err);
        scheduleReconnect();
      }
    }, delay);
    reconnectTimer.unref?.();
  };

  const start = async (isReconnect) => {
    const next = new deps.Client(connection);
    let retired = false;
    const retire = (err) => {
      if (retired) return;
      retired = true;
      if (client === next) client = undefined;
      if (err) onError?.(err);
      next.end().catch(() => {});
      scheduleReconnect();
    };
    next.on("notification", (msg) => {
      if (msg.channel === channel && typeof msg.payload === "string")
        onMessage?.(msg.payload);
    });
    next.on("error", retire);
    next.on("end", () => retire());
    await next.connect();
    if (closed) {
      await next.end().catch(() => {});
      return;
    }
    await next.query(`LISTEN ${quotedChannel}`);
    client = next;
    attempts = 0;
    if (isReconnect) onReconnect?.();
  };

  await start(false);

  return {
    close: async () => {
      closed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      const active = client;
      client = undefined;
      if (active) {
        try {
          await active.query(`UNLISTEN ${quotedChannel}`);
        } catch {
          // Connection already closed.
        }
        await active.end().catch(() => {});
      }
    },
  };
};

export {
  connect,
  query,
  createTransaction,
  stream,
  identifier,
  schema,
  envConnection,
  notify,
  listen,
};
