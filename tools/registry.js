// Reads from an npm registry.
import assert from "node:assert/strict";

// What `registry` publishes of a package at a version, its `dist`, or null
// where it answers that there is no such version. Any other answer fails.
export const versionDist = async (registry, name, version) => {
  const response = await fetch(`${registry}/${name}/${version}`, {
    signal: AbortSignal.timeout(30000),
  });
  if (response.status == 404 && /not found/i.test(await response.text()))
    return null;
  assert.equal(response.status, 200, `the registry on ${name}@${version}`);
  const { dist } = await response.json();
  assert(dist?.integrity, `the registry on ${name}@${version}: no integrity`);
  return dist;
};
