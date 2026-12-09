import assert from "node:assert/strict";
import { once } from "node:events";

import { load } from "./load.js";
import projectionBuild from "../../utils/merge_cli_template/src/write_build/projection.js";
import pushed from "../../utils/merge_cli_template/template/base_test/pubsub.js";
import createServer from "../../../procedures/server/index.js";
import serverDeps from "../../../procedures/server/deps.js";
import play from "../../../procedures/projection/play/index.js";

// One notice a projection can never play, and what happens to the notices
// around it.
//
// What is real: the generated projection's main function, the projection
// procedure's handler for a pushed notice, the server and error middleware
// every service is composed of, each notice built by the event store's own
// builder, and the delivery policy read from the subscription this
// projection's build creates.
//
// What stands in: Pub/Sub. The stand-in below does three things Pub/Sub is
// documented to do and nothing else. It pushes every notice it still holds,
// in whatever order it is told and at once. It takes an answer in the 200s
// as an acknowledgement and anything else as a failed attempt. And it moves
// a notice that has failed the policy's number of attempts to the dead
// letters, with the name of the subscription it came from.
//
// What this shows: the service fails a poison notice every time without
// ever acknowledging it, holds nothing between requests that makes a later
// notice wait or fail, and with the deployed policy the poison ends in the
// dead letters unchanged.
//
// What it does not show: that Pub/Sub applies the policy, the waits between
// attempts, that Pub/Sub's count of attempts is only approximate, the grants
// forwarding needs, the view store, or anything a redrive does.
const subscription = () => {
  const [create] = projectionBuild({
    strict: true,
    procedure: "projection",
    name: "cards",
    operationHash: "hash",
    serviceName: "us-east1-cards-hash",
    region: "us-east1",
    computeUrlId: "id",
    project: "project",
    events: [{ domain: "bird", service: "animals", actions: ["chirp"] }],
  })
    .flat()
    .filter(
      (step) =>
        step.args?.includes("subscriptions") &&
        step.args.includes("--topic=chirp.bird.animals"),
    );
  const flag = (name) =>
    create.args
      .find((arg) => arg.startsWith(`--${name}=`))
      ?.slice(name.length + 3);
  return {
    name: create.args[create.args.indexOf("create") + 1],
    maxDeliveryAttempts: Number(flag("max-delivery-attempts")),
    deadLetterTopic: flag("dead-letter-topic"),
  };
};

const pubsub = ({ url, policy }) => {
  let held = [];
  const deadLetters = [];
  const attempts = new Map();
  return {
    deadLetters,
    attempts,
    held: () => held.map(({ event }) => event.headers.root),
    publish: (event) => held.push({ event, body: pushed(event) }),
    // One push of everything still held, in the order `ordered` gives.
    deliver: async (ordered = (notices) => notices) => {
      const round = ordered([...held]);
      const answers = await Promise.all(
        round.map((notice) =>
          fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(notice.body),
          }).then(({ status }) => status),
        ),
      );
      round.forEach((notice, i) => {
        const { root } = notice.event.headers;
        const count = (attempts.get(root) ?? 0) + 1;
        attempts.set(root, count);
        const acknowledged = answers[i] >= 200 && answers[i] < 300;
        if (acknowledged || count >= policy.maxDeliveryAttempts)
          held = held.filter((other) => other != notice);
        if (!acknowledged && count >= policy.maxDeliveryAttempts)
          deadLetters.push({
            topic: policy.deadLetterTopic,
            data: notice.body.message.data,
            attributes: {
              CloudPubSubDeadLetterSourceSubscription: policy.name,
            },
          });
      });
      return answers;
    },
  };
};

