import { isIP } from "node:net";
import { X509Certificate } from "node:crypto";
import deps from "./deps.js";

const CONNECT_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 1000;
// ponytail: after a failed command the local cache answers for this long, so a
// connected but unresponsive server costs one bounded wait, not one per call.
const COMMAND_FAILURE_PAUSE_MS = 5000;

// Messages name the field at fault and never its value.
const invalid = (reason) =>
  new Error(`Redis configuration is invalid: ${reason}.`);

const isCertificate = (pem) => {
  try {
    return typeof pem === "string" && !!new X509Certificate(pem);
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
  if (
    typeof host !== "string" ||
    !(isIP(host) || /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(host))
  )
    throw invalid("REDIS_CONNECTION host is not an address or host name");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw invalid("REDIS_CONNECTION port is not a port number");
  if (!Array.isArray(ca) || ca.length === 0 || !ca.every(isCertificate))
    throw invalid("REDIS_CONNECTION ca is not a list of PEM certificates");
  return { host, port, ca, password };
};

// An error's code or class says what failed. Its message can carry the
// endpoint, so it is never logged.
const kind = (error) =>
  [error?.code, error?.constructor?.name].find(
    (name) => typeof name === "string" && /^\w+$/.test(name),
  ) ?? "Error";

let client;
let reported = false;
let pausedUntil = 0;
const unavailable = (error) => {
  if (reported) return;
  reported = true;
  console.error(`Redis unavailable, caching locally (${kind(error)})`);
};

const configured = configuration(process.env);
if (configured) {
  const { host, port, ca, password } = configured;
  client = deps.redis.createClient({
    password,
    // A command fails at once while disconnected rather than waiting for a
    // reconnect.
    disableOfflineQueue: true,
    socket: {
      host,
      port,
      tls: true,
      ca,
      rejectUnauthorized: true,
      connectTimeout: CONNECT_TIMEOUT_MS,
    },
  });
  client.on("error", unavailable);
  client.on("ready", () => {
    reported = false;
    pausedUntil = 0;
    console.log("Redis ready");
  });
  client.connect().catch(unavailable);
}

// Runs a command against Redis. False means the local cache must answer.
const remotely = async (command) => {
  if (!client?.isReady || Date.now() < pausedUntil) return false;
  let timer;
  try {
    // The client bounds only a command's wait to be sent, not its reply.
    await Promise.race([
      command(),
      new Promise((resolve, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error(), { code: "ETIMEDOUT" })),
          COMMAND_TIMEOUT_MS,
        );
      }),
    ]);
    return true;
  } catch (error) {
    pausedUntil = Date.now() + COMMAND_FAILURE_PAUSE_MS;
    unavailable(error);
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

const writeObject = async (key, object, { seconds }) => {
  if (!Number.isInteger(seconds) || seconds <= 0)
    throw new TypeError("A cached object needs a positive whole TTL.");
  const stored = await remotely(() =>
    client.SET(key, JSON.stringify(object), {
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
  let object;
  const read = await remotely(async () => {
    object = JSON.parse(await client.GET(key)) ?? undefined;
  });
  return read ? object : fallbackEntry(key)?.value;
};

// Extends a live entry. Never creates or revives one.
const touch = async (key, { seconds }) => {
  if (await remotely(() => client.EXPIRE(key, seconds))) return;
  const entry = fallbackEntry(key);
  if (entry) entry.expiresAt = Date.now() + seconds * 1000;
};

export default {
  writeObject,
  readObject,
  touch,
};
