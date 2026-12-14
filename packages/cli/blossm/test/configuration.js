import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import yaml from "yaml";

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

const readers = new Function(
  `${generator.slice(generator.indexOf("const envRedisHost ="), generator.indexOf("const envPublicKeyUrl ="))}; return { envRedisHost, envRedisPort };`,
)();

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
      "us-east1-docker.pkg.dev/core-project/blossm",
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
  it("names no cache, which the generator reads as none", () => {
    const config = starter();
    assert(!("cache" in config.vendors) && !("cache" in config.defaults));
    const args = { config, env: "development" };
    assert.equal(readers.envRedisHost(args), undefined);
    assert.equal(readers.envRedisPort(args), undefined);
    config.vendors.cache = {
      redis: {
        host: { development: "redis.example.test" },
        port: { development: 6379 },
      },
    };
    assert.equal(readers.envRedisHost(args), "redis.example.test");
    assert.equal(readers.envRedisPort(args), 6379);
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
        assert.equal(command.protection, "none");
      }
      if (domain === "challenge")
        assert.equal(config.commands[0].key, "challenge");
    });
  }
});
