import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import environmentName from "@blossm/node-external-token/environment_name.js";

import deployRun from "../src/write_build/steps/deploy_run.js";
import routeNetwork from "../template/route_network.js";

const source = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const slice = (from, to) =>
  source.slice(source.indexOf(from), source.indexOf(to));
const {
  envCoreNetwork,
  envPublicKeyUrl,
  envDependencyKeyEnvironmentVariables,
} = new Function(
  "environmentPrefix",
  "environmentName",
  `${slice(
    "const envDependencyKeyEnvironmentVariables =",
    "const envBaseContainerRegistry",
  )}${slice("const envCoreNetwork =", "const envComputeUrlId =")}
    return { envCoreNetwork, envPublicKeyUrl, envDependencyKeyEnvironmentVariables };`,
)(environmentPrefix, environmentName);

// What the deploy of a service writes as its environment.
const deployed = ({ env, config }) => {
  const [write] = deployRun({
    region: "us-east1",
    network: config.network,
    nodeEnv: env,
    envUriSpecifier: environmentPrefix(env, config),
    coreNetwork: envCoreNetwork({ env, config }),
    env: envDependencyKeyEnvironmentVariables({ env, config }),
  });
  return JSON.parse(Buffer.from(write.args.at(-1), "base64").toString());
};

// A gateway's route networks as its entrypoint resolves them at runtime.
const routed = (variables, network) => {
  const saved = { ...process.env };
  delete process.env.ENVIRONMENT_PREFIX;
  Object.assign(process.env, variables);
  try {
    return routeNetwork(network);
  } finally {
    for (const key in variables) delete process.env[key];
    Object.assign(process.env, saved);
  }
};

const keys = (env) => ({
  keys: { [env]: { root: "some-root", secretName: "some-secret" } },
});

describe("Cross-network names", () => {
  for (const { title, env, environmentPrefixes, prefix } of [
    {
      title: "a configured prefix",
      env: "development",
      environmentPrefixes: { development: "development." },
      prefix: "development.",
    },
    {
      title: "a configured sandbox prefix",
      env: "sandbox",
      environmentPrefixes: { sandbox: "sandbox." },
      prefix: "sandbox.",
    },
    {
      title: "production's empty prefix",
      env: "production",
      environmentPrefixes: { production: "" },
      prefix: "",
    },
  ])
    it(`names the same environment of another network with ${title}`, () => {
      const config = {
        network: "some.network",
        core: { network: "core.network" },
        environmentPrefixes,
        dependencies: {
          "core.network": keys(env),
          "other.network": keys(env),
        },
      };
      assert.equal(envCoreNetwork({ env, config }), `${prefix}core.network`);
      assert.equal(
        envPublicKeyUrl({ env, config }),
        `https://f.${prefix}core.network/.well-known/jwks.json`,
      );

      const variables = deployed({ env, config });
      assert.equal(variables.NETWORK, `${prefix}some.network`);
      assert.equal(variables.CORE_NETWORK, `${prefix}core.network`);
      assert.equal(variables.ENVIRONMENT_PREFIX, prefix || undefined);

      // The core network is never prefixed twice.
      assert.equal(routed(variables, "$core"), variables.CORE_NETWORK);
      assert.equal(
        routed(variables, "other.network"),
        `${prefix}other.network`,
      );

      // The node's credentials are found by the name a call uses.
      for (const network of ["$core", "other.network"]) {
        const name = environmentName(routed(variables, network));
        assert.equal(variables[`${name}_KEY_ROOT`], "some-root");
        assert.equal(variables[`${name}_KEY_SECRET_NAME`], "some-secret");
      }
    });

  it("gives a network that is its own core the names it has", () => {
    const config = {
      network: "some.network",
      environmentPrefixes: { development: "development." },
    };
    const variables = deployed({ env: "development", config });
    assert.equal(variables.CORE_NETWORK, variables.NETWORK);
    assert.equal(variables.CORE_NETWORK, "development.some.network");
    assert.equal(routed(variables, "$core"), variables.NETWORK);
    assert.equal(
      envPublicKeyUrl({ env: "development", config }),
      "https://f.development.some.network/.well-known/jwks.json",
    );
  });

  it("uses a route's network as written in a local build", () => {
    const local = { CORE_NETWORK: "local.core.network" };
    assert.equal(routed(local, "$core"), "local.core.network");
    assert.equal(routed(local, "other.network"), "other.network");
  });
});
