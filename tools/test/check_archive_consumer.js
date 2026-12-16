import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { failures, inspectBuild } from "../check_archive_consumer.js";

// A generated build in small: an entrypoint importing a template file and a
// @blossm package, which imports another the build's Yarn hoisted beside it.
// Kept as a file map, since node_modules is never committed.
const fixture = JSON.parse(
  readFileSync(
    new URL("../fixtures/archive_consumer_build.json", import.meta.url),
    "utf8",
  ),
);
const judged = (change = () => {}) => {
  const top = mkdtempSync(join(tmpdir(), "blossm-archive-fixture-"));
  try {
    for (const [file, contents] of Object.entries(fixture)) {
      mkdirSync(dirname(join(top, file)), { recursive: true });
      writeFileSync(join(top, file), contents);
    }
    change(top);
    const build = inspectBuild(top, { PATH: dirname(process.execPath) }, {});
    return failures({
      mode: "registry",
      kinds: { fixture: { ...build, locked: [], needs: {} } },
    });
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
};

test("an intact build passes the build inspection", () => {
  assert.deepEqual(judged(), []);
});

test("a build missing a required template file fails", () => {
  const found = judged((top) => rmSync(join(top, "route.js")));
  assert(
    found.includes(
      "fixture: unresolved index.js: ./route.js (ERR_MODULE_NOT_FOUND)",
    ),
    found.join("\n"),
  );
  assert(found.some((line) => line.startsWith("fixture: import fail")));
});

test("a package missing one runtime dependency fails, though Yarn hoisted it", () => {
  const found = judged((top) => {
    const manifest = join(top, "node_modules/@blossm/alpha/package.json");
    const { dependencies: _, ...rest } = JSON.parse(
      readFileSync(manifest, "utf8"),
    );
    writeFileSync(manifest, JSON.stringify(rest));
  });
  assert.deepEqual(found, [
    "fixture: undeclared node_modules/@blossm/alpha: @blossm/beta",
  ]);
});
