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
      for (const need of [
        ...needs,
        ...Object.values(asks).flatMap((entry) => entry.needs ?? entry),
      ])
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
    // A network is told apart by what comes with it, never by its name.
    const own = ["--subnet=s", "--vpc-egress=private-ranges-only"];
    for (const name of ["n", "blossm-services"]) {
      assert(!deploy(`--network=${name}`, ...own).includes("vpcNetwork"));
      const theirs = deploy(
        `--network=${name}`,
        ...own,
        "--clear-network-tags",
      );
      assert(theirs.includes("vpcNetwork"));
      assert(!theirs.includes("serviceNetwork"));
    }
    // The services' network, under the cache's tag or all traffic sent out.
    const out = deploy(
      "--network=blossm-services",
      "--vpc-egress=all-traffic",
      "--clear-network-tags",
    );
    assert(out.includes("serviceNetwork") && out.includes("fixedEgress"));
    assert(!out.includes("vpcNetwork"));
    assert(deploy("--network-tags=t").includes("serviceNetwork"));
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
