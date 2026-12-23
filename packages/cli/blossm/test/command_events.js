import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as chai from "chai";
import yaml from "yaml";
import createPublication from "@blossm/event-store-create-publication";
import { load } from "./load.js";
import { deploy, fixture, profile } from "./postgres_deploy_fixture.js";

// The real deploy command on the workspace in ./fixtures/command_events: a
// command that runs on an event of its own domain's store. Nothing is
// submitted: the only `gcloud` is the fixture's recording double.
const answer = fixture(
  "command_events",
  "core/challenge/commands/answer",
  "command",
);
const [listened] = answer.procedure.events;
const scene = {
  procedure: "event-store",
  domain: "scene",
  service: "core",
  actions: ["register"],
};
// The same workspace with a second store in it.
const withScene = {
  ...answer,
  files: {
    ...answer.files,
    "../../../scene/event_store/blossm.yaml": yaml.stringify(scene),
  },
};
const sceneEvents = { domain: "scene", service: "core", actions: ["register"] };

const pubsub = (build) =>
  yaml
    .parse(build)
    .steps.filter((step) => step.args.includes("pubsub"))
    .map(({ args }) => {
      const from = args.includes("--") ? args.indexOf("--") + 1 : 0;
      const at = args.findIndex(
        (arg, i) => i >= from && !["pubsub", "beta"].includes(arg),
      );
      // "<kind> <name>" of what the step reads first or grants on.
      return [
        args[at],
        args[at + 1] == "describe" ? "ensure" : args[at + 1],
        args[at + 2],
      ].join(" ");
    });

