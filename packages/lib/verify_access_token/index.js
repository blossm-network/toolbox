import deps from "./deps.js";

const positiveKeys = new Map();
const negativeKeys = new Map();
const FIVE_MINUTES = 5 * 60 * 1000;
const MAX_CACHED_KEYS = 100;
const isVersion = (version) => /^[1-9]\d{0,5}$/.test(version);

const cachePut = (map, id, entry) => {
  map.delete(id);
  if (map.size >= MAX_CACHED_KEYS) map.delete(map.keys().next().value);
  map.set(id, entry);
};

// Verifies against the key version a token names, fetched from `url`, which
// answers 404 for a version that is absent or no longer enabled. `algorithm`
// is the one the caller accepts, such as "ML-DSA-65".
export default ({ url, query = {}, cacheMilliseconds = FIVE_MINUTES }) =>
  async ({ message, signature, keyId, algorithm }) => {
    if (!isVersion(keyId)) return false;

    const extra = Object.keys(query).length ? JSON.stringify(query) : "";
    const id = extra ? `${url} ${extra} ${keyId}` : `${url} ${keyId}`;
    const now = Date.now();
    let hit = positiveKeys.get(id);
    if (!hit || now - hit.fetchedAt >= cacheMilliseconds) {
      const miss = negativeKeys.get(id);
      if (miss && now - miss.fetchedAt < cacheMilliseconds) return false;

      const response = await deps.get(url, {
        query: { ...query, version: keyId },
      });
      // Only a plain no reads as a no: an outage must not sign everyone out.
      if (response.statusCode != 200 && response.statusCode != 404)
        throw new Error(
          `The public key request answered ${response.statusCode}.`,
        );
      if (response.statusCode == 404) {
        positiveKeys.delete(id);
        cachePut(negativeKeys, id, { fetchedAt: Date.now() });
        return false;
      }
      const keyObject = deps.createPublicKey(JSON.parse(response.body).key);
      hit = { keyObject, fetchedAt: Date.now() };
      negativeKeys.delete(id);
      cachePut(positiveKeys, id, hit);
    }

    return (
      hit.keyObject.asymmetricKeyType.toUpperCase() == algorithm &&
      deps.verify(
        null,
        Buffer.from(message),
        hit.keyObject,
        Buffer.from(signature, "base64"),
      )
    );
  };
