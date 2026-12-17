import assert from "assert";
import arg from "arg";
import { UnknownFlag } from "../../utils/normalize_cli/unknown_flag.js";
import { load } from "./load.js";

const fixture = async () => {
  const messages = [];
  let prompts = 0;
  const normalize = await load("utils/normalize_cli/index.js", {
    arg,
    UnknownFlag,
    roboSay: (value) => value,
    chalk: { red: { bold: (value) => value } },
    inquirer: {
      prompt: async () => {
        prompts++;
        return { flagValue: "development" };
      },
    },
    process: {
      exit: (status) => {
        throw new Error(`exit ${status}`);
      },
    },
    console: { error: (...args) => messages.push(args) },
  });
  return { normalize, messages, promptCount: () => prompts };
};

describe("CLI flag value contracts", () => {
  it("rejects invalid supplied choices before any prompt or action", async () => {
    const test = await fixture();
    await assert.rejects(
      test.normalize({
        entrypointType: "path",
        entrypointDefault: ".",
        args: ["--env", "typo"],
        flags: [
          {
            name: "env",
            type: String,
            choices: ["development", "production"],
            default: "development",
          },
        ],
      }),
      /exit 1/,
    );
    assert.strictEqual(test.promptCount(), 0);
    assert(
      test.messages.some((args) => args[0].includes("env must be one of")),
    );
  });
  it("preserves explicit false and zero instead of replacing them with defaults", async () => {
    const test = await fixture();
    const value = await test.normalize({
      entrypointType: "path",
      entrypointDefault: ".",
      args: ["--count", "0", "--enabled", "no"],
      flags: [
        { name: "count", type: Number, default: 10 },
        { name: "enabled", type: (value) => value === "yes", default: true },
      ],
    });
    assert.strictEqual(value.count, 0);
    assert.strictEqual(value.enabled, false);
    const defaults = await test.normalize({
      entrypointType: "path",
      entrypointDefault: ".",
      args: [],
      flags: [
        { name: "enabled", type: Boolean, default: false },
        { name: "count", type: Number, default: 0 },
      ],
    });
    assert.strictEqual(defaults.enabled, false);
    assert.strictEqual(defaults.count, 0);
    assert.strictEqual(test.promptCount(), 0);
  });
  it("distinguishes boolean presence from absent default and accepts valid choices", async () => {
    const test = await fixture();
    const result = await test.normalize({
      entrypointType: "path",
      entrypointDefault: ".",
      args: ["--enabled", "--env", "production"],
      flags: [
        { name: "enabled", type: Boolean, default: false },
        {
          name: "env",
          type: String,
          choices: ["production", "development"],
          default: "development",
        },
      ],
    });
    assert.strictEqual(result.enabled, true);
    assert.strictEqual(result.env, "production");
    assert.strictEqual(test.promptCount(), 0);
  });
});

it("checks short flag aliases and invalid configured choices", async () => {
  const test = await fixture();
  const flags = [
    {
      name: "env",
      short: "e",
      type: String,
      choices: ["development", "production"],
      default: "development",
    },
  ];
  const result = await test.normalize({
    entrypointType: "path",
    entrypointDefault: ".",
    args: ["-e", "production"],
    flags,
  });
  assert.equal(result.env, "production");
  await assert.rejects(
    test.normalize({
      entrypointType: "path",
      entrypointDefault: ".",
      args: [],
      flags: [{ ...flags[0], default: "typo" }],
    }),
    /exit 1/,
  );
  assert.equal(test.promptCount(), 0);
});

it("retains the interactive choice path when no flag or default is supplied", async () => {
  const test = await fixture();
  const result = await test.normalize({
    entrypointType: "path",
    entrypointDefault: ".",
    args: [],
    flags: [
      { name: "env", type: String, choices: ["development", "production"] },
    ],
  });
  assert.equal(result.env, "development");
  assert.equal(test.promptCount(), 1);
});

it("retains the generic diagnostic when a custom flag parser throws no Error", async () => {
  const test = await fixture();
  await assert.rejects(
    test.normalize({
      entrypointType: "path",
      entrypointDefault: ".",
      args: ["--value", "input"],
      flags: [
        {
          name: "value",
          type: () => {
            throw null;
          },
        },
      ],
    }),
    /exit 1/,
  );
  assert.ok(
    test.messages.some(([message]) =>
      message.includes("I couldn't read the command"),
    ),
  );
});

describe("unknown flags", () => {
  const env = { name: "env", short: "e", type: String };
  for (const typed of [["--typo", "value"], ["--typo=value"], ["-q"]])
    it(`refuses ${typed.join(" ")} by its name alone, before any prompt`, async () => {
      const test = await fixture();
      await assert.rejects(
        test.normalize({
          entrypointType: "path",
          entrypointDefault: ".",
          args: [".", ...typed, "-e", "development"],
          flags: [env],
        }),
        /exit 1/,
      );
      assert.equal(test.promptCount(), 0);
      const [[message]] = test.messages;
      assert.match(message, /unknown or unexpected option: (--typo|-q)$/);
      assert.doesNotMatch(message, /value/);
    });

  for (const typed of ["--skip-prompts", "-s"])
    it(`refuses ${typed}, which nothing reads`, async () => {
      const test = await fixture();
      await assert.rejects(
        test.normalize({
          entrypointType: "path",
          entrypointDefault: ".",
          args: [typed],
        }),
        /exit 1/,
      );
      const [[message]] = test.messages;
      assert.equal(message, `unknown or unexpected option: ${typed}`);
    });

  it("are never what a router chooses: one there is refused by its name", async () => {
    const test = await fixture();
    await assert.rejects(
      test.normalize({
        entrypointType: "action",
        permissive: true,
        choices: ["deploy"],
        args: ["--typo=value", "deploy"],
      }),
      /exit 1/,
    );
    const [[message]] = test.messages;
    assert.equal(message, "unknown or unexpected option: --typo");
  });

  it("are passed on by a router to the command it chooses", async () => {
    const test = await fixture();
    const result = await test.normalize({
      entrypointType: "action",
      permissive: true,
      choices: ["deploy"],
      args: ["deploy", "--typo=value", "-e", "development"],
    });
    assert.equal(result.action, "deploy");
    assert.deepEqual(result.args, ["--typo=value", "-e", "development"]);
  });
});
