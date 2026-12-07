import assert from "node:assert/strict";
import projection from "../src/write_build/projection.js";
import command from "../src/write_build/command.js";
import eventSubscriptions from "../src/write_build/event_subscriptions.js";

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
      // The check: what a subscription already of this name is read for.
      '--format=value[separator=" "](topic,pushConfig.pushEndpoint)',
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
      // And what it must be on and push to, to be reused.
      `projects/blossm-dev/topics/${action}.${domain}.core https://us-east1-sessions-hash-abc123.us-east1.run.app`,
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

  // A command's delivery differs from a projection's in every way below, and
  // a projection's must not move with it.
  const complete = {
    procedure: "command",
    name: "complete",
    domain: "challenge",
    service: "core",
    operationHash: "hash",
    serviceName: "us-east1-complete-hash",
    region: "us-east1",
    computeUrlId: "abc123",
    project: "blossm-dev",
    strict: true,
  };
  const agent =
    "serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com";
  const pushed = (action) => {
    const name = `complete-command-hash-${action}.challenge.core`;
    const endpoint = "https://us-east1-complete-hash-abc123.us-east1.run.app";
    return [
      {
        name: "gcr.io/cloud-builders/gcloud",
        entrypoint: "bash",
        args: [
          "--",
          "pubsub",
          "subscriptions",
          "describe",
          name,
          "--project=blossm-dev",
          '--format=value[separator=" "](topic,pushConfig.pushEndpoint)',
          "pubsub",
          "subscriptions",
          "create",
          name,
          `--topic=${action}.challenge.core`,
          `--push-endpoint=${endpoint}/_events/${action}.challenge.core`,
          `--push-auth-token-audience=${endpoint}`,
          "--push-auth-service-account=cloud-run-pubsub-invoker@blossm-dev.iam.gserviceaccount.com",
          "--topic-project=blossm-dev",
          "--expiration-period=never",
          "--ack-deadline=600",
          "--min-retry-delay=10s",
          "--max-retry-delay=600s",
          "--dead-letter-topic=event-dead-letters",
          "--dead-letter-topic-project=blossm-dev",
          "--max-delivery-attempts=20",
          "--project=blossm-dev",
          "--labels=procedure=command,hash=hash,domain=challenge,service=core,name=complete,store-domain=challenge,store-service=core",
          "--quiet",
          // What an existing subscription of this name must be on and push to.
          `projects/blossm-dev/topics/${action}.challenge.core ${endpoint}/_events/${action}.challenge.core`,
        ],
      },
      {
        name: "gcr.io/cloud-builders/gcloud",
        args: [
          "pubsub",
          "subscriptions",
          "add-iam-policy-binding",
          name,
          `--member=${agent}`,
          "--role=roles/pubsub.subscriber",
          "--project=blossm-dev",
          "--quiet",
        ],
      },
    ];
  };

  it("gives a command one subscription per event, with its own delivery and the shared dead letters", () => {
    const [issue, answer] = ["issue", "answer"].map(pushed);
    assert.deepEqual(
      pubsub(
        command({
          ...complete,
          events: [
            {
              domain: "challenge",
              service: "core",
              actions: ["issue", "answer"],
            },
          ],
        }),
      ),
      [
        // The push identity's one grant: to call this service.
        {
          ...invocation,
          args: invocation.args.with(4, "us-east1-complete-hash"),
        },
        // One topic and one pull subscription for the whole project.
        {
          name: "gcr.io/cloud-builders/gcloud",
          entrypoint: "bash",
          args: [
            "--",
            "pubsub",
            "topics",
            "describe",
            "event-dead-letters",
            "--project=blossm-dev",
            "pubsub",
            "topics",
            "create",
            "event-dead-letters",
            "--project=blossm-dev",
            "--quiet",
          ],
        },
        {
          name: "gcr.io/cloud-builders/gcloud",
          entrypoint: "bash",
          args: [
            "--",
            "pubsub",
            "subscriptions",
            "describe",
            "event-dead-letters",
            "--project=blossm-dev",
            "--format=value(topic)",
            "pubsub",
            "subscriptions",
            "create",
            "event-dead-letters",
            "--topic=event-dead-letters",
            "--topic-project=blossm-dev",
            "--expiration-period=never",
            "--message-retention-duration=31d",
            "--ack-deadline=600",
            "--project=blossm-dev",
            "--quiet",
            "projects/blossm-dev/topics/event-dead-letters",
          ],
        },
        {
          name: "gcr.io/cloud-builders/gcloud",
          args: [
            "pubsub",
            "topics",
            "add-iam-policy-binding",
            "event-dead-letters",
            `--member=${agent}`,
            "--role=roles/pubsub.publisher",
            "--project=blossm-dev",
            "--quiet",
          ],
        },
        issue[0],
        answer[0],
        issue[1],
        answer[1],
      ],
    );
  });

  it("asks nothing of Pub/Sub for a command without events, or in a build that only tests", () => {
    for (const given of [
      {},
      { events: undefined },
      { events: [] },
      {
        strict: false,
        events: [{ domain: "challenge", service: "core", actions: ["issue"] }],
      },
    ])
      assert.deepEqual(pubsub(command({ ...complete, ...given })), []);
  });

  it("refuses to reuse a subscription on another topic or that pushes somewhere else", () => {
    const [step] = command({
      ...complete,
      events: [{ domain: "challenge", service: "core", actions: ["issue"] }],
    })
      .flat()
      .filter((step) => step.args?.includes("--max-delivery-attempts=20"));
    // The script holds what it read to its last argument.
    assert.match(step.args[1], /refusing to replace it/);
    assert.equal(
      step.args.at(-1),
      "projects/blossm-dev/topics/issue.challenge.core https://us-east1-complete-hash-abc123.us-east1.run.app/_events/issue.challenge.core",
    );
    // A projection's and the dead letters' are held the same way.
    for (const other of [
      ...projection({ ...built, events }).flat(),
      ...command({
        ...complete,
        events: [{ domain: "challenge", service: "core", actions: ["issue"] }],
      }).flat(),
    ].filter(
      (step) =>
        step.entrypoint == "bash" &&
        step.args.includes("subscriptions") &&
        step.args.includes("create"),
    ))
      assert.match(other.args[1], /refusing to replace it/);
  });

  it("encodes a rule's id as one segment of the path it is pushed to", () => {
    const [step] = eventSubscriptions({
      events: [{ domain: "a/b", service: "c d", actions: ["e?f"] }],
      subscriber: complete,
      pathFn: ({ id }) => `/_events/${encodeURIComponent(id)}`,
    });
    assert.ok(
      step.args.includes(
        "--push-endpoint=https://us-east1-complete-hash-abc123.us-east1.run.app/_events/e%3Ff.a%2Fb.c%20d",
      ),
    );
  });
});
