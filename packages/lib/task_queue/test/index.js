import assert from "node:assert/strict";
import { policy, terminalRetryCount, jobQueueName } from "../index.js";

describe("Task queue", () => {
  it("states one retry and logging policy", () => {
    assert.deepEqual(policy, {
      maxAttempts: 200,
      maxRetryDuration: "0s",
      minBackoff: "10s",
      maxBackoff: "3600s",
      maxDoublings: 8,
      logSamplingRatio: "1.0",
    });
  });
  it("counts the last attempt's retries from the attempts allowed", () => {
    assert.equal(terminalRetryCount, 199);
  });
  it("names a job's queue by whichever of service and domain it has", () => {
    assert.equal(
      jobQueueName({ name: "sweep", domain: "scene", service: "core" }),
      "job-core-scene-sweep",
    );
    assert.equal(
      jobQueueName({ name: "sweep", service: "core" }),
      "job-core-sweep",
    );
    assert.equal(jobQueueName({ name: "sweep" }), "job-sweep");
  });
});
