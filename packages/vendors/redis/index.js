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
const unavailable = (error) => {
  if (reported) return;
  reported = true;
  console.error(`Redis unavailable, caching locally (${kind(error)})`);
};

const connect = ({ host, port, ca, password }) => {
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
    destroy();
    unavailable(error);
    setTimeout(
      () => connect({ host, port, ca, password }),
      Math.min(RECONNECT_MS * 2 ** retirements++, RECONNECT_CAP_MS),
    ).unref();
  };
  const deadline = setTimeout(
    () => retireCurrent(timedOut()),
    READY_TIMEOUT_MS,
  ).unref();
  client = current;
  retire = retireCurrent;
  current.on("error", retireCurrent);
  current.on("ready", () => {
    if (client !== current) return destroy();
    clearTimeout(deadline);
    reported = false;
    refusalReported = false;
    console.log("Redis ready");
  });
  current.connect().catch(retireCurrent);
};

const configured = configuration(process.env);
if (configured) connect(configured);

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
const refused = (error) => {
  if (refusalReported) return;
  refusalReported = true;
  console.error(`Redis refused a command, not caching it (${kind(error)})`);
};

// Runs a command against Redis. False means the local cache must answer:
// there is no ready connection, or this one failed and has been retired. True
// means Redis answered, whether or not it did what was asked.
const remotely = async (command) => {
  if (!client?.isReady) return false;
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
      refused(error);
      return true;
    }
    // The connection failed. The local cache answers now and goes on answering
    // until a new connection is ready: a read sent to this one would not see
    // what was just cached locally.
    retireUsed(error);
    return false;
  } finally {
    clearTimeout(timer);
  }
};

const fallbackObjectCache = new Map();
const fallbackEntry = (key) => {
  const entry = fallbackObjectCache.get(key);
  if (entry && entry.expiresAt <= Date.now()) fallbackObjectCache.delete(key);
  return fallbackObjectCache.get(key);
};

// A zero or negative TTL would remove the entry rather than keep it.
const whole = (seconds) => {
  if (!Number.isInteger(seconds) || seconds <= 0)
    throw new TypeError("A cached object needs a positive whole TTL.");
};

const writeObject = async (key, object, { seconds }) => {
  whole(seconds);
  // A value that cannot be stored is the caller's to hear about, whichever
  // cache would have held it.
  const text = JSON.stringify(object);
  if (text === undefined)
    throw new TypeError("A cached object must be JSON-serializable.");
  const stored = await remotely(() =>
    client.SET(key, text, {
      expiration: { type: "EX", value: seconds },
    }),
  );
  if (!stored)
    fallbackObjectCache.set(key, {
      value: object,
      expiresAt: Date.now() + seconds * 1000,
    });
};

const readObject = async (key) => {
  let text;
  const answered = await remotely(async () => {
    text = await client.GET(key);
  });
  if (!answered) return fallbackEntry(key)?.value;
  try {
    return JSON.parse(text ?? null) ?? undefined;
  } catch (error) {
    refused(error);
  }
};

// Extends a live entry. Never creates or revives one.
const touch = async (key, { seconds }) => {
  whole(seconds);
  if (await remotely(() => client.EXPIRE(key, seconds))) return;
  const entry = fallbackEntry(key);
  if (entry) entry.expiresAt = Date.now() + seconds * 1000;
};

export default {
  writeObject,
  readObject,
  touch,
};
