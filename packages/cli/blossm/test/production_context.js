import assert from "assert";
import fs from "fs";
import install from "../../utils/merge_cli_template/src/write_build/steps/yarn_install.js";

describe("Generated build steps", () => {
  it("installs production dependencies from the build lock and excludes workspace artifacts", () => {
    const template = new URL(
      "../../utils/merge_cli_template/template/",
      import.meta.url,
    );
    const dockerfile = fs.readFileSync(new URL("Dockerfile", template), "utf8");
    const ignored = fs
      .readFileSync(new URL(".dockerignore", template), "utf8")
      .trim()
      .split("\n");
    assert(dockerfile.includes("COPY package.json yarn.lock ./"));
    assert(
      dockerfile.includes(
        "RUN yarn install --production --frozen-lockfile --non-interactive\n",
      ),
    );
    assert(dockerfile.includes("USER node\n"));
    assert(dockerfile.includes('CMD ["node", "index.js"]'));
    assert(!dockerfile.includes("npm install"));
    for (const entry of [
      "node_modules",
      ".git",
      ".env",
      ".env.*",
      "test",
      "base_test",
      "build.yaml",
      "docker-compose.yaml",
      ".aws",
      ".gcloud",
      ".config/gcloud",
      "*.pem",
      "*.key",
      "*.p12",
      "npm-debug.log*",
      "yarn-error.log*",
      ".blossm-cloud-run-env.json",
    ]) {
      assert(ignored.includes(entry), entry);
    }
  });

  // Every install reads only the lock it is given: one that does not hold
  // what the manifest names fails, and nothing is resolved in a build.
  it("installs every build from its frozen lock", () => {
    assert.deepStrictEqual(install.args, [
      "install",
      "--frozen-lockfile",
      "--non-interactive",
    ]);
  });

  it("installs the HTTP stand-in from its frozen lock", () => {
    const dockerfile = fs.readFileSync(
      new URL(
        "../../utils/merge_cli_template/template/http_dependency/Dockerfile",
        import.meta.url,
      ),
      "utf8",
    );
    assert(dockerfile.includes("COPY package.json yarn.lock ./\n"));
    assert(
      dockerfile.includes(
        "RUN yarn install --production --frozen-lockfile --non-interactive\n",
      ),
    );
    assert(dockerfile.includes("USER node\n"));
    assert(dockerfile.includes('CMD ["node", "index.js"]'));
    assert(!dockerfile.includes("npm install"));
  });
});
