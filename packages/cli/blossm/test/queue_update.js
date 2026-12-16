import { runtimeAccount } from "../../utils/merge_cli_template/src/deployment_config.js";
import arg from "arg";
import assert from "assert";
import path from "path";
import { UnknownFlag } from "../../utils/normalize_cli/unknown_flag.js";
import { load } from "./load.js";
import queueSettings from "../../utils/merge_cli_template/src/write_build/steps/queue_settings.js";
import jobBuild from "../../utils/merge_cli_template/src/write_build/job.js";
import jobRpc from "../../../rpc/job/index.js";
import rpcDeps from "../../../rpc/job/deps.js";
import { jobQueueName } from "../../../lib/task_queue/index.js";
import yaml from "yaml";
import { names as contractNames } from "@blossm/gcp-project-contract";
import gcpQueue from "@blossm/gcp-queue";

const buildDir = "utils/merge_cli_template/src/write_build";

describe("Generated build steps", () => {
  it("updates queues in the selected project with exactly the configured limit", async () => {
    const updateQueue = await load(`${buildDir}/steps/update_queue.js`, {
      queueSettings,
    });
    for (const limit of [1, 100]) {
      const step = updateQueue({
        name: "queue",
        project: "target-project",
        maxDispatchPerSecond: limit,
        maxConcurrentDispatches: limit,
      });
      assert.strictEqual(step.entrypoint, "gcloud");
      assert.deepStrictEqual(step.args.slice(0, 4), [
        "tasks",
        "queues",
        "update",
        "queue",
      ]);
      assert.deepStrictEqual(
        step.args.filter((arg) =>
          arg.startsWith("--max-concurrent-dispatches="),
        ),
        [`--max-concurrent-dispatches=${limit}`],
      );
      assert(step.args.includes("--project=target-project"));
      assert(!step.args.some((arg) => arg.includes("exit 0")));
    }
  });

  it("forwards the deployment project to every queue update", async () => {
    for (const procedure of [
      "command",
      "event_store",
      "job",
      "projection",
      "view_store",
    ]) {
      const source = await import("fs").then(({ default: fs }) =>
        fs.readFileSync(
          new URL(
            `../../utils/merge_cli_template/src/write_build/${procedure}.js`,
            import.meta.url,
          ),
          "utf8",
        ),
      );
      const names = [...source.matchAll(/^import (\w+) from/gm)].map(
        (match) => match[1],
      );
      const queueOptions = [];
      const generator = await load(`${buildDir}/${procedure}.js`, {
        ...Object.fromEntries(
          [...names, "jobQueueName"].map((name) => [
            name,
            name === "yarnInstall"
              ? {}
              : (options) => {
                  if (name === "updateQueue") queueOptions.push(options);
                  return {};
                },
          ]),
        ),
        names: contractNames,
      });
      generator({
        strict: true,
        project: "target-project",
        actions: [],
        events: [],
      });
      assert(queueOptions.length, procedure);
      for (const options of queueOptions)
        assert.strictEqual(options.project, "target-project", procedure);
    }
  });

  // A task waits where its deployment put the queue only if all three agree
  // on the name, so each is asked and none is trusted to be the others.
  it("names a job's queue the same in its deployment, its rpc and the CLI", async () => {
    for (const config of [
      { name: "sweep", domain: "scene", service: "core" },
      { name: "sweep", service: "core" },
      { name: "sweep", domain: "scene" },
      { name: "sweep" },
    ]) {
      const deployed = jobBuild({ ...config, strict: true })
        .flat()
        .filter(
          (step) =>
            step.args?.includes("queues") && step.entrypoint == "gcloud",
        )
        .map((step) => step.args[step.args.indexOf("update") + 1]);
      assert.strictEqual(deployed.length, 1);

      let addressed;
      const original = rpcDeps.rpc;
      rpcDeps.rpc = () => ({
        post: () => ({ in: () => ({ with: () => ({}) }) }),
      });
      try {
        jobRpc(config)
          .set({
            enqueue: {
              fn: ({ queue }) => {
                addressed = queue;
              },
            },
          })
          .trigger({});
      } finally {
        rpcDeps.rpc = original;
      }

      // `blossm job execute`, with only what it reads and sends stood in.
      // Its flags are read by normalize-cli itself.
      const refused = [];
      const normalize = await load("utils/normalize_cli/index.js", {
        arg,
        UnknownFlag,
        roboSay: (value) => value,
        chalk: { red: { bold: (value) => value } },
        inquirer: {},
        process: {
          exit: (status) => {
            throw new Error(`exit ${status}`);
          },
        },
        console: { error: (message) => refused.push(message) },
      });
      let executed;
      const execute = await load("utils/execute_cli_template/index.js", {
        runtimeAccount,
        normalize,
        roboSay: (value) => value,
        fs: {
          readFileSync: () =>
            yaml.stringify({
              ...config,
              procedure: "job",
              runtimeServiceAccounts: {
                development: "own-identity@project.iam.gserviceaccount.com",
              },
            }),
        },
        rootDir: {
          config: () => ({
            vendors: {
              cloud: {
                gcp: {
                  projects: { development: "project" },
                  computeUrlIds: { development: "id" },
                },
              },
            },
          }),
        },
        path,
        yaml,
        gcpQueue: {
          enqueue: ({ queue }) => {
            executed = queue;
            return async () => {};
          },
        },
        jobQueueName,
        console: { log: () => {} },
      });
      const run = (args) =>
        execute({ domain: "job" })(args, () => ({
          operationName: "name",
          operationHash: "hash",
        }));
      // There is no flag to send it to another queue.
      for (const flag of ["--queue", "-q"]) {
        await assert.rejects(run([flag, "other"]), /exit 1/);
        assert.equal(executed, undefined);
        assert.equal(refused.pop(), `unknown or unexpected option: ${flag}`);
      }
      await run(["-e", "development", "-r", "us-east1"]);

      assert.strictEqual(addressed, deployed[0]);
      assert.strictEqual(executed, deployed[0]);
      assert.strictEqual(deployed[0], jobQueueName(config));
      assert(!deployed[0].includes("--"), deployed[0]);
    }
  });

  // `blossm queue create`, down to the request Cloud Tasks is sent: a queue
  // made by hand has the policy a deployment's queues have.
  it("creates a queue by hand with the one retry and logging policy", async () => {
    const sent = [];
    const createQueue = gcpQueue.__client.createQueue;
    gcpQueue.__client.createQueue = async (request) => {
      sent.push(request);
      return [request.queue];
    };
    try {
      const create = await load("blossm/src/queue/create/index.js", {
        inquirer: { prompt: async () => ({}) },
        normalize: async () => ({
          env: "development",
          region: "us-east1",
          name: "by-hand",
        }),
        roboSay: (value) => value,
        gcpQueue,
        rootDir: {
          config: () => ({
            vendors: {
              cloud: { gcp: { projects: { development: "project" } } },
            },
          }),
        },
        console: { log: () => {} },
      });
      await create([]);
    } finally {
      gcpQueue.__client.createQueue = createQueue;
    }
    assert.deepStrictEqual(sent, [
      {
        parent: "projects/project/locations/us-east1",
        queue: {
          name: "projects/project/locations/us-east1/queues/by-hand",
          retryConfig: {
            maxAttempts: 200,
            maxRetryDuration: { seconds: 0 },
            minBackoff: { seconds: 10 },
            maxBackoff: { seconds: 3600 },
            maxDoublings: 8,
          },
          stackdriverLoggingConfig: { samplingRatio: 1 },
        },
      },
    ]);
  });
});
