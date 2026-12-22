import { isIP } from "node:net";
import { X509Certificate } from "node:crypto";
import deps from "./deps.js";

// One deadline for a connection to be ready: TCP, TLS and AUTH together.
const READY_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 1000;
// A retired connection is replaced after a wait that doubles up to the cap.
const RECONNECT_MS = 500;
const RECONNECT_CAP_MS = 30000;

// Messages name the field at fault and never its value.
const invalid = (reason) =>
  new Error(`Redis configuration is invalid: ${reason}.`);

// An IP literal, or dot-separated labels of letters, digits and inner hyphens
// whose last label is not a number (which would be a malformed IPv4 address).
const label = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const isHost = (host) => {
  if (typeof host !== "string") return false;
  if (isIP(host)) return true;
  const labels = host.split(".");
  return (
    host.length <= 253 &&
    labels.every((part) => label.test(part)) &&
    !/^\d+$/.test(labels.at(-1))
  );
};

// Complete PEM certificates and nothing else. Parsing alone would accept a
// certificate followed by anything.
const pemBlock =
  /-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*/g;
const isCertificates = (pem) => {
  if (typeof pem !== "string") return false;
  const blocks = pem.match(pemBlock) ?? [];
  if (blocks.length === 0 || blocks.join("") !== pem.trimStart()) return false;
  try {
    return blocks.every((block) => !!new X509Certificate(block));
  } catch {
    return false;
  }
};

// REDIS_CONNECTION is {"host": string, "port": integer, "ca": [PEM, ...]} and
// REDIS_PASSWORD the AUTH string. Both or neither: there is no plaintext or
// unauthenticated mode to fall into by leaving one out.
const configuration = ({
  REDIS_CONNECTION: connection,
  REDIS_PASSWORD: password,
}) => {
  if (connection === undefined && password === undefined) return;
  if (connection === undefined || password === undefined)
    throw invalid("REDIS_CONNECTION and REDIS_PASSWORD must be set together");
  if (password === "") throw invalid("REDIS_PASSWORD is empty");
  let parsed;
  try {
    parsed = JSON.parse(connection);
  } catch {
    throw invalid("REDIS_CONNECTION is not JSON");
  }
  const { host, port, ca } = parsed ?? {};
  if (!isHost(host))
    throw invalid("REDIS_CONNECTION host is not an address or host name");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw invalid("REDIS_CONNECTION port is not a port number");
  if (!Array.isArray(ca) || ca.length === 0 || !ca.every(isCertificates))
    throw invalid("REDIS_CONNECTION ca is not a list of PEM certificates");
  return { host, port, ca, password };
};

// An error's code or class says what failed. Its message can carry the
// endpoint, so it is never logged.
const kind = (error) =>
  [error?.code, error?.constructor?.name].find(
    (name) => typeof name === "string" && /^\w+$/.test(name),
  ) ?? "Error";

const timedOut = () => Object.assign(new Error(), { code: "ETIMEDOUT" });

// The connection in use, and how to retire it. A connection that fails, is
// not ready by its deadline or leaves a reply unanswered is destroyed, never
// reused: the client keeps a sent command queued until its reply, so a stalled
// connection would otherwise gather commands that could still run later. The
// client's own reconnecting is off, so this is the one place that reconnects.
let client;
let retire = () => {};
let retirements = 0;
let reported = false;
let refusalReported = false;
let closed = false;
let activeDeadline;
let reconnectTimer;
const unavailable = (error) => {
  if (reported) return;
  reported = true;
  console.error(`Redis unavailable, caching locally (${kind(error)})`);
};

const connect = ({ host, port, ca, password }) => {
  if (closed) return;
  const current = deps.redis.createClient({
    password,
    // A command fails at once while disconnected rather than waiting.
    disableOfflineQueue: true,
    socket: {
      host,
      port,
      tls: true,
      ca,
      rejectUnauthorized: true,
      connectTimeout: READY_TIMEOUT_MS,
      reconnectStrategy: false,
    },
  });
  const destroy = () => {
    try {
      current.destroy();
    } catch {
      // Already closed.
    }
  };
  const retireCurrent = (error) => {
    if (client !== current) return destroy();
    client = undefined;
    clearTimeout(deadline);
    if (activeDeadline === deadline) activeDeadline = undefined;
    destroy();
    if (closed) return;
    unavailable(error);
    reconnectTimer = setTimeout(
      () => {
        reconnectTimer = undefined;
        connect({ host, port, ca, password });
      },
      Math.min(RECONNECT_MS * 2 ** retirements++, RECONNECT_CAP_MS),
    ).unref();
  };
  const deadline = setTimeout(
    () => retireCurrent(timedOut()),
    READY_TIMEOUT_MS,
  ).unref();
  activeDeadline = deadline;
  client = current;
  retire = retireCurrent;
  current.on("error", retireCurrent);
  current.on("ready", () => {
    if (client !== current) return destroy();
    clearTimeout(deadline);
    if (activeDeadline === deadline) activeDeadline = undefined;
    reported = false;
    refusalReported = false;
    console.log("Redis ready");
  });
  current.connect().catch(retireCurrent);
};

