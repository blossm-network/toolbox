import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import yaml from "yaml";

import { noLegacyNetworking } from "../../utils/merge_cli_template/src/deployment_config.js";

const generator = readFileSync(
  new URL("../../utils/merge_cli_template/index.js", import.meta.url),
  "utf8",
);
const registryFn = generator.slice(
  generator.indexOf("const envBaseContainerRegistry ="),
  generator.indexOf("const envProject ="),
);
const selection = generator.slice(
  generator.indexOf("const baseContainerRegistery ="),
  generator.indexOf("const mainContainerName ="),
);
const registry = new Function(
  "blossmConfig",
  "env",
  "containerRegistery",
  `${registryFn}${selection}; return baseContainerRegistery;`,
);

// What `blossm init` writes for a network built around another's core:
// test/init.js holds init to this file exactly.
const starter = () =>
  yaml.parse(
    readFileSync(
      new URL("./fixtures/init/satellite/config.yaml", import.meta.url),
      "utf8",
    ),
  );

describe("Starter configuration contracts", () => {
  it("selects configured core registries without an unrelated base flag", () => {
    assert.equal(
      registry(starter(), "development", "local-registry"),
      "us-east1-docker.pkg.dev/example-core-development/blossm",
    );
    for (const env of ["production", "sandbox", "staging", "development"])
      for (const config of [
        {},
        { core: {} },
        { core: { registries: {} } },
        { core: { registries: { [env]: "" } } },
      ])
        assert.equal(registry(config, env, "local-registry"), "local-registry");
  });
  it("names no cache, no connector and no service network, which a deployment reads as none", () => {
    const config = starter();
    assert(!("cache" in config.vendors) && !("cache" in config.defaults));
    assert(!("vpcConnectors" in config.vendors.cloud.gcp));
    noLegacyNetworking(config);
    const setup = config.vendors.cloud.gcp.projectSetup?.development ?? {};
    assert(!("serviceNetworking" in setup));
  });
  for (const domain of ["session", "challenge"]) {
    it(`keeps the ${domain} gateway identity aligned with its directory`, () => {
      const config = yaml.parse(
        readFileSync(
          new URL(
            `../src/init/template_services/base/domains/${domain}/command_gateway/blossm.yaml`,
            import.meta.url,
          ),
          "utf8",
        ),
      );
      assert.equal(config.domain, domain);
      assert.equal(config.service, "core");
      assert.deepEqual(
        config.commands.map(({ name }) => name),
        // The core has no route that issues a challenge: `session.save` does.
        domain === "challenge"
          ? ["answer"]
          : ["start", "save", "change-scene", "terminate"],
      );
      for (const command of config.commands) {
        assert.equal(command.network, "$core");
        assert.equal(command.service, "core");
      }
      if (domain === "challenge")
        assert.equal(config.commands[0].key, "challenge");
    });
  }
});
