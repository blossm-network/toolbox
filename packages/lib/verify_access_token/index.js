import deps from "./deps.js";

const publicKeys = new Map();
const FIVE_MINUTES = 5 * 60 * 1000;
const MAX_CACHED_KEYS = 100;

// Verifies against the key version a token names, fetched from `url`, which
// answers 404 for a version that is absent or no longer enabled. `algorithm`
// is the one the caller accepts, such as "ML-DSA-65".
export default ({ url, cacheMilliseconds = FIVE_MINUTES }) =>
  async ({ message, signature, keyId, algorithm }) => {
    const id = `${url} ${keyId}`;
    let cached = publicKeys.get(id);
    if (!cached || Date.now() - cached.fetchedAt >= cacheMilliseconds) {
      const response = await deps.get(url, { query: { version: keyId } });
      // Only a plain no reads as a no: an outage must not sign everyone out.
      if (response.statusCode != 200 && response.statusCode != 404)
        throw new Error(
          `The public key request answered ${response.statusCode}.`,
        );
      cached = {
        ...(response.statusCode == 200 && {
          key: JSON.parse(response.body).key,
        }),
        fetchedAt: Date.now(),
      };
      publicKeys.delete(id);
      if (publicKeys.size >= MAX_CACHED_KEYS)
        publicKeys.delete(publicKeys.keys().next().value);
      publicKeys.set(id, cached);
    }
    if (!cached.key) return false;

    const key = deps.createPublicKey(cached.key);
    return (
      key.asymmetricKeyType.toUpperCase() == algorithm &&
      deps.verify(
        null,
        Buffer.from(message),
        key,
        Buffer.from(signature, "base64"),
      )
    );
  };
