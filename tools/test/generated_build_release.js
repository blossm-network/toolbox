import { test } from "node:test";
import assert from "node:assert/strict";
import { check, variants } from "../generated_build_release.js";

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
