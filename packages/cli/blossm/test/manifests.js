import assert from "node:assert/strict";
import { createRequire, isBuiltin } from "node:module";
import { fileURLToPath } from "node:url";
import {
  readFileSync,
  readdirSync,
  existsSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path, { sep } from "node:path";
import { parse } from "yaml";
import * as acorn from "acorn";
import layers from "@blossm/merge-cli-template/src/layers.js";
import scripts from "@blossm/merge-cli-template/src/package_scripts.js";
import { packageManifest } from "@blossm/merge-cli-template/src/package_manifest.js";

const json = (relative) =>
  JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8"));
describe("CLI and generated manifest contracts", () => {
  for (const [relative, names] of [
    ["../package.json", ["fs-extra", "inquirer"]],
    ["../../utils/test_cli_template/package.json", ["@blossm/robo-say"]],
    ["../src/event_store/deploy/src/base_config.json", ["@blossm/gcp-kms"]],
    ["../src/fact/deploy/src/base_config.json", ["localenv", "chai-datetime"]],
    ["../src/view_composite/deploy/src/base_config.json", ["localenv"]],
  ]) {
    it(`declares directly imported packages in ${relative}`, () => {
      const manifest = json(relative);
      const dependencies = {
        ...manifest.dependencies,
        ...manifest.devDependencies,
      };
      for (const name of names)
        assert.ok(dependencies[name], `${name} must be declared directly`);
    });
  }
  // A build is the generator's layers copied over each other, installed from
  // its base manifest merged with the scaffold's blossm.yaml. The image
  // installs only `dependencies` and leaves out what .dockerignore names.
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  // Each import's specifier, read from the syntax tree.
  const specifiers = (code) => {
    const found = [];
    const visit = (node) => {
      if (!node || typeof node.type != "string") return;
      if (
        [
          "ImportDeclaration",
          "ExportAllDeclaration",
          "ExportNamedDeclaration",
          "ImportExpression",
        ].includes(node.type) &&
        typeof node.source?.value == "string"
      )
        found.push(node.source.value);
      for (const value of Object.values(node))
        for (const child of [value].flat()) visit(child);
    };
    visit(acorn.parse(code, { sourceType: "module", ecmaVersion: "latest" }));
    return found;
  };
  const tree = (dirs) => {
    const files = {};
    for (const dir of dirs)
      for (const entry of readdirSync(dir, {
        recursive: true,
        withFileTypes: true,
      }))
        if (entry.isFile()) {
          const full = path.join(entry.parentPath, entry.name);
          files[path.relative(dir, full)] = full;
        }
    return files;
  };
  const gaps = (files, yaml = {}) => {
    const { dependencies: runtime, devDependencies } = packageManifest({
      config: yaml,
      baseConfig: JSON.parse(readFileSync(files["base_config.json"], "utf8")),
      release: {},
    });
    const all = { ...devDependencies, ...runtime };
    const ignored = files[".dockerignore"]
      ? readFileSync(files[".dockerignore"], "utf8").split("\n")
      : [];
    const testOnly = (file) => ignored.includes(file.split(sep)[0]);
    // A folder with its own manifest is a separate package.
    const packages = Object.keys(files)
      .filter((file) => path.basename(file) == "package.json")
      .map((file) => path.dirname(file) + sep);
    const suites = Object.values(scripts)
      .flatMap((script) => script.split(" "))
      .map((target) => target + sep);
    // Source ships and loads, hooks included. A test-only file loads when a
    // suite runs it or a loaded file imports it.
    const queue = Object.keys(files).filter(
      (file) =>
        file.endsWith(".js") &&
        !packages.some((p) => file.startsWith(p)) &&
        (!testOnly(file) || suites.some((suite) => file.startsWith(suite))),
    );
    const found = [];
    for (const file of queue) {
      for (const specifier of specifiers(readFileSync(files[file], "utf8"))) {
        if (specifier.startsWith(".")) {
          const target = path.join(path.dirname(file), specifier);
          if (files[target] && !queue.includes(target)) queue.push(target);
          continue;
        }
        if (isBuiltin(specifier)) continue;
        const name = specifier
          .split("/")
          .slice(0, specifier.startsWith("@") ? 2 : 1)
          .join("/");
        if (!(testOnly(file) ? all : runtime)[name])
          found.push(
            `${file} imports ${name}, not in ${testOnly(file) ? "the manifest" : "dependencies"}`,
          );
      }
    }
    return found;
  };
  it("reads imports by syntax and runtime ones against dependencies", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "blossm-manifest-"));
    try {
      writeFileSync(
        path.join(dir, "base_config.json"),
        JSON.stringify({ devDependencies: { tool: "*" } }),
      );
      writeFileSync(
        path.join(dir, "index.js"),
        '// import gone from "gone";\nBuffer.from("payload");\nArray.from("value");\nimport tool from "tool";\n',
      );
      assert.deepEqual(gaps(tree([dir])), [
        "index.js imports tool, not in dependencies",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  const scaffolds = readdirSync(src, { recursive: true })
    .filter(
      (file) =>
        file.endsWith("blossm.yaml") && file.split(sep).includes("init"),
    )
    .map((file) => path.dirname(path.join(src, file)));
  for (const scaffold of scaffolds) {
    const yaml = parse(
      readFileSync(path.join(scaffold, "blossm.yaml"), "utf8"),
    );
    // What a build of it installs is the CLI release's alone, named in the
    // kind's base manifest.
    it(`leaves ${path.relative(src, scaffold)} naming no packages`, () => {
      assert.equal(yaml.dependencies ?? null, null);
      assert.equal(yaml.devDependencies ?? null, null);
    });
    const kind = path.join(src, yaml.procedure.replaceAll("-", "_"));
    // Each store with replacements of its own, and the default.
    const stores = [
      undefined,
      ...readdirSync(kind).filter((store) =>
        existsSync(path.join(kind, store, "deploy", "src")),
      ),
    ];
    for (const store of stores)
      it(`declares every package ${path.relative(src, scaffold)} builds import${store ? ` on ${store}` : ""}`, () =>
        assert.deepEqual(
          gaps(
            tree(
              [
                ...layers({
                  scriptDir: path.join(kind, "deploy"),
                  store: () => store,
                  source: scaffold,
                }),
              ].map(([, dir]) => dir),
            ),
            yaml,
          ),
          [],
        ));
  }
  it("declares the tools executed by its own fixture suites", () => {
    const dependencies = json("../package.json").devDependencies || {};
    for (const name of [
      "mocha",
      "chai",
      "arg",
      "sinon",
      "sinon-chai",
      "chai-datetime",
    ])
      assert.ok(
        dependencies[name],
        `${name} must be available to standalone CLI tests`,
      );
  });
  it("points the CLI package main at its existing implementation", () => {
    assert.ok(
      existsSync(
        new URL(`../${json("../package.json").main}`, import.meta.url),
      ),
    );
    assert.equal(
      createRequire(new URL("../package.json", import.meta.url)).resolve(
        "@blossm/cli",
      ),
      fileURLToPath(new URL("../src/index.js", import.meta.url)),
    );
  });
});
