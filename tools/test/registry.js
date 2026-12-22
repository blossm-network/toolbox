import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fetchFresh, versionDist } from "../registry.js";

test("a read on a closed connection is made once more; a missing version is null, any other answer fails", async () => {
  let requests = 0;
  const server = createServer((request, response) => {
    requests++;
    // The first connection is closed under the read, as an idle one is.
    if (requests == 1) return request.socket.destroy();
    const version = request.url.split("/").at(-1);
    if (version == "1.0.0")
      return response.end(JSON.stringify({ dist: { integrity: "sha512-a" } }));
    response.writeHead(version == "2.0.0" ? 404 : 500);
    response.end(version == "2.0.0" ? '"version not found: 2.0.0"' : "");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const registry = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.deepEqual(await versionDist(registry, "@blossm/x", "1.0.0"), {
      integrity: "sha512-a",
    });
    assert.equal(requests, 2);
    assert.equal(await versionDist(registry, "@blossm/x", "2.0.0"), null);
    await assert.rejects(
      versionDist(registry, "@blossm/x", "3.0.0"),
      /the registry on @blossm\/x@3\.0\.0/,
    );
  } finally {
    server.close();
  }
});

test("fetchFresh retries multiple socket resets and transient 503 responses", async () => {
  let attempts = 0;
  const server = createServer((request, response) => {
    attempts++;
    if (attempts <= 2) return request.socket.destroy();
    if (attempts === 3) {
      response.writeHead(503);
      return response.end("temporarily unavailable");
    }
    response.writeHead(200);
    response.end("ok");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetchFresh(
      `${origin}/health`,
      {},
      { attempts: 4, baseDelayMs: 5 },
    );
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "ok");
    assert.equal(attempts, 4);
  } finally {
    server.close();
  }
});
