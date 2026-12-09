import assert from "node:assert/strict";
import projection from "../src/write_build/projection.js";
import command from "../src/write_build/command.js";
import eventSubscriptions from "../src/write_build/event_subscriptions.js";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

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

const agent =
  "serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com";

// The delivery every push subscription is created with, and that a redeploy
// sets again on one that is already there.
const delivery = [
  "--expiration-period=never",
  "--message-retention-duration=7d",
  "--ack-deadline=600",
  "--min-retry-delay=10s",
  "--max-retry-delay=600s",
  "--dead-letter-topic=event-dead-letters",
  "--dead-letter-topic-project=blossm-dev",
  "--max-delivery-attempts=20",
];

// One push subscription, written out whole, and then the grant that lets
// Pub/Sub take a dead letter off it.
const pushed = ({ name, topic, endpoint, path = "", labels }) => [
  {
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
      `--topic=${topic}`,
      `--push-endpoint=${endpoint}${path}`,
      `--push-auth-token-audience=${endpoint}`,
      "--push-auth-service-account=cloud-run-pubsub-invoker@blossm-dev.iam.gserviceaccount.com",
      "--topic-project=blossm-dev",
      ...delivery,
      "--project=blossm-dev",
      `--labels=${labels}`,
      "--quiet",
      // What is run instead when the subscription is already there.
      "pubsub",
      "subscriptions",
      "update",
      name,
      ...delivery,
      "--project=blossm-dev",
      "--quiet",
      // And what it must be on and push to, to be kept.
      `projects/blossm-dev/topics/${topic} ${endpoint}${path}`,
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

// What every procedure that runs on events asks for first: the grant that
// lets a push reach its service, then one topic and one pull subscription
// for the whole project and Pub/Sub's leave to publish to that topic.
const shared = (serviceName) => [
  {
    name: "gcr.io/cloud-builders/gcloud",
    args: [
      "beta",
      "run",
      "services",
      "add-iam-policy-binding",
      serviceName,
      "--member=serviceAccount:cloud-run-pubsub-invoker@blossm-dev.iam.gserviceaccount.com",
      "--platform=managed",
      "--role=roles/run.invoker",
      "--project=blossm-dev",
      "--region=us-east1",
    ],
  },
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
      // Retention and the deadline are set again on one already there.
      "pubsub",
      "subscriptions",
      "update",
      "event-dead-letters",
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
];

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
const projected = ({ context, action, domain }) =>
  pushed({
    name: `sessions${context ? `-${context}` : ""}-projection-hash-${action}.${domain}.core`,
    topic: `${action}.${domain}.core`,
    endpoint: "https://us-east1-sessions-hash-abc123.us-east1.run.app",
    labels: `procedure=projection,hash=hash,${
      context ? `context=${context},` : ""
    }name=sessions,store-domain=${domain},store-service=core`,
  });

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
const commanded = (action) =>
  pushed({
    name: `complete-command-hash-${action}.challenge.core`,
    topic: `${action}.challenge.core`,
    endpoint: "https://us-east1-complete-hash-abc123.us-east1.run.app",
    path: `/_events/${action}.challenge.core`,
    labels:
      "procedure=command,hash=hash,domain=challenge,service=core,name=complete,store-domain=challenge,store-service=core",
  });

describe("Event subscriptions", () => {
  // No command is deployed here: a projection's own build creates the dead
  // letters and grants Pub/Sub what moving a notice there takes.
  for (const context of [undefined, "team"])
    it(`gives a projection${context ? " with a context" : ""} the shared dead letters and a command's delivery`, () => {
      const subscriptions = [
        { context, action: "start", domain: "session" },
        { context, action: "upgrade", domain: "session" },
        { context, action: "register", domain: "scene" },
      ].map(projected);
      assert.deepEqual(
        pubsub(projection({ ...built, events, ...(context && { context }) })),
        [
          ...shared("us-east1-sessions-hash"),
          ...subscriptions.map(([subscription]) => subscription),
          ...subscriptions.map(([, grant]) => grant),
        ],
      );
    });

  it("asks nothing of Pub/Sub in a build that only tests", () => {
    assert.deepEqual(
      pubsub(projection({ ...built, events, strict: false })),
      [],
    );
  });

  it("gives a command one subscription per event, each pushed to its event's route, and the shared dead letters", () => {
    const [issue, answer] = ["issue", "answer"].map(commanded);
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
        ...shared("us-east1-complete-hash"),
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

  // The steps run as Cloud Build runs them, against a stand-in for gcloud
  // that records each call and answers a describe with `described`.
  const run = (step, described) => {
    const bin = mkdtempSync(path.join(tmpdir(), "blossm-subscription-"));
    try {
      const calls = path.join(bin, "calls");
      writeFileSync(
        path.join(bin, "gcloud"),
        `#!/bin/sh
echo "$*" >> "${calls}"
case "$*" in
  *" describe "*) ${described === undefined ? "exit 1" : `echo "${described}"`} ;;
esac
exit 0
`,
        { mode: 0o755 },
      );
      const { status, stderr } = spawnSync(
        "/bin/bash",
        // Cloud Build turns each doubled dollar into one before Bash runs.
        step.args.map((arg) => arg.replace(/\$\$/g, "$")),
        { env: { PATH: bin }, encoding: "utf8" },
      );
      return {
        status,
        stderr,
        calls: readFileSync(calls, "utf8").trim().split("\n"),
      };
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  };
  const subscriptionSteps = () =>
    [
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
    );

  it("sets the delivery of a push subscription that is already there on the same topic and endpoint", function () {
    this.timeout(10000);
    const [step] = projection({ ...built, events })
      .flat()
      .filter((step) => step.args?.includes("--max-delivery-attempts=20"));
    // All that is read of it is its topic and where it pushes, so one made
    // before it had a retry policy or dead letters reads the same.
    const { status, calls } = run(
      step,
      "projects/blossm-dev/topics/start.session.core https://us-east1-sessions-hash-abc123.us-east1.run.app",
    );
    assert.equal(status, 0);
    assert.equal(calls.length, 2);
    assert.match(calls[0], /^pubsub subscriptions describe /);
    assert.equal(
      calls[1],
      [
        "pubsub subscriptions update sessions-projection-hash-start.session.core",
        ...delivery,
        "--project=blossm-dev --quiet",
      ].join(" "),
    );
  });

  it("sets the retention and deadline of the dead letters' subscription that is already there", function () {
    this.timeout(10000);
    const [step] = projection({ ...built, events })
      .flat()
      .filter((step) => step.args?.includes("--format=value(topic)"));
    const { status, calls } = run(
      step,
      "projects/blossm-dev/topics/event-dead-letters",
    );
    assert.equal(status, 0);
    assert.deepEqual(calls.slice(1), [
      "pubsub subscriptions update event-dead-letters --expiration-period=never --message-retention-duration=31d --ack-deadline=600 --project=blossm-dev --quiet",
    ]);
  });

  it("creates a subscription that is not there, without an update", function () {
    this.timeout(10000);
    for (const step of subscriptionSteps()) {
      const { status, calls } = run(step);
      assert.equal(status, 0);
      assert.equal(calls.length, 2);
      assert.match(calls[1], /^pubsub subscriptions create /);
    }
  });

  it("refuses a subscription on another topic or that pushes somewhere else, and leaves it as it is", function () {
    this.timeout(10000);
    const steps = subscriptionSteps();
    // A projection's three, the command's one, and the dead letters' twice.
    assert.equal(steps.length, 6);
    for (const step of steps) {
      const expected = step.args.at(-1);
      const [topic, endpoint] = expected.split(" ");
      for (const described of [
        `${topic}-other${endpoint ? ` ${endpoint}` : ""}`,
        ...(endpoint ? [`${topic} ${endpoint}/elsewhere`, topic] : []),
      ]) {
        const { status, stderr, calls } = run(step, described);
        assert.equal(status, 1);
        assert.match(stderr, /refusing to replace it/);
        // Read, and nothing written.
        assert.equal(calls.length, 1);
      }
    }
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
