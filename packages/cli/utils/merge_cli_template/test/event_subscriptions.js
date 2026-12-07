import assert from "node:assert/strict";
import projection from "../src/write_build/projection.js";

// A step that reads before it creates is a script and then its arguments. The
// script is `steps/ensure_resource.js`'s own, so only the arguments are held.
const pubsub = (steps) =>
  steps
    .flat()
    .filter((step) => JSON.stringify(step).includes("pubsub"))
    .map((step) =>
      step.entrypoint == "bash"
        ? { ...step, args: step.args.slice(step.args.indexOf("--")) }
        : step,
    );

const built = {
  procedure: "projection",
  name: "sessions",
  operationHash: "hash",
  serviceName: "us-east1-sessions-hash",
  region: "us-east1",
  computeUrlId: "abc123",
  project: "blossm-dev",
  strict: true,
};
const events = [
  { domain: "session", service: "core", actions: ["start", "upgrade"] },
  { domain: "scene", service: "core", actions: ["register"] },
];

// What a projection's build has always asked of Pub/Sub, written out whole:
// the grant that lets a push reach it, and one subscription per action.
const subscription = ({ context, action, domain }) => {
  const name = `sessions${context ? `-${context}` : ""}-projection-hash-${action}.${domain}.core`;
  return {
    name: "gcr.io/cloud-builders/gcloud",
    entrypoint: "bash",
    // After the script that reads before it creates: its arguments.
    args: [
      "--",
      "pubsub",
      "subscriptions",
      "describe",
      name,
      "--project=blossm-dev",
      "pubsub",
      "subscriptions",
      "create",
      name,
      `--topic=${action}.${domain}.core`,
      "--push-endpoint=https://us-east1-sessions-hash-abc123.us-east1.run.app",
      "--push-auth-token-audience=https://us-east1-sessions-hash-abc123.us-east1.run.app",
      "--push-auth-service-account=cloud-run-pubsub-invoker@blossm-dev.iam.gserviceaccount.com",
      "--topic-project=blossm-dev",
      "--expiration-period=never",
      "--ack-deadline=60",
      "--project=blossm-dev",
      `--labels=procedure=projection,hash=hash,${
        context ? `context=${context},` : ""
      }name=sessions,store-domain=${domain},store-service=core`,
      "--quiet",
    ],
  };
};
const invocation = {
  name: "gcr.io/cloud-builders/gcloud",
  args: [
    "beta",
    "run",
    "services",
    "add-iam-policy-binding",
    "us-east1-sessions-hash",
    "--member=serviceAccount:cloud-run-pubsub-invoker@blossm-dev.iam.gserviceaccount.com",
    "--platform=managed",
    "--role=roles/run.invoker",
    "--project=blossm-dev",
    "--region=us-east1",
  ],
};

describe("Event subscriptions", () => {
  for (const context of [undefined, "team"])
    it(`leaves a projection's${context ? " with a context" : ""} as they were`, () => {
      assert.deepEqual(
        pubsub(projection({ ...built, events, ...(context && { context }) })),
        [
          invocation,
          subscription({ context, action: "start", domain: "session" }),
          subscription({ context, action: "upgrade", domain: "session" }),
          subscription({ context, action: "register", domain: "scene" }),
        ],
      );
    });

  it("asks nothing of Pub/Sub in a build that only tests", () => {
    assert.deepEqual(
      pubsub(projection({ ...built, events, strict: false })),
      [],
    );
  });
});
