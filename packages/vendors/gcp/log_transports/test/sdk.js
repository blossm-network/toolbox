import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { test } from "node:test";
import loggerTransports, { createLogTransports } from "../index.js";

const capture = (env) => {
  const lines = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString("utf8"));
      callback();
    },
  });
  return { logger: createLogTransports(env, stream), lines };
};

test("default export exposes Winston logger methods", () => {
  for (const method of ["debug", "info", "warn", "error", "verbose"])
    assert.equal(typeof loggerTransports[method], "function");
});

test("cloud environments emit single-line structured JSON with severity, serviceContext, and safe Error serialization", () => {
  const { logger, lines } = capture({
    NODE_ENV: "development",
    SERVICE: "core",
    DOMAIN: "session",
    NAME: "start",
    NETWORK: "blossm.network",
  });

  const circular = { label: "loop" };
  circular.self = circular;
  const err = Object.assign(new Error("boom"), { code: "EFAIL" });

  logger.error("Request failed", {
    err,
    circular,
    trace: "projects/p/traces/abc",
  });
  logger.warn("Slow query", { ms: 250 });
  logger.info("Ready");

  assert.equal(lines.length, 3);
  const first = JSON.parse(lines[0]);
  assert.equal(first.severity, "ERROR");
  assert.equal(first.message, "Request failed");
  assert.equal(first["logging.googleapis.com/trace"], "projects/p/traces/abc");
  assert.deepEqual(first.serviceContext, {
    name: "start",
    domain: "session",
    service: "core",
    network: "blossm.network",
    version: "0",
  });
  assert.equal(first.err.message, "boom");
  assert.equal(first.err.code, "EFAIL");
  assert.equal(first.circular.self, "[Circular]");

  assert.equal(JSON.parse(lines[1]).severity, "WARNING");
  assert.equal(JSON.parse(lines[2]).severity, "INFO");
});

test("local environment stays human-readable rather than Cloud Run JSON", () => {
  const { logger, lines } = capture({ NODE_ENV: "local" });
  logger.info("Local ready");
  assert.equal(lines.length, 1);
  assert.equal(lines[0].startsWith('{"severity"'), false);
  assert.ok(lines[0].includes("Local ready"));
});