describe("A command that declares the events it runs on", function () {
  this.timeout(60000);
  let root;
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-command-events-"));
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it("is built with its rules, its subscriptions and its event stores", () => {
    const { result, read, capture } = deploy(
      root,
      profile(),
      [],
      { events: [listened, sceneEvents] },
      withScene,
    );
    assert.equal(result.status, 0, result.stderr);

    // What the entrypoint mounts a route for, and the suite pushes to.
    const config = JSON.parse(read("config.json"));
    assert.deepEqual(config.rules, [
      {
        id: "answer.challenge.core",
        action: "answer",
        domain: "challenge",
        service: "core",
      },
      {
        id: "register.scene.core",
        action: "register",
        domain: "scene",
        service: "core",
      },
    ]);
    assert.match(read("index.js"), /rules: config\.rules/);
    for (const name of ["eventFn", "readStepFn", "commitStepFn"])
      assert.match(read("functions.js"), new RegExp(`\\b${name}:`));

    // Each store once, its own included, and each on PostgreSQL.
    assert.deepEqual(
      config.testing.dependencies.map(
        ({ procedure, domain, service }) => `${procedure} ${domain}.${service}`,
      ),
      ["event-store challenge.core", "event-store scene.core"],
    );
    const { services } = yaml.parse(read("docker-compose.yaml"));
    assert.deepEqual(Object.keys(services), [
      "main",
      "challenge-core",
      "scene-core",
      "postgres",
    ]);
    for (const [key, namespace] of [
      ["challenge-core", "core_challenge"],
      ["scene-core", "core_scene"],
    ]) {
      assert.equal(services[key].environment.PG_HOST, "postgres");
      assert.equal(services[key].environment.PG_NAMESPACE, namespace);
      assert.ok(services.main.depends_on.includes(key));
    }

    // One subscription per event, after the project's dead letters, and
    // Pub/Sub's own account let onto each.
    const build = read("build.yaml");
    const subscriptions = [
      "answer-command-hash-answer.challenge.core",
      "answer-command-hash-register.scene.core",
    ];
    assert.deepEqual(pubsub(build), [
      "topics ensure event-dead-letters",
      "subscriptions ensure event-dead-letters",
      "topics add-iam-policy-binding event-dead-letters",
      ...subscriptions.map((name) => `subscriptions ensure ${name}`),
      ...subscriptions.map(
        (name) => `subscriptions add-iam-policy-binding ${name}`,
      ),
    ]);
    for (const expected of [
      "--push-endpoint=https://us-east1-store-hash-abc123.us-east1.run.app/_events/answer.challenge.core",
      "--push-endpoint=https://us-east1-store-hash-abc123.us-east1.run.app/_events/register.scene.core",
      "--ack-deadline=600",
      "--min-retry-delay=10s",
      "--max-retry-delay=600s",
      "--max-delivery-attempts=20",
      "--dead-letter-topic=event-dead-letters",
      "--expiration-period=never",
    ])
      assert.ok(build.includes(expected), expected);
    // The push identity may call the command, and that is its only grant.
    const { steps } = yaml.parse(build);
    const pushIdentity = steps.filter((step) =>
      step.args.some((arg) => arg.includes("cloud-run-pubsub-invoker@")),
    );
    assert.deepEqual(
      pushIdentity
        .filter((step) => step.args.includes("add-iam-policy-binding"))
        .map(({ args }) => args.slice(0, 5).join(" ")),
      ["beta run services add-iam-policy-binding us-east1-store-hash"],
    );
    // The command's own identity may read from each store.
    const invoked = steps
      .filter(
        (step) =>
          step.args[0] == "run" &&
          step.args.includes("--role=roles/run.invoker"),
      )
      .map(({ args }) => args[3]);
    assert.equal(invoked.length, 3, invoked.join());
    assert.ok(invoked.some((name) => /event-store-core-challeng/.test(name)));
    assert.ok(invoked.some((name) => /event-store-core-scene/.test(name)));

    // The suite's own imports are declared, and its helper is beside it.
    const { devDependencies } = JSON.parse(read("package.json"));
    for (const name of [
      "@blossm/command-event",
      "@blossm/event-store-create-publication",
    ])
      assert.ok(devDependencies[name], name);
    assert.ok(fs.existsSync(path.join(capture, "base_test/pubsub.js")));
  });

  // The deployment's own refusal, apart from the project check's: the
  // builds above pass with the copy being assembled inside the workspace,
  // which is the procedure itself and never a second one.
  it("is refused before anything is built where another procedure of the workspace runs as the same account", () => {
    const runtimeServiceAccounts = {
      development: "shared@example-project.iam.gserviceaccount.com",
    };
    const { result, calls, capture } = deploy(
      root,
      profile(),
      [],
      { runtimeServiceAccounts },
      {
        ...answer,
        files: {
          ...answer.files,
          "../../../scene/event_store/blossm.yaml": yaml.stringify({
            ...scene,
            runtimeServiceAccounts,
          }),
        },
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /core\/challenge\/commands\/answer and core\/scene\/event_store name the same runtime service account for development\./,
    );
    assert(!`${result.stdout}${result.stderr}`.includes("shared@"));
    // Nothing was submitted, and no gcloud was run at all.
    assert.deepEqual(calls, []);
    assert(!fs.existsSync(capture));
  });

  it("is built with none of it when it declares no events", () => {
    const testing = {
      ...answer.procedure.testing,
      steps: answer.procedure.testing.steps.slice(0, 1),
    };
    const { result, read } = deploy(
      root,
      profile(),
      [],
      { events: undefined, testing },
      answer,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(pubsub(read("build.yaml")), []);
    assert.doesNotMatch(read("build.yaml"), /pubsub|dead-letter/);
    assert.ok(!("rules" in JSON.parse(read("config.json"))));
  });

  const mongo = profile({ defaults: { eventStore: "mongodb", cloud: "gcp" } });
  for (const [name, overrides, message, config = profile()] of [
    [
      "a member an entry does not hold",
      { events: [{ ...listened, id: "send-code" }] },
      "events[0].id is not read: an entry holds domain, service, actions, signal.",
    ],
    [
      "an entry with no actions",
      { events: [{ ...listened, actions: [] }] },
      "events[0].actions must hold at least one action.",
    ],
    [
      "an event stated twice",
      { events: [listened, listened] },
      "events[1].actions[0] is stated twice: answer.challenge.core.",
    ],
    [
      "a store that is not in the workspace",
      { events: [sceneEvents] },
      "events[0] names an event store that is not in this workspace: scene.core.",
    ],
    [
      "an action its store does not have",
      { events: [{ ...listened, actions: ["issue"] }] },
      "events[0].actions[0] is not an action of the challenge.core event store: issue.",
    ],
    [
      "event stores on MongoDB",
      {},
      "A command runs on events only when the event stores are PostgreSQL",
      mongo,
    ],
    [
      "a timeout longer than Pub/Sub waits",
      { timeout: "601s" },
      "is given at most 600 seconds, the longest Pub/Sub waits for a push: its timeout is 601s.",
    ],
    [
      "a rule written by hand",
      { rules: [{ id: "send-code" }] },
      "rules is not read: the build writes it from events.",
    ],
    [
      "a step for an event it does not run on",
      { events: [{ ...listened, actions: ["note"] }] },
      "testing.steps[1].event is not run: the command's events do not hold it",
    ],
  ])
    it(`is refused with ${name}, before anything is written or submitted`, () => {
      const { result, calls, remaining } = deploy(
        root,
        config,
        [],
        overrides,
        answer,
      );
      assert.notEqual(result.status, 0);
      assert.ok(
        (result.stderr + result.stdout).includes(message),
        result.stderr + result.stdout,
      );
      assert.deepEqual(calls, []);
      assert.deepEqual(remaining, []);
    });
});

// The command's generated suite, run for a step that states an event against
// a command and a store that answer as told.
describe("A command step that states an event", () => {
  const rule = {
    id: "answer.a/b.core",
    action: "answer",
    domain: "a/b",
    service: "core",
  };
  const stored = {
    hash: "stored-hash",
    headers: {
      root: "some-root",
      action: "answer",
      domain: "a/b",
      service: "core",
      network: "local.network",
      committed: "then",
    },
    payload: { code: "1" },
  };
  const main = () => {};
  const functions = { readStepFn: () => {}, commitStepFn: () => {} };

  const run = async ({ code = 204, answers = [], counts = [] } = {}) => {
    const seen = { added: [], posts: [], reruns: [], asked: [] };
    const cases = new Map();
    await load("blossm/src/command/deploy/src/base_test/integration/index.js", {
      chai,
      push: await load(
        "utils/merge_cli_template/template/base_test/pubsub.js",
        { createPublication },
      ),
      main,
      functions,
      rerun: async (given) => seen.reruns.push(given),
      config: {
        rules: [rule],
        testing: {
          dependencies: [
            { procedure: "event-store", domain: "a/b", service: "core" },
            { procedure: "http", host: "elsewhere" },
          ],
          steps: [
            {
              event: { action: "answer", domain: "a/b", service: "core" },
              root: "some-root",
              payload: { code: "1" },
              claims: { sub: "someone" },
              code,
            },
          ],
        },
      },
      process: { env: { MAIN_CONTAINER_NAME: "main", NETWORK: "n" } },
      console: { log: () => {} },
      describe: (_name, fn) => fn(),
      it: (name, fn) => cases.set(name, fn),
      createEvent: (event) => ({ made: event }),
      eventStore: (store) => {
        seen.asked.push(store);
        return {
          set: (settings) => ({
            add: async (data) => {
              seen.added.push({ settings, ...data });
              return { body: { events: [stored] } };
            },
          }),
          rootStream: async (fn) => fn({ root: "some-root" }),
          count: async () => ({
            body: { count: counts.length > 1 ? counts.shift() : counts[0] },
          }),
        };
      },
      request: {
        post: async (url, { body }) => {
          seen.posts.push({ url, body });
          return { statusCode: answers.shift() ?? code };
        },
      },
    });
    await cases.get("should return successfully")();
    return seen;
  };

  it("saves the event, pushes its notice four times to its route, then reruns the work", async () => {
    const { added, posts, reruns, asked } = await run({ counts: [3] });
    // The event is saved for real, and read back as stored.
    assert.deepEqual(added, [
      {
        settings: { claims: { sub: "someone" } },
        eventData: [
          {
            event: {
              made: {
                root: "some-root",
                payload: { code: "1" },
                action: "answer",
                domain: "a/b",
                service: "core",
                network: "n",
                context: {},
              },
            },
          },
        ],
        returnEvents: true,
      },
    ]);
    // Only the stores beside the command are counted.
    assert.ok(
      asked.every(
        ({ domain, service }) => `${domain}.${service}` == "a/b.core",
      ),
    );
    // The rule's id is one segment of the route.
    assert.deepEqual(
      posts.map(({ url }) => url),
      Array(4).fill("http://main/_events/answer.a%2Fb.core"),
    );
    // What is pushed is the store's own notice of the stored event.
    for (const { body } of posts)
      assert.deepEqual(
        JSON.parse(Buffer.from(body.message.data, "base64").toString()),
        createPublication(stored).data,
      );
    assert.equal(reruns.length, 1);
    const [{ options, rule: ran, event, countsFn }] = reruns;
    assert.deepEqual(options, { mainFn: main, rules: [rule], ...functions });
    assert.equal(ran, rule.id);
    assert.equal(event, stored);
    assert.deepEqual(await countsFn(), { "a/b.core": 3 });
  });

  it("fails when a repeated notice is answered otherwise", async () => {
    for (const answers of [
      [204, 503],
      [204, 204, 204, 400],
      [204, 204, 500, 204],
    ])
      await assert.rejects(run({ answers }), chai.AssertionError);
  });

  it("fails when a repeated notice writes an event", async () => {
    await assert.rejects(
      run({ counts: [3, 4] }),
      /events written by a repeated notice/,
    );
  });

  it("holds a notice that can never succeed to its code, once", async () => {
    const { posts, reruns } = await run({ code: 400 });
    assert.equal(posts.length, 1);
    assert.equal(reruns.length, 0);
    await assert.rejects(
      run({ code: 400, answers: [204] }),
      chai.AssertionError,
    );
  });
});