const close = () => {
  closed = true;
  clearTimeout(activeDeadline);
  activeDeadline = undefined;
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  const current = client;
  client = undefined;
  retire = () => {};
  if (current) {
    try {
      current.destroy();
    } catch {
      // Already closed.
    }
  }
};

const configured = configuration(process.env);
if (configured) connect(configured);

// What the cache is used for. A caller names one of these itself, as a fixed
// word: never anything made from a key or a request, since it is logged.
const USES = ["connection-token", "permissions"];
const known = (use) => {
  if (!USES.includes(use))
    throw new TypeError(`A cache operation needs a use: ${USES.join(" or ")}.`);
};

// Counts since the last summary, and the summary: one line of JSON on standard
// output, which is one structured entry in Cloud Logging in every environment
// a service is deployed to. It carries counts and nothing else. It is written
// after the first cache operation and then by the first one at least five
// minutes after the last summary: there is no timer, so an idle or frozen
// instance writes nothing, and one that shuts down loses its last counts.
const SUMMARY_SECONDS = 300;
const zeroes = () =>
  Object.fromEntries(
    USES.map((use) => [
      use,
      { hits: 0, misses: 0, writes: 0, touches: 0, fallbacks: 0, refusals: 0 },
    ]),
  );
let counts = zeroes();
let summarizedAt;
const summarize = () => {
  const now = Date.now();
  // Never true before the first summary, which has no time to compare with.
  if (now - summarizedAt < SUMMARY_SECONDS * 1000) return;
  summarizedAt = now;
  const line = JSON.stringify({
    severity: "INFO",
    message: "redis_cache_summary",
    mode: configured ? "redis" : "local",
    cadenceSeconds: SUMMARY_SECONDS,
    uses: counts,
  });
  counts = zeroes();
  try {
    process.stdout.write(`${line}\n`);
  } catch {
    // A summary that cannot be written never fails the cache operation.
  }
};

// The local cache answers although Redis was configured.
const fallback = (use) => {
  if (configured) counts[use].fallbacks++;
  return false;
};

// Error replies that are about the server or the session, not the key: the
// connection is no longer authenticated or allowed, or the server cannot serve
// or accept writes just now. Staying on that connection would not get better,
// so these count as the connection failing.
const STATE_REPLIES = new Set([
  "NOAUTH",
  "WRONGPASS",
  "NOPERM",
  "LOADING",
  "READONLY",
  "MASTERDOWN",
  "CLUSTERDOWN",
  "MISCONF",
  "OOM",
  "NOREPLICAS",
]);
const isKeyReply = (error) =>
  error instanceof deps.redis.ErrorReply &&
  !STATE_REPLIES.has(String(error.message).split(" ")[0]);

// Redis answered, but not with what was asked for: an error reply, or a value
// this cache did not write. That is about one key, not the connection, so the
// connection stays and the key is simply not cached.
const refused = (use, error) => {
  counts[use].refusals++;
  if (refusalReported) return;
  refusalReported = true;
  console.error(`Redis refused a command, not caching it (${kind(error)})`);
};

// Runs a command against Redis. False means the local cache must answer:
// there is no ready connection, or this one failed and has been retired. True
// means Redis answered, whether or not it did what was asked.
const remotely = async (use, command) => {
  if (!client?.isReady) return fallback(use);
  const retireUsed = retire;
  let timer;
  try {
    // The client bounds only a command's wait to be sent, not its reply.
    await Promise.race([
      command(),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(timedOut()), COMMAND_TIMEOUT_MS);
      }),
    ]);
    // Only a command that worked shows the new connection is good. Being ready
    // does not: a server can accept a connection and then refuse every command,
    // and the wait before the next one must keep growing while it does.
    retirements = 0;
    return true;
  } catch (error) {
    if (isKeyReply(error)) {
      refused(use, error);
      return true;
    }
    // The connection failed. The local cache answers now and goes on answering
    // until a new connection is ready: a read sent to this one would not see
    // what was just cached locally.
    retireUsed(error);
    return fallback(use);
  } finally {
    clearTimeout(timer);
  }
};

const MAX_LOCAL_ENTRIES = 5000;
const fallbackObjectCache = new Map();
const fallbackEntry = (key) => {
  const entry = fallbackObjectCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    fallbackObjectCache.delete(key);
    return undefined;
  }
  // Refresh LRU recency on live reads/touches.
  fallbackObjectCache.delete(key);
  fallbackObjectCache.set(key, entry);
  return entry;
};
const fallbackWrite = (key, text, expiresAt) => {
  fallbackObjectCache.delete(key);
  if (fallbackObjectCache.size >= MAX_LOCAL_ENTRIES) {
    const now = Date.now();
    for (const [existingKey, existing] of fallbackObjectCache) {
      if (existing.expiresAt <= now) fallbackObjectCache.delete(existingKey);
      if (fallbackObjectCache.size < MAX_LOCAL_ENTRIES) break;
    }
    while (fallbackObjectCache.size >= MAX_LOCAL_ENTRIES)
      fallbackObjectCache.delete(fallbackObjectCache.keys().next().value);
  }
  fallbackObjectCache.set(key, { text, expiresAt });
};

