import assert from "node:assert/strict";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// The stand-in a build starts for a mocked dependency: the real file, with
// the real Express, answering over loopback HTTP.
const directory = fileURLToPath(
  new URL("../template/http_dependency/", import.meta.url),
);
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

describe("HTTP stand-in", function () {
  this.timeout(20000);
  let child;
  let url;
  const read = async (path, method = "GET") => {
    const response = await fetch(`${url}${path}`, {
      method,
      signal: AbortSignal.timeout(5000),
    });
    return [response.status, await response.text()];
  };

  before(async () => {
    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, ["index.js"], {
      cwd: directory,
      env: {
        PATH: process.env.PATH,
        PORT: `${port}`,
        MOCKS: JSON.stringify([
          { method: "get", path: "/zero", code: 200, response: 0 },
          { method: "get", path: "/number", code: 201, response: 404 },
          { method: "get", path: "/false", code: 200, response: false },
          { method: "get", path: "/text", code: 200, response: "" },
          { method: "get", path: "/bare" },
          { method: "post", path: "/bare", response: { made: true } },
          {
            method: "get",
            path: "/calls",
            response: { a: 1 },
            calls: [
              { code: 500 },
              { response: 0 },
              { code: 202, response: [] },
            ],
          },
        ]),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    await new Promise((resolve, reject) => {
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (chunk) => {
          output += chunk;
          if (output.includes("Dependency server started")) resolve();
        });
      child.once("exit", () => reject(new Error(output)));
    });
  });
  after(() => child?.kill());

  it("sends a number as the body, zero too, under the stated code", async () => {
    assert.deepEqual(await read("/zero"), [200, "0"]);
    assert.deepEqual(await read("/number"), [201, "404"]);
  });

  it("sends a false or empty response as it is", async () => {
    assert.deepEqual(await read("/false"), [200, "false"]);
    assert.deepEqual(await read("/text"), [200, ""]);
  });

  it("answers 200 for a mock that states no code", async () => {
    assert.deepEqual(await read("/bare"), [200, "{}"]);
    assert.deepEqual(await read("/bare", "POST"), [200, '{"made":true}']);
  });

  it("answers call by call, falling back to the mock's own answer", async () => {
    assert.deepEqual(await read("/calls"), [500, '{"a":1}']);
    assert.deepEqual(await read("/calls"), [200, "0"]);
    assert.deepEqual(await read("/calls"), [202, "[]"]);
  });
});
