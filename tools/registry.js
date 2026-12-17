// Reads from an npm registry. The tools that read one block on npm and Yarn
// between reads, longer than a registry keeps an idle connection open, so
// a read on a connection closed meanwhile is made once more, on a new one.
import assert from "node:assert/strict";

const closed = new Set(["UND_ERR_SOCKET", "ECONNRESET"]);

export const fetchFresh = async (url, init = {}) => {
  const read = () =>
    fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
  try {
    return await read();
  } catch (error) {
    if (!closed.has(error.cause?.code)) throw error;
    return read();
  }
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
