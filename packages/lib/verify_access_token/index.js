import deps from "./deps.js";

const keysets = new Map();
const negativeKids = new Map();
const FIVE_MINUTES = 5 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 30 * 1000;
const MAX_CACHED_SOURCES = 100;
const MAX_NEGATIVE_KIDS = 500;
const isKid = (kid) =>
  typeof kid == "string" && /^[a-z0-9-]+-[1-9]\d{0,5}$/.test(kid);

const cachePut = (map, id, entry, max) => {
  map.delete(id);
  if (map.size >= max) map.delete(map.keys().next().value);
  map.set(id, entry);
};

const parseJwks = (body) => {
  const parsed = JSON.parse(body);
  if (!parsed || !Array.isArray(parsed.keys))
    throw new Error("The JWKS response is malformed.");
  const keys = new Map();
  for (const jwk of parsed.keys) {
    if (
      !jwk ||
      typeof jwk != "object" ||
      jwk.kty != "AKP" ||
      typeof jwk.alg != "string" ||
      typeof jwk.kid != "string" ||
      !isKid(jwk.kid) ||
      typeof jwk.pub != "string" ||
      (jwk.use !== undefined && jwk.use != "sig")
    )
      continue;
    try {
      const keyObject = deps.createPublicKey({
        format: "jwk",
        key: { kty: jwk.kty, alg: jwk.alg, pub: jwk.pub },
      });
      keys.set(jwk.kid, { alg: jwk.alg, keyObject });
    } catch {
      // Ignore unrecognized/unsupported key entries in the same JWKS.
    }
  }
  return keys;
};

// Verifies against the namespaced `kid` a token names ("access-2"), looked up
// from a cached JWKS endpoint (`/.well-known/jwks.json`). `algorithm` is the
// one the caller accepts, such as "ML-DSA-65".
export default ({
  url,
  query = {},
  key,
  cacheMilliseconds = FIVE_MINUTES,
}) => {
  const extra = Object.keys(query).length ? JSON.stringify(query) : "";
  const sourceId = extra ? `${url} ${extra}` : url;

  const fetchKeyset = async () => {
    const response = await deps.get(url, {
      ...(Object.keys(query).length && { query }),
    });
    // Only a 200 or 404 is an authoritative answer: outages must not sign everyone out.
    if (response.statusCode != 200 && response.statusCode != 404)
      throw new Error(`The public key request answered ${response.statusCode}.`);
    const keys = response.statusCode == 404 ? new Map() : parseJwks(response.body);
    const entry = { keys, fetchedAt: Date.now() };
    cachePut(keysets, sourceId, entry, MAX_CACHED_SOURCES);
    return entry;
  };

  return async ({ message, signature, keyId, algorithm }) => {
    if (!isKid(keyId)) return false;
    if (key && !keyId.startsWith(`${key}-`)) return false;

    const now = Date.now();
    let set = keysets.get(sourceId);
    if (!set || now - set.fetchedAt >= cacheMilliseconds) {
      set = await fetchKeyset();
    }

    let hit = set.keys.get(keyId);
    if (!hit) {
      const negId = `${sourceId} ${keyId}`;
      const miss = negativeKids.get(negId);
      const cooldown = Math.min(REFRESH_COOLDOWN_MS, cacheMilliseconds);
      if (
        (!miss || now - miss.fetchedAt >= cacheMilliseconds) &&
        now - set.fetchedAt >= cooldown
      ) {
        set = await fetchKeyset();
        hit = set.keys.get(keyId);
      }
      if (!hit) {
        cachePut(negativeKids, negId, { fetchedAt: Date.now() }, MAX_NEGATIVE_KIDS);
        return false;
      }
    }

    return (
      hit.alg == algorithm &&
      hit.keyObject.asymmetricKeyType.toUpperCase() == algorithm &&
      deps.verify(
        null,
        Buffer.from(message),
        hit.keyObject,
        Buffer.from(signature, "base64"),
      )
    );
  };
};
