import deps from "./deps.js";

let client;

if (process.env.REDIS_HOST && process.env.REDIS_PORT) {
  client = deps.redis.createClient({
    socket: {
      host: process.env.REDIS_HOST,
      port: process.env.REDIS_PORT,
    },
  });

  client.on("error", (error) => {
    console.error("Redis error", error);
  });
  client.on("connect", () => {
    console.log("Redis connected");
  });
  client.connect();
}

const fallbackObjectCache = new Map();

const writeObject = async (key, object, { seconds }) => {
  if (client && client.isReady) {
    await client.HSET(key, object);
    await client.EXPIRE(key, seconds);
  } else {
    fallbackObjectCache.set(key, {
      value: object,
      expiresAt: Date.now() + seconds * 1000,
    });
  }
};

const readObject = async (key) => {
  if (client && client.isReady) {
    return await client.HGETALL(key);
  }
  const entry = fallbackObjectCache.get(key);
  if (!entry) return;
  if (entry.expiresAt <= Date.now()) {
    fallbackObjectCache.delete(key);
    return;
  }
  return entry.value;
};

// Extends a live entry. Never creates or revives one.
const touch = async (key, { seconds }) => {
  if (client && client.isReady) {
    await client.EXPIRE(key, seconds);
  } else {
    const entry = fallbackObjectCache.get(key);
    if (entry && entry.expiresAt > Date.now())
      entry.expiresAt = Date.now() + seconds * 1000;
    else fallbackObjectCache.delete(key);
  }
};

export default {
  writeObject,
  readObject,
  touch,
};
