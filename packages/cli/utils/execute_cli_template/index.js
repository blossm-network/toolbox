import normalize from "@blossm/normalize-cli";
import roboSay from "@blossm/robo-say";
import fs from "fs-extra";
import rootDir from "@blossm/cli-root-dir";
import path from "path";
import yaml from "yaml";
import gcpQueue from "@blossm/gcp-queue";
import { jobQueueName } from "@blossm/task-queue";
import { runtimeAccount } from "@blossm/merge-cli-template/src/deployment_config.js";

const envProject = ({ env, config }) => {
  switch (env) {
    case "production":
      return config.vendors.cloud.gcp.projects.production;
    case "sandbox":
      return config.vendors.cloud.gcp.projects.sandbox;
    case "staging":
      return config.vendors.cloud.gcp.projects.staging;
    case "development":
      return config.vendors.cloud.gcp.projects.development;
    default:
      return "";
  }
};

const envComputeUrlId = ({ env, config }) => {
  switch (env) {
    case "production":
      return config.vendors.cloud.gcp.computeUrlIds.production;
    case "sandbox":
      return config.vendors.cloud.gcp.computeUrlIds.sandbox;
    case "staging":
      return config.vendors.cloud.gcp.computeUrlIds.staging;
    case "development":
      return config.vendors.cloud.gcp.computeUrlIds.development;
    default:
      return "";
  }
};

const queueName = ({ config, data }) => {
  switch (config.procedure) {
    case "command":
      return `command-${config.service}-${config.domain}-${config.name}`;
    case "job":
      return jobQueueName(config);
    case "projection":
      return `projection${config.context ? `-${config.context}` : ""}-${
        config.name
      }-${data ? "play" : "replay"}`;
  }
};

const urlPath = ({ config, data }) =>
  config.procedure == "projection" && !data ? "replay" : "";

const execute = async (input, configFn, domain) => {
  const functionPath = path.resolve(
    process.cwd(),
    input.path || "",
    "blossm.yaml",
  );
  const blossmConfig = yaml.parse(fs.readFileSync(functionPath, "utf8"));

  if (domain && blossmConfig.procedure !== domain)
    throw new Error(
      `Expected a ${domain} procedure, found ${blossmConfig.procedure || "none"}.`,
    );

  const { operationHash, operationName } = configFn(blossmConfig);

  const rootConfig = rootDir.config();

  try {
    const project = envProject({
      config: rootConfig,
      env: input.env,
    });

    const computeUrlId = envComputeUrlId({
      config: rootConfig,
      env: input.env,
    });

    // The task is delivered as the procedure's own runtime identity, the one
    // caller its service always accepts. The operator needs leave to act as
    // that account. It is named as a deployment requires it to be.
    const serviceAccountEmail = runtimeAccount({
      env: input.env,
      config: rootConfig,
      procedure: blossmConfig,
    });

    await gcpQueue.enqueue({
      serviceAccountEmail,
      queue: queueName({ config: blossmConfig, data: input.data }),
      // Queues live beside their service: the deployment creates them there.
      location: input.region,
      computeUrlId,
      project,
    })({
      url: `https://${input.region}-${operationName}-${operationHash}-${computeUrlId}.${input.region}.run.app/${urlPath(
        {
          config: blossmConfig,
          data: input.data,
        },
      )}`,
      name: operationName,
      hash: operationHash,
      ...(input.data && { data: JSON.parse(input.data) }),
    });
  } catch (err) {
    process.exitCode = 1;
    throw err;
  }
};

export default ({ domain }) =>
  async (args, configFn) => {
    const blossmConfig = rootDir.config();
    const input = await normalize({
      entrypointType: "path",
      entrypointDefault: ".",
      args,
      flags: [
        {
          name: "env",
          type: String,
          short: "e",
          choices: ["production", "sandbox", "staging", "development"],
          default: blossmConfig.defaultEnv || "development",
        },
        {
          name: "data",
          type: String,
          short: "d",
        },
        {
          name: "region",
          type: String,
          short: "r",
          choices: [
            "asia-east1",
            "asia-east2",
            "asia-northeast1",
            "asia-northeast2",
            "asia-northeast3",
            "asia-south1",
            "asia-southeast1",
            "australia-southeast1",
            "europe-north1",
            "europe-west1",
            "europe-west2",
            "europe-west3",
            "europe-west4",
            "europe-west6",
            "northamerica-northeast1",
            "southamerica-east1",
            "us-central1",
            "us-east1",
            "us-east4",
            "us-west1",
            "us-west2",
            "us-west3",
            "us-west4",
          ],
          default:
            blossmConfig.vendors?.cloud?.gcp?.defaults?.region || "us-central1",
        },
      ],
    });

    console.log(roboSay(`Executing your ${domain.split("-").join(" ")}.`));
    await execute(input, configFn, domain);
  };
