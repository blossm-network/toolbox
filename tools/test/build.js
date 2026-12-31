import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = new URL("../../build.yaml", import.meta.url);
const manifest = new URL("../../package.json", import.meta.url);

test("ordinary CI verifies frozen dependencies without release authority", () => {
  const build = readFileSync(source, "utf8");
  assert.doesNotMatch(build, /release:publish|npm\s+publish|NPM_TOKEN/);
  assert.match(build, /args: \["ci"\]/);
  assert.match(build, /args: \["run", "check-packages"\]/);
  assert.match(build, /HUSKY=0/);
  // The archive gate runs after the package checks, as a step of its own.
  assert.match(
    build,
    /args: \["run", "check-packages"\]\n {2}- name: \$_NODE_IMAGE\n {4}id: archive-consumer\n {4}entrypoint: npm\n {4}args: \["run", "check:archives:candidate"\]\n/,
  );
  const { scripts } = JSON.parse(readFileSync(manifest, "utf8"));
  assert.equal(
    scripts["check-packages"],
    "npm run runtime:check && npm run workspace:check && npm run lint && npm test",
  );
  // Once Lerna has rewritten the versions, before the commit and tag, the
  // release's archives are packed and its locks written through them, and
  // the candidate gate runs on that bundle; the published ones gate
  // declaring a release usable.
  assert.equal(scripts.preversion, "npm test");
  assert.equal(
    scripts.version,
    "node tools/generated_build_release.js --release && node tools/check_archive_consumer.js candidate --bundle .release-bundle && auto-changelog && git add CHANGELOG.md",
  );
  // Exactly the bundle's archives are uploaded, then used as published.
  assert.equal(
    scripts["release:publish"],
    "node tools/publish_bundle.js && npm run check:archives:registry",
  );
});
