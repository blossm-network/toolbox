// Reads from an npm registry. The tools that read one block on npm and Yarn
// between reads, longer than a registry keeps an idle connection open, so
// transient socket closures, timeouts, and 5xx/429 responses on idempotent
// reads are retried with bounded exponential backoff.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

const RETRYABLE_CODES = new Set([
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ECONNREFUSED",
  "EAI_AGAIN",
]);

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

const isRetryableError = (error) =>
  error?.name === "TimeoutError" ||
  RETRYABLE_CODES.has(error?.code) ||
  RETRYABLE_CODES.has(error?.cause?.code);

const retryDelayMs = (attempt, baseDelayMs, response) => {
  const retryAfter = response?.headers?.get("retry-after");
  if (retryAfter && /^\d+$/.test(retryAfter.trim())) {
    return Math.min(5000, Number(retryAfter.trim()) * 1000);
  }
  const exp = baseDelayMs * 2 ** (attempt - 1);
  return exp + Math.floor(Math.random() * Math.max(1, baseDelayMs));
};

export const fetchFresh = async (
  url,
  init = {},
  { attempts = 4, baseDelayMs = 200 } = {},
) => {
  const method = (init.method || "GET").toUpperCase();
  const maxAttempts =
    method === "GET" || method === "HEAD" ? Math.max(1, attempts) : 1;

  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(30000),
      });
      if (attempt < maxAttempts && RETRYABLE_STATUSES.has(response.status)) {
        const delay = retryDelayMs(attempt, baseDelayMs, response);
        await response.body?.cancel?.().catch(() => {});
        await sleep(delay);
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isRetryableError(error)) throw error;
      await sleep(retryDelayMs(attempt, baseDelayMs));
    }
  }
  throw lastError;
};

// What `registry` publishes of a package at a version, its `dist`, or null
// where it answers that there is no such version. Any other answer fails.
export const versionDist = async (registry, name, version) => {
  const response = await fetchFresh(`${registry}/${name}/${version}`);
  if (response.status == 404 && /not found/i.test(await response.text()))
    return null;
  assert.equal(response.status, 200, `the registry on ${name}@${version}`);
  const { dist } = await response.json();
  assert(dist?.integrity, `the registry on ${name}@${version}: no integrity`);
  return dist;
};
