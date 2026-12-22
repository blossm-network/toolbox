import fs from "node:fs";
import path from "node:path";
import normalize from "@blossm/normalize-cli";
import rootDir from "@blossm/cli-root-dir";
import { buildWorkspaceSpecs } from "@blossm/merge-cli-template/src/spec.js";

const FORMATS = ["openapi", "asyncapi", "mcp", "all"];

export default async (args) => {
  const {
    format = "all",
    out,
    env,
  } = await normalize({
    entrypointType: "none",
    args,
    flags: [
      { name: "format", type: String, alias: "f" },
      { name: "out", type: String, alias: "o" },
      { name: "env", type: String, alias: "e" },
    ],
  });

  if (!FORMATS.includes(format)) {
    throw new Error(
      `--format must be one of: ${FORMATS.join(", ")}.`,
    );
  }

  const root = rootDir.path();
  const specs = buildWorkspaceSpecs({ root, env });

  if (out) {
    const outDir = path.resolve(process.cwd(), out);
    fs.mkdirSync(outDir, { recursive: true });
    const keys = format === "all" ? ["openapi", "asyncapi", "mcp"] : [format];
    for (const key of keys) {
      fs.writeFileSync(
        path.join(outDir, `${key}.json`),
        `${JSON.stringify(specs[key], null, 2)}\n`,
      );
    }
    return specs;
  }

  const output = format === "all" ? specs : specs[format];
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  return output;
};
