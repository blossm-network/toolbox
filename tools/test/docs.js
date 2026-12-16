import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDocs } from "../docs.js";

const fixture = (docs) => {
  const root = mkdtempSync(join(tmpdir(), "blossm-docs-"));
  try {
    for (const [file, text] of Object.entries(docs)) {
      mkdirSync(join(root, file, ".."), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    return checkDocs(root, Object.keys(docs));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

test("tracked Markdown links, anchors and owner excerpts resolve", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const files = execFileSync("git", ["-C", root, "ls-files", "-z"], {
    encoding: "utf8",
  }).split("\0");
  assert.deepEqual(checkDocs(root, files), []);
});

test("links resolve to files and GitHub heading anchors", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "# A network built around another's core",
        "## What a deployment does",
        "## What a deployment does",
        "## `testing` may hold",
        "[a](#a-network-built-around-anothers-core) [b](#what-a-deployment-does-1)",
        "[c](#testing-may-hold) [d](pkg/README.md#local-stores) [e](/img.png)",
        "[f](https://example.test/#nothing) `[g](#inline-code)`",
        "```",
        "[h](#in-a-fence)",
        "```",
      ].join("\n"),
      "pkg/README.md":
        "## Local stores\n[up](../README.md#what-a-deployment-does)",
      "img.png": "",
    }),
    [],
  );
});

test("a missing file or heading is reported where it is linked", () => {
  assert.deepEqual(
    fixture({
      "README.md": "# Install\n[a](#todo)\n[b](missing.md)\n[c](other.md#gone)",
      "other.md": "# Here",
    }),
    [
      "README.md:2: #todo names no heading",
      "README.md:3: missing.md does not exist",
      "README.md:4: other.md#gone names no heading",
    ],
  );
});

test("owner-excerpt markers are unique and stand before a fenced block", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "<!-- owner-excerpt: init-core -->",
        "```sh",
        "blossm init",
        "```",
        "<!-- owner-excerpt: init-core -->",
        "```sh",
        "```",
        "<!-- owner-excerpt: loose -->",
        "",
        "```sh",
        "```",
        "<!-- owner-excerpt: Bad Id -->",
      ].join("\n"),
    }),
    [
      "README.md:5: owner-excerpt init-core repeated",
      "README.md:8: owner-excerpt loose is not followed by a fenced block",
      "README.md:12: malformed owner-excerpt marker",
    ],
  );
});
