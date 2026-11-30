import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import yaml from "yaml";
import ensureRuntimeIdentity from "../ensure_runtime_identity.js";

const project = "blossm-dev";
const runtime = `start@${project}.iam.gserviceaccount.com`;
const buildIdentity = `build@${project}.iam.gserviceaccount.com`;

// Runs against a recording double: nothing here reaches gcloud.
const run = ({
  account = runtime,
  describe,
  withBuildIdentity = true,
  queues = false,
  refuseSelfGrant = false,
  unknownFor = 0,
  policy,
} = {}) => {
  const workingDir = mkdtempSync(path.join(tmpdir(), "blossm-identity-"));
  writeFileSync(
    path.join(workingDir, "build.yaml"),
    yaml.stringify({
      steps: [
        { name: "node", args: ["yarn"] },
        {
          name: "gcloud",
          args: [
            "run",
            "deploy",
            ...(account ? [`--service-account=${account}`] : []),
          ],
        },
        ...(queues
          ? [
              {
                name: "gcloud",
                args: [
                  "tasks",
                  "queues",
                  "add-iam-policy-binding",
                  "q",
                  "--role=roles/cloudtasks.enqueuer",
                ],
              },
            ]
          : []),
      ],
      ...(withBuildIdentity && {
        serviceAccount: `projects/${project}/serviceAccounts/${buildIdentity}`,
      }),
    }),
  );
  const calls = [];
  try {
    ensureRuntimeIdentity({
      workingDir,
      project,
      wait: () => {},
      execFileSync: (command, args) => {
        assert.equal(command, "gcloud");
        calls.push(args.join(" "));
        if (args[2] == "describe" && describe)
          throw Object.assign(new Error("failed"), { stderr: describe });
        if (args[2] == "get-iam-policy") return policy;
        if (args[0] == "projects") return "1234\n";
        if (args[2] == "add-iam-policy-binding" && unknownFor-- > 0)
          throw Object.assign(new Error("failed"), {
            stderr: `INVALID_ARGUMENT: Service account ${runtime} does not exist.`,
          });
        if (
          refuseSelfGrant &&
          args.includes(`--member=serviceAccount:${runtime}`)
        )
          throw Object.assign(new Error("failed"), {
            stderr: "PERMISSION_DENIED",
          });
      },
    });
  } finally {
    rmSync(workingDir, { recursive: true, force: true });
  }
  return calls;
};
const describeCall = `iam service-accounts describe ${runtime} --project=${project}`;
const createCall = `iam service-accounts create start --quiet --project=${project}`;

describe("Runtime identity before a deployment", () => {
  it("leaves an existing identity untouched", () => {
    assert.deepEqual(run(), [describeCall]);
  });

  it("creates a missing identity and lets the build identity deploy as it", () => {
    assert.deepEqual(
      run({ describe: "ERROR: NOT_FOUND: Unknown service account" }),
      [
        describeCall,
        createCall,
        `iam service-accounts add-iam-policy-binding ${runtime} --member=serviceAccount:${buildIdentity} --role=roles/iam.serviceAccountUser --condition=None --quiet --project=${project}`,
      ],
    );
  });

  it("only creates it when the build uses the project's default identity", () => {
    assert.deepEqual(run({ describe: "NOT_FOUND", withBuildIdentity: false }), [
      describeCall,
      createCall,
    ]);
  });

  it("changes nothing when it cannot tell whether the identity exists", () => {
    assert.deepEqual(run({ describe: "PERMISSION_DENIED" }), [describeCall]);
  });

  it("does nothing for a dry run or another project's identity", () => {
    assert.deepEqual(run({ account: null }), []);
    assert.deepEqual(
      run({
        account: "x@other.iam.gserviceaccount.com",
        describe: "NOT_FOUND",
      }),
      [],
    );
  });
  const selfGrant = `iam service-accounts add-iam-policy-binding ${runtime} --member=serviceAccount:${runtime} --role=roles/iam.serviceAccountUser --condition=None --quiet --project=${project}`;

  const look = `iam service-accounts get-iam-policy ${runtime} --format=json --project=${project}`;
  const bindings = (...members) =>
    JSON.stringify({
      bindings: [{ role: "roles/iam.serviceAccountUser", members }],
    });

  it("grants nothing on a redeploy that already has it", () => {
    assert.deepEqual(
      run({
        queues: true,
        refuseSelfGrant: true,
        policy: bindings(`serviceAccount:${runtime}`),
      }),
      [describeCall, look],
    );
    // Someone else's leave to act as it is not its own.
    assert(
      run({
        queues: true,
        policy: bindings(`serviceAccount:${buildIdentity}`),
      }).includes(selfGrant),
    );
    // Nor is leave that holds only under a condition.
    assert(
      run({
        queues: true,
        policy: JSON.stringify({
          bindings: [
            {
              role: "roles/iam.serviceAccountUser",
              members: [`serviceAccount:${runtime}`],
              condition: { expression: "false" },
            },
          ],
        }),
      }).includes(selfGrant),
    );
  });

  it("lets a service that queues tasks act as itself, new or existing", () => {
    assert.deepEqual(run({ queues: true }), [describeCall, look, selfGrant]);
    assert.equal(
      run({ queues: true, describe: "NOT_FOUND" }).at(-1),
      selfGrant,
    );
    // A service that queues nothing gets no such grant.
    assert(!run().includes(selfGrant));
    assert(!run({ describe: "NOT_FOUND" }).includes(selfGrant));
  });

  it("makes that grant for the project's default identity when none is named", () => {
    const fallback = "1234-compute@developer.gserviceaccount.com";
    assert.deepEqual(run({ account: null, queues: true }), [
      `projects describe ${project} --format=value(projectNumber)`,
      `iam service-accounts get-iam-policy ${fallback} --format=json --project=${project}`,
      `iam service-accounts add-iam-policy-binding ${fallback} --member=serviceAccount:${fallback} --role=roles/iam.serviceAccountUser --condition=None --quiet --project=${project}`,
    ]);
  });

  it("still makes it when it cannot tell whether the identity exists", () => {
    assert.equal(
      run({ queues: true, describe: "PERMISSION_DENIED" }).at(-1),
      selfGrant,
    );
  });

  it("waits for a new identity to be known before granting on it", () => {
    const calls = run({ queues: true, describe: "NOT_FOUND", unknownFor: 3 });
    // Three refusals, then the build identity's grant and the self grant.
    assert.equal(
      calls.filter((c) => c.includes("add-iam-policy-binding")).length,
      5,
    );
    assert.equal(calls.at(-1), selfGrant);
    // An identity that was already there gets one try, and never more than five.
    assert.throws(() => run({ queues: true, unknownFor: 1 }), /does not exist/);
    assert.throws(
      () => run({ queues: true, describe: "NOT_FOUND", unknownFor: 5 }),
      ({ stderr }) => /does not exist/.test(stderr),
    );
  });

  it("stops the deployment when that grant can't be made", () => {
    assert.throws(
      () => run({ queues: true, refuseSelfGrant: true }),
      /queues tasks as itself.*PERMISSION_DENIED/,
    );
  });
});