// A zero or negative TTL would remove the entry rather than keep it.
const whole = (seconds) => {
  if (!Number.isInteger(seconds) || seconds <= 0)
    throw new TypeError("A cached object needs a positive whole TTL.");
};

// This cache keeps records, and nothing else: no list, number, text or null.
const shaped = (object) => {
  if (object === null || typeof object != "object" || Array.isArray(object))
    throw new TypeError("A cached object must be a record.");
  return object;
};

const writeObject = async (key, object, { seconds, use } = {}) => {
  known(use);
  whole(seconds);
  // A value that cannot be stored is the caller's to hear about, whichever
  // cache would have held it.
  shaped(object);
  const text = JSON.stringify(object);
  if (text === undefined)
    throw new TypeError("A cached object must be JSON-serializable.");
  counts[use].writes++;
  const stored = await remotely(use, () =>
    client.SET(key, text, {
      expiration: { type: "EX", value: seconds },
    }),
  );
  if (!stored) fallbackWrite(key, text, Date.now() + seconds * 1000);
  summarize();
};

const readObject = async (key, { use } = {}) => {
  known(use);
  let text;
  let value;
  const answered = await remotely(use, async () => {
    text = await client.GET(key);
  });
  if (!answered) {
    const entry = fallbackEntry(key);
    if (entry) value = JSON.parse(entry.text);
  } else
    try {
      // What was stored under the key is held to what this cache writes.
      // Anything else is not a value of its own, so it is refused and the
      // key is a miss: no hit is counted for work that was not saved.
      if (text != null) value = shaped(JSON.parse(text));
    } catch (error) {
      value = undefined;
      refused(use, error);
    }
  counts[use][value === undefined ? "misses" : "hits"]++;
  summarize();
  return value;
};

// Extends a live entry. Never creates or revives one.
const touch = async (key, { seconds, use } = {}) => {
  known(use);
  whole(seconds);
  counts[use].touches++;
  if (!(await remotely(use, () => client.EXPIRE(key, seconds)))) {
    const entry = fallbackEntry(key);
    if (entry) entry.expiresAt = Date.now() + seconds * 1000;
  }
  summarize();
};

const publish = async (channel, message) => {
  if (!configured || !client?.isReady) return false;
  const text = typeof message === "string" ? message : JSON.stringify(message);
  let timer;
  try {
    await Promise.race([
      client.publish(channel, text),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(timedOut()), COMMAND_TIMEOUT_MS);
      }),
    ]);
    return true;
  } catch (error) {
    retire(error);
    return false;
  } finally {
    clearTimeout(timer);
  }
};

const subscribe = async (channel, onMessage, { onReconnect, onError } = {}) => {
  if (!configured) return null;
  let stopped = false;
  let subscriber;
  let timer;
  let attempts = 0;

  const scheduleReconnect = () => {
    if (stopped || timer) return;
    const delay =
      Math.min(RECONNECT_MS * 2 ** attempts++, RECONNECT_CAP_MS) +
      Math.floor(Math.random() * 250);
    timer = setTimeout(async () => {
      timer = undefined;
      if (stopped) return;
      try {
        await start(true);
      } catch (err) {
        onError?.(err);
        scheduleReconnect();
      }
    }, delay);
    timer.unref?.();
  };

  const start = async (isReconnect) => {
    const next = deps.redis.createClient({
      password: configured.password,
      disableOfflineQueue: true,
      socket: {
        host: configured.host,
        port: configured.port,
        tls: true,
        ca: configured.ca,
        rejectUnauthorized: true,
        connectTimeout: READY_TIMEOUT_MS,
        reconnectStrategy: false,
      },
    });
    let retired = false;
    const retireSub = (err) => {
      if (retired) return;
      retired = true;
      if (subscriber === next) subscriber = undefined;
      if (err) onError?.(err);
      try {
        next.destroy();
      } catch {
        // Already closed.
      }
      scheduleReconnect();
    };
    next.on("error", retireSub);
    next.on("end", () => retireSub());
    await next.connect();
    if (stopped) {
      try {
        next.destroy();
      } catch {
        // Already closed.
      }
      return;
    }
    await next.subscribe(channel, (message) => onMessage?.(message));
    subscriber = next;
    attempts = 0;
    if (isReconnect) onReconnect?.();
  };

  await start(false);

  return {
    close: async () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      const active = subscriber;
      subscriber = undefined;
      if (active) {
        try {
          await active.unsubscribe(channel);
        } catch {
          // Already closed.
        }
        try {
          active.destroy();
        } catch {
          // Already closed.
        }
      }
    },
  };
};

export default {
  isConfigured: Boolean(configured),
  writeObject,
  readObject,
  touch,
  publish,
  subscribe,
  close,
};
