import assert from "assert";
import { load } from "./load.js";
import routeNetwork from "../../utils/merge_cli_template/template/route_network.js";

describe("Generated gateway route networks", () => {
  const saved = {};
  beforeEach(() => {
    for (const key of ["CORE_NETWORK", "ENVIRONMENT_PREFIX"])
      saved[key] = process.env[key];
    process.env.CORE_NETWORK = "development.core.network";
    process.env.ENVIRONMENT_PREFIX = "development.";
  });
  afterEach(() => {
    for (const key in saved)
      if (saved[key] == undefined) delete process.env[key];
      else process.env[key] = saved[key];
  });
  const originKeyCheck = () => {};
  for (const [procedure, key] of [
    ["command_gateway", "commands"],
    ["fact_gateway", "facts"],
    ["view_gateway", "views"],
  ])
    it(`resolves the networks of a ${procedure}'s routes`, async () => {
      const gateway = await load(
        `blossm/src/${procedure}/deploy/src/index.js`,
        {
          gateway: (options) => options,
          config: {
            [key]: [
              { name: "core", network: "$core" },
              { name: "other", network: "other.network" },
              { name: "own" },
            ],
          },
          routeNetwork,
          process: { env: {} },
          optionalImport: async () => {},
          gcpToken: () => {},
          gcpSecret: {},
          keyClaims: () => {},
          nodeExternalToken: () => {},
          permissionsLookup: () => () => {},
          gcpStorage: {},
          terminatedSessionCheck: () => {},
          deletedSceneCheck: () => {},
          revokedKeyCheck: () => {},
          originKeyCheck,
        },
      );
      assert.deepStrictEqual(gateway[key], [
        // Exactly the core network of the deploy, never prefixed twice.
        { name: "core", network: "development.core.network" },
        { name: "other", network: "development.other.network" },
        { name: "own" },
      ]);
      // Every kind of gateway is given the check of a session's origin key.
      assert.strictEqual(gateway.originKeyCheckFn, originKeyCheck);
    });
});