describe("A projection notice that can never be played", function () {
  this.timeout(20000);

  const event = (root) => ({
    hash: `hash-of-${root}`,
    headers: {
      root,
      action: "chirp",
      domain: "bird",
      service: "animals",
      network: "some.network",
      committed: "2026-12-09T00:00:00.000Z",
    },
  });

  let listener, updates, played, policy, queue;
  beforeEach(async () => {
    updates = [];
    played = [];
    const projection = await load("blossm/src/projection/deploy/src/index.js", {
      projection: (options) => options,
      config: { name: "cards" },
      process: { env: { NODE_ENV: "local", NAME: "cards" } },
      handlers: {
        animals: {
          bird: async ({ state, id }) => {
            played.push(id);
            // Wrong for this root every time it is played, not only once.
            if (state.poison) throw new Error("This state cannot be shown.");
            return { id, update: { label: state.label } };
          },
        },
      },
      viewStore: () => ({
        set: () => ({
          update: async (args) => {
            updates.push(args);
            return { statusCode: 204 };
          },
          delete: async () => {},
        }),
      }),
      command: () => ({ set: () => ({ issue: async () => {} }) }),
      fact: () => ({ set: () => ({ stream: async () => {} }) }),
      logger: { error: () => {} },
      gcpToken: () => {},
      nodeExternalToken: () => {},
      gcpSecret: { get: () => {} },
      gcpQueue: { enqueue: () => {} },
      composeUpdate: (update) => update,
    });
    let app;
    createServer({
      prehook: (value) => {
        app = value;
      },
    }).post(
      play({
        mainFn: projection.mainFn,
        // The root's state as its event store would give it.
        aggregateFn: async ({ root, domain, service }) => ({
          headers: { root, domain, service },
          state: { poison: root == "poison", label: root },
        }),
      }),
    );
    app.use(serverDeps.errorMiddleware);
    listener = app.listen(0, "127.0.0.1");
    await once(listener, "listening");
    policy = subscription();
    queue = pubsub({
      url: `http://127.0.0.1:${listener.address().port}/`,
      policy,
    });
  });
  afterEach(async () => {
    listener.closeAllConnections();
    await new Promise((resolve) => listener.close(resolve));
  });

  it("is given the attempts and the dead letters its subscription is created with", () => {
    assert.deepEqual(policy, {
      name: "cards-projection-hash-chirp.bird.animals",
      maxDeliveryAttempts: 20,
      deadLetterTopic: "event-dead-letters",
    });
  });

  // Pub/Sub promises no order, so the two are sent in either order, and in
  // both without waiting for the first to be answered.
  for (const [order, ordered] of [
    ["after", (notices) => notices],
    ["before", (notices) => notices.reverse()],
  ])
    it(`reaches the dead letters while a notice pushed ${order} it is played`, async () => {
      const poison = event("poison");
      queue.publish(poison);
      // The poison fails for a while with nothing else to play.
      for (let i = 0; i < 3; i++)
        assert.deepEqual(await queue.deliver(ordered), [500]);

      // A later notice arrives while the poison is still held.
      queue.publish(event("later"));
      const answers = await queue.deliver(ordered);
      assert.deepEqual([...answers].sort(), [204, 500]);
      assert.deepEqual(queue.held(), ["poison"]);
      assert.equal(queue.attempts.get("later"), 1);
      assert.deepEqual(queue.deadLetters, []);

      // The poison goes on failing until the policy's last attempt.
      let rounds = 4;
      while (queue.held().length) {
        assert.deepEqual(await queue.deliver(ordered), [500]);
        assert(++rounds <= policy.maxDeliveryAttempts);
      }
      assert.equal(queue.attempts.get("poison"), 20);
      assert.equal(played.filter((root) => root == "poison").length, 20);
      // It is in the dead letters as it was published, and says where from.
      assert.deepEqual(queue.deadLetters, [
        {
          topic: "event-dead-letters",
          data: pushed(poison).message.data,
          attributes: {
            CloudPubSubDeadLetterSourceSubscription:
              "cards-projection-hash-chirp.bird.animals",
          },
        },
      ]);

      // And a notice after all of that is played as any other.
      queue.publish(event("last"));
      assert.deepEqual(await queue.deliver(ordered), [204]);

      // Only the notices that could be played wrote a view, once each.
      assert.deepEqual(
        updates.map(({ id }) => id),
        ["later", "last"],
      );
    });
});
