import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

import command from "../src/write_build/command.js";
import eventStore from "../src/write_build/event_store.js";
import job from "../src/write_build/job.js";
import projection from "../src/write_build/projection.js";
import viewStore from "../src/write_build/view_store.js";

const built = {
  strict: true,
  procedure: "some-procedure",
  name: "read",
  domain: "session",
  service: "core",
  context: "team",
  actions: [],
  region: "us-east1",
  project: "blossm-dev",
  serviceName: "us-east1-read-hash",
};

// The retry and logging policy, written out whole. Every queue has it.
const policy = [
  "--max-attempts=200",
  "--max-retry-duration=0s",
  "--min-backoff=10s",
  "--max-backoff=3600s",
  "--max-doublings=8",
  "--log-sampling-ratio=1.0",
];

// Every queue a deployment creates, by the procedure whose build owns it,
// with the rate and concurrency that are its own.
const families = [
  [eventStore, "event-store-core-session", [10, 100]],
  [eventStore, "event-store-core-session-create-block", [10, 100]],
  [viewStore, "view-store-team-read", [50, 100]],
  [projection, "projection-team-read-play", [50, 100]],
  [projection, "projection-team-read-replay", [1, 1]],
  [command, "command-core-session-read", [100, 100]],
  [job, "job-core-session-read", [100, 100]],
];

const queueSteps = (build, name, verb) =>
  build(built)
    .flat()
    .filter((step) => {
      const at = step.args?.indexOf(verb);
      return (
        at > 1 &&
        step.args[at - 2] == "tasks" &&
        step.args[at - 1] == "queues" &&
        step.args[at + 1] == name
      );
    });

// A step runs as Cloud Build runs it, against a stand-in for gcloud that
// records each call. `exists` is how it answers a describe.
const run = (step, { exists }) => {
  const bin = mkdtempSync(path.join(tmpdir(), "blossm-queue-"));
  try {
    const calls = path.join(bin, "calls");
    writeFileSync(
      path.join(bin, "gcloud"),
      `#!/bin/sh
echo "$*" >> "${calls}"
case "$*" in
  *" describe "*) exit ${exists ? 0 : 1} ;;
esac
exit 0
`,
      { mode: 0o755 },
    );
    const { status } = spawnSync(
      step.entrypoint == "bash" ? "/bin/bash" : path.join(bin, "gcloud"),
      // Cloud Build turns each doubled dollar into one before Bash runs.
      step.args.map((arg) => arg.replace(/\$\$/g, "$")),
      { env: { PATH: bin }, encoding: "utf8" },
    );
    assert.equal(status, 0);
    return readFileSync(calls, "utf8").trim().split("\n");
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
};

describe("Task queues", function () {
  // Each case spawns real shells, which outrun Mocha's 2s default under load.
  this.timeout(10000);

  for (const [build, name, [rate, concurrency]] of families) {
    const settings = [
      `--max-dispatches-per-second=${rate}`,
      `--max-concurrent-dispatches=${concurrency}`,
      ...policy,
    ];
    const created = `tasks queues create ${name} --location=us-east1 --project=blossm-dev ${settings.join(" ")} --quiet`;
    const updated = `tasks queues update ${name} --location=us-east1 ${settings.join(" ")} --project=blossm-dev --quiet`;

    it(`creates ${name} with the one retry and logging policy`, () => {
      const steps = queueSteps(build, name, "create");
      assert.equal(steps.length, 1);
      assert.deepEqual(run(steps[0], { exists: false }), [
        `tasks queues describe ${name} --location=us-east1 --project=blossm-dev`,
        created,
      ]);
    });

    it(`sets the policy again on ${name} when it is already there`, () => {
      const [create, ...none] = queueSteps(build, name, "create");
      const updates = queueSteps(build, name, "update");
      assert.equal(none.length, 0);
      assert.equal(updates.length, 1);
      // The queue is read and not created again, and then updated.
      assert.deepEqual(
        [create, updates[0]].flatMap((step) => run(step, { exists: true })),
        [
          `tasks queues describe ${name} --location=us-east1 --project=blossm-dev`,
          updated,
        ],
      );
    });
  }

  // A service reads the Cloud Tasks headers of a failed last attempt only
  // where no request arrives without an invoker's identity. That limits who
  // can write them to holders of the invoker role; it proves nothing more.
  it("keeps every service that answers a queue private", () => {
    for (const build of [eventStore, viewStore, projection, command, job]) {
      const steps = build(built).flat();
      const at = steps.findIndex(
        (step) => step.args?.[0] == "run" && step.args[1] == "deploy",
      );
      assert(steps[at].args.includes("--invoker-iam-check"));
      assert(steps[at].args.includes("--no-allow-unauthenticated"));
      // The variables it is deployed with are written by the step before.
      const variables = JSON.parse(
        Buffer.from(steps[at - 1].args.at(-1), "base64").toString(),
      );
      assert.equal(variables.PROCEDURE, built.procedure);
      assert(!Object.hasOwn(variables, "CLIENT_ADDRESS_HOPS"));
    }
  });

  it("leaves no queue of any build without the policy", () => {
    const names = [eventStore, viewStore, projection, command, job].flatMap(
      (build) =>
        build(built)
          .flat()
          .filter(
            (step) =>
              step.args?.includes("queues") &&
              (step.args.includes("create") || step.args.includes("update")),
          )
          .map((step) => {
            for (const flag of policy) assert(step.args.includes(flag), flag);
            return step.args[step.args.lastIndexOf("queues") + 2];
          }),
    );
    // Each of the seven is created and updated, and there is no eighth.
    assert.deepEqual(
      [...new Set(names)].sort(),
      families.map(([, name]) => name).sort(),
    );
    assert.equal(names.length, 14);
  });
});
