import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  check,
  pack,
  releaseDir,
  variants,
} from "../generated_build_release.js";
import { sri } from "../registry_stand_in.js";

test("every kind and store has a build variant", () =>
  assert.deepEqual(
    variants().map(({ kind, store }) => (store ? `${kind} ${store}` : kind)),
    [
      "command",
      "command-gateway",
      "event-store mongodb",
      "event-store postgres",
      "fact",
      "fact-gateway",
      "job",
      "projection",
      "view-composite",
      "view-gateway",
      "view-store mongodb",
      "view-store postgres",
    ],
  ));

// Exact base manifests at the workspace's versions, a registry lock for
// each variant and the HTTP stand-in, and release.json naming them.
test("the committed generated-build release is current", () =>
  assert.deepEqual(check(), []));

// Every file --write may change, as bytes.
const written = () =>
  [
    ...variants().map(({ baseConfig }) => baseConfig),
    ...readdirSync(releaseDir, { recursive: true })
      .map((file) => join(releaseDir, file))
      .filter((file) => file.endsWith(".json") || file.endsWith(".lock")),
  ]
    .sort()
    .map((file) => `${file} ${readFileSync(file, "base64")}`)
    .join("\n");

test("--write with another Yarn refuses before writing anything", () => {
  const bin = mkdtempSync(join(tmpdir(), "release-yarn-"));
  try {
    writeFileSync(join(bin, "yarn"), "#!/bin/sh\necho 1.0.0\n", {
      mode: 0o755,
    });
    const before = written();
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("../generated_build_release.js", import.meta.url),
        ),
        "--write",
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /the Yarn builds use/);
    assert.equal(written(), before);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

test("a release bundle holds each archive's bytes, named, versioned and without gitHead, and is never replaced", () => {
  const top = mkdtempSync(join(tmpdir(), "release-bundle-"));
  try {
    const at = (version) => {
      const dir = join(top, `pkg-${version}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "@blossm/bundle-test", version }),
      );
      return [{ name: "@blossm/bundle-test", dir }];
    };
    const bundle = join(top, "bundle");
    const records = pack(at("1.0.0"), bundle);
    assert.deepEqual(
      records.map(({ name, version, file }) => [name, version, file]),
      [["@blossm/bundle-test", "1.0.0", "blossm-bundle-test-1.0.0.tgz"]],
    );
    assert.equal(
      records[0].integrity,
      sri(readFileSync(join(bundle, records[0].file))),
    );
    assert.deepEqual(
      JSON.parse(readFileSync(join(bundle, "bundle.json"), "utf8")).records,
      records,
    );
    // The same archives again keep it; others are refused.
    assert.deepEqual(
      pack(
        at("1.0.0").map((p) => p),
        bundle,
      ),
      records,
    );
    assert.throws(
      () => pack(at("2.0.0"), bundle),
      /another release's archives/,
    );
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
