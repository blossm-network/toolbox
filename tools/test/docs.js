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

test("reference links and Setext headings are checked like the others", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "Setext title",
        "============",
        "",
        "Second part",
        "-----------",
        "",
        "- a list item",
        "---",
        "",
        "[a][one] [b][two] [c][three] [d][four] [e][five]",
        "",
        "[one]: #setext-title",
        "[two]: other.md#second-part",
        "[three]: missing.md",
        "  [four]: <#a-list-item>",
        "[five]: other.md#not-setext",
      ].join("\n"),
      "other.md": "Second part\n---\n\nNot setext\n\n---\n",
    }),
    [
      "README.md:14: missing.md does not exist",
      "README.md:15: #a-list-item names no heading",
      "README.md:16: other.md#not-setext names no heading",
    ],
  );
});

const region = (id, ...body) => [
  `<!-- owner-excerpt:start ${id} -->`,
  ...body,
  `<!-- owner-excerpt:end ${id} -->`,
];

test("owner-excerpt regions hold a fence, prose or both", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        ...region("init-core", "```sh", "blossm init", "```"),
        "   " + region("indented", "text")[0],
        "   text",
        "   " + region("indented")[1],
        ...region("prose", "A table:", "", "| a |", "| - |"),
        "Mentioned as `<!-- owner-excerpt:start x -->` in code.",
      ].join("\n"),
      "other.md": region("elsewhere", "text").join("\n"),
    }),
    [],
  );
});

test("owner-excerpt markers are whole lines, paired, unnested and unique", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "<!-- owner-excerpt: old-form -->",
        "<!--owner-excerpt:start lookalike-->",
        "<!-- owner-excerpt:start Bad-Id -->",
        "Text <!-- owner-excerpt:start embedded -->",
        "<!-- owner-excerpt:start a --><!-- owner-excerpt:start a -->",
        ...region("outer", ...region("inner", "text")),
        "<!-- owner-excerpt:end stray -->",
        "```",
        "<!-- owner-excerpt:start fenced -->",
        "```",
        ...region("shared", "text"),
        "<!-- owner-excerpt:start unclosed -->",
      ].join("\n"),
      "other.md": region("shared", "text").join("\n"),
    }),
    [
      "README.md:1: malformed owner-excerpt marker",
      "README.md:2: malformed owner-excerpt marker",
      "README.md:3: malformed owner-excerpt marker",
      "README.md:4: malformed owner-excerpt marker",
      "README.md:5: malformed owner-excerpt marker",
      "README.md:7: owner-excerpt inner is inside outer",
      "README.md:10: owner-excerpt outer closes nothing open",
      "README.md:11: owner-excerpt stray closes nothing open",
      "README.md:13: owner-excerpt fenced is inside a fenced block",
      "README.md:18: owner-excerpt unclosed is not closed",
      "other.md:1: owner-excerpt shared is also at README.md:15",
    ],
  );
});

test("a fence closes only on a run of its own character at least as long", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "````md",
        "```",
        "<!-- owner-excerpt:start in-long-fence -->",
        "```",
        "~~~",
        "<!-- owner-excerpt:end in-long-fence -->",
        "````",
        "~~~~",
        "````",
        "[a](#hidden)",
        "~~~~",
        "[b](#gone)",
      ].join("\n"),
    }),
    [
      "README.md:3: owner-excerpt in-long-fence is inside a fenced block",
      "README.md:6: owner-excerpt in-long-fence is inside a fenced block",
      "README.md:12: #gone names no heading",
    ],
  );
});

test("multiline Setext headings and reference definitions are read whole", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "A heading that runs",
        "over two lines",
        "---",
        "",
        "[a][ok] [b][broken]",
        "",
        "[ok]:",
        "  #a-heading-that-runs-over-two-lines",
        "[broken]:",
        "  #over-two-lines",
      ].join("\n"),
    }),
    ["README.md:9: #over-two-lines names no heading"],
  );
});

test("a fence nested under a list item is code", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "1. A step:",
        "",
        "    ```sh",
        "    <!-- owner-excerpt:start in-list-fence -->",
        "    [a](#hidden)",
        "    ```",
        "",
        "    [b](#gone)",
      ].join("\n"),
    }),
    [
      "README.md:4: owner-excerpt in-list-fence is inside a fenced block",
      "README.md:8: #gone names no heading",
    ],
  );
});

test("every reference use names a defined label", () => {
  assert.deepEqual(
    fixture({
      "README.md": [
        "# Here",
        "[a][Defined  Label] [defined label][] [b][missing] [gone][]",
        "`[c][in-code]` and - [x] a checked item",
        "",
        "[defined label]: #here",
      ].join("\n"),
    }),
    [
      "README.md:2: [missing] is not defined",
      "README.md:2: [gone] is not defined",
    ],
  );
});

test("inline code of any backtick length is not read as links", () => {
  assert.deepEqual(
    fixture({
      "README.md": "``[a][undefined] uses a ` inside`` and ```[b](#nowhere)```",
    }),
    [],
  );
});

test("a definition with no destination defines nothing", () => {
  assert.deepEqual(
    fixture({
      "README.md": ["[a][empty]", "", "[empty]:", ""].join("\n"),
    }),
    ["README.md:1: [empty] is not defined"],
  );
});
