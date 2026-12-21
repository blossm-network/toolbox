import deps from "./deps.js";

const CACHE_TTL_MS = 50 * 60 * 1000;
const MAX_CACHED_TOKENS = 500;
const tokenCache = new Map();
const pendingFetches = new Map();

export const resetCache = () => {
  tokenCache.clear();
  pendingFetches.clear();
};

const readCached = (url) => {
  const entry = tokenCache.get(url);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    tokenCache.delete(url);
    return undefined;
  }
  tokenCache.delete(url);
  tokenCache.set(url, entry);
  return entry.token;
};

const writeCached = (url, token) => {
  tokenCache.delete(url);
  if (tokenCache.size >= MAX_CACHED_TOKENS) {
    const now = Date.now();
    for (const [key, entry] of tokenCache) {
      if (entry.expiresAt <= now) tokenCache.delete(key);
      if (tokenCache.size < MAX_CACHED_TOKENS) break;
    }
    while (tokenCache.size >= MAX_CACHED_TOKENS)
      tokenCache.delete(tokenCache.keys().next().value);
  }
  tokenCache.set(url, { token, expiresAt: Date.now() + CACHE_TTL_MS });
};

///https://cloud.google.com/run/docs/authenticating/service-to-service
export default async ({ name, hash }) => {
  const metadataServerTokenUrl =
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=";

  const headers = { "Metadata-Flavor": "Google" };

  const url = `https://${process.env.GCP_REGION}-${name}-${hash}-${process.env.GCP_COMPUTE_URL_ID}.${process.env.GCP_REGION}.run.app`;

  const cached = readCached(url);
  if (cached) return { token: cached, type: "Bearer" };

  let fetchPromise = pendingFetches.get(url);
  if (!fetchPromise) {
    fetchPromise = (async () => {
      const response = await deps.get(metadataServerTokenUrl + url, {
        headers,
      });
      if (response.statusCode >= 300 || !response.body) return null;
      writeCached(url, response.body);
      return response.body;
    })();
    pendingFetches.set(url, fetchPromise);
    fetchPromise.finally(() => {
      if (pendingFetches.get(url) === fetchPromise) pendingFetches.delete(url);
    });
  }

  const token = await fetchPromise;
  if (!token) return null;

  return { token, type: "Bearer" };
};
