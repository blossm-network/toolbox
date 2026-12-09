import assert from "node:assert/strict";

import { capabilities, operations, prerequisites } from "../index.js";

const name = "gcr.io/cloud-builders/gcloud";

describe("The project contract", () => {
  it("gives every capability one of the three owners", () => {
    for (const [id, owner] of Object.entries(capabilities))
      assert(["bootstrap", "deploy", "external"].includes(owner), id);
  });

  it("names only capabilities that are declared", () => {
    for (const [command, { needs }] of Object.entries(operations))
      for (const need of needs)
        assert(need in capabilities, `${command}: ${need}`);
  });

  it("refuses a step that does something no one has declared", () => {
    for (const step of [
      {
        name,
        args: ["sql", "instances", "create", "blossm-pg", "--project=target"],
      },
      {
        name,
        entrypoint: "bash",
        args: ["-c", 'gcloud "$${@:1:3}"', "--", "redis", "instances", "list"],
      },
      {
        name,
        entrypoint: "bash",
        args: ["-c", "gcloud functions deploy thing"],
      },
      { name: "gcr.io/cloud-builders/gsutil", args: ["ls"] },
    ])
      assert.throws(() => prerequisites(step), /No one has said what/);
  });

  it("finds each command a step runs, however the step runs it", () => {
    const commands = (step) =>
      prerequisites(step).map(({ command }) => command);
    assert.deepEqual(
      commands({ name, args: ["run", "deploy", "service", "--region=r"] }),
      ["gcloud run deploy"],
    );
    // A script given two commands as slices of its arguments.
    assert.deepEqual(
      commands({
        name,
        entrypoint: "bash",
        args: [
          "-c",
          'if gcloud "$${@:1:4}"; then exit 0; else exec gcloud "$${@:5:4}"; fi',
          "--",
          ...["pubsub", "topics", "describe", "topic"],
          ...["kms", "keys", "create", "key"],
        ],
      }),
      ["gcloud pubsub topics", "gcloud kms keys"],
    );
    // One given all of its arguments, and one that names its command itself.
    assert.deepEqual(
      commands({
        name,
        entrypoint: "bash",
        args: ["-c", 'gcloud "$$@" && exit 0', "--", "storage", "cp", "a", "b"],
      }),
      ["gcloud storage"],
    );
    assert.deepEqual(
      commands({
        name,
        entrypoint: "bash",
        args: ["-c", "gcloud dns record-sets list --zone=zone"],
      }),
      ["gcloud dns record-sets"],
    );
    assert.deepEqual(
      commands({ name: "node:24@sha256:abc", entrypoint: "yarn", args: [] }),
      ["yarn"],
    );
  });
});
