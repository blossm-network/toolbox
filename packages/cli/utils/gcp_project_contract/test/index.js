import assert from "node:assert/strict";

import { capabilities, operations, prerequisites } from "../index.js";

const name = "gcr.io/cloud-builders/gcloud";

describe("The project contract", () => {
  it("gives every capability one of the three owners", () => {
    for (const [id, owner] of Object.entries(capabilities))
      assert(["bootstrap", "deploy", "external"].includes(owner), id);
  });

  it("names only capabilities that are declared", () => {
    for (const [command, { needs, asks }] of Object.entries(operations))
      for (const need of [...needs, ...Object.values(asks).flat()])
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

  it("refuses a flag no one has declared, and counts what a declared one asks", () => {
    const deploy = (...flags) =>
      prerequisites({ name, args: ["run", "deploy", "service", ...flags] })[0]
        .needs;
    assert.throws(
      () => deploy("--add-volume=name=data"),
      /No one has said what `gcloud run deploy --add-volume` asks/,
    );
    // A network by its value: the services' asks what setup makes, any
    // other is a procedure's own. Clearing tags asks nothing.
    assert(deploy("--network=n", "--subnet=s").includes("vpcNetwork"));
    assert(!deploy("--network=n").includes("serviceNetwork"));
    assert(deploy("--network=blossm-services").includes("serviceNetwork"));
    assert(!deploy("--network=blossm-services").includes("vpcNetwork"));
    assert.deepEqual(
      deploy("--clear-network-tags"),
      deploy("--subnet=s", "--vpc-egress=private-ranges-only"),
    );
    assert(deploy("--network-tags=t").includes("redisCache"));
    // No service is attached through a connector, or has its secrets
    // replaced as a whole.
    for (const flag of ["--vpc-connector=c", "--set-secrets=A=b:1"])
      assert.throws(() => deploy(flag), /No one has said what/);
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
      ["gcloud pubsub topics describe", "gcloud kms keys create"],
    );
    // One given all of its arguments, and one that names its command itself.
    assert.deepEqual(
      commands({
        name,
        entrypoint: "bash",
        args: ["-c", 'gcloud "$$@" && exit 0', "--", "storage", "cp", "a", "b"],
      }),
      ["gcloud storage cp"],
    );
    assert.deepEqual(
      commands({
        name,
        entrypoint: "bash",
        args: [
          "-c",
          "gcloud dns record-sets describe name --zone=zone --type=A",
        ],
      }),
      ["gcloud dns record-sets describe"],
    );
    assert.deepEqual(
      commands({ name: "node:24@sha256:abc", entrypoint: "yarn", args: [] }),
      ["yarn"],
    );
  });
});
