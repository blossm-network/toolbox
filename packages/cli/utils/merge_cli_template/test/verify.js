import assert from "node:assert/strict";
import fs from "node:fs";

import {
  extractEffects,
  loadProcedures,
  SOURCE_FILES,
  verifyManifest,
  verifyWorkspace,
} from "../src/verify/index.js";
import { KINDS, payloadErrors } from "../src/verify/manifest.js";
import { kinds } from "../src/testing_contract.js";
import { cliSrc, failures, files, refresh, write } from "./verify_workspace.js";

const made = [];
const workspace = (change) => {
  const root = write(change);
  made.push(root);
  return root;
};
const verify = (change, options) =>
  verifyWorkspace({ root: workspace(change), cliSrc, ...options });
// The one finding a change brings, held to its file, key and words.
const refuses = async (change, file, key, message) => {
  const { diagnostics, errors } = await verify(change);
  const found = diagnostics.filter(
    (finding) => finding.file == file && message.test(finding.message),
  );
  assert.equal(found.length, 1, JSON.stringify(diagnostics, null, 1));
  assert.equal(found[0].key, key);
  assert.equal(found[0].severity, "error");
  assert.ok(errors >= 1);
  return diagnostics;
};
const manifest = (all, file = `${refresh}/blossm.yaml`) => all[file];

describe("Verifying a workspace", () => {
  after(() => {
    for (const root of made) fs.rmSync(root, { recursive: true, force: true });
  });

  it("finds nothing wrong with a workspace that is right", async () => {
    const result = await verify();
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.procedures, 7);
    assert.equal(result.errors, 0);
    assert.equal(result.env, "development");
  });

  describe("refuses each way a live rollout failed, in under a second", () => {
    for (const [name, change, file, key, message] of failures)
      it(name, async () => {
        const started = Date.now();
        await refuses(change, file, key, message);
        assert.ok(Date.now() - started < 1000);
      });
  });

  it("gives every finding of a manifest, not only the first", async () => {
    const { diagnostics } = await verify((all) => {
      manifest(all).store = false;
      manifest(all).validate = {};
      manifest(all).payload.tags = { type: "array", of: "string" };
      manifest(all).testing.steps[0].claims = { exp: "soon", scopes: [] };
      manifest(all).testing.steps[0].callerHmac = "short";
      manifest(all).testing.banana = true;
    });
    const keys = diagnostics.map(({ key }) => key);
    for (const key of [
      "store",
      "validate",
      "payload",
      "testing",
      "testing.steps[0].claims",
      "testing.steps[0].callerHmac",
    ])
      assert.ok(keys.includes(key), `${key} in ${keys}`);
    assert.equal(
      keys.filter((key) => key == "testing.steps[0].claims").length,
      2,
    );
  });

  it("reads only the procedures asked for, against the whole workspace", async () => {
    const change = (all) => {
      manifest(all).store = false;
      manifest(all, "views/view_gateway/blossm.yaml").banana = 1;
    };
    assert.equal((await verify(change)).errors, 2);
    const only = await verify(change, { only: ["views"] });
    assert.equal(only.errors, 1);
    assert.equal(only.procedures, 3);
    assert.equal(only.diagnostics[0].file, "views/view_gateway/blossm.yaml");
    const ignored = await verify(change, {
      ignore: ["views/", "services/core/domains/session/commands/refresh"],
    });
    assert.deepEqual(ignored.diagnostics, []);
    assert.equal(ignored.procedures, 3);
    // A folder is a prefix by its whole name.
    assert.equal((await verify(change, { ignore: ["view"] })).errors, 2);
  });

  it("holds a manifest to the environment asked for", async () => {
    const { diagnostics } = await verify(undefined, { env: "production" });
    assert.equal(
      diagnostics.filter(({ key }) => key == "runtimeServiceAccounts").length,
      7,
    );
  });

  it("says a blossm.yaml that does not parse or names no kind", async () => {
    await refuses(
      (all) => (all["broken/blossm.yaml"] = "name: [unclosed\nprocedure: x"),
      "broken/blossm.yaml",
      undefined,
      /blossm\.yaml does not parse/,
    );
    await refuses(
      (all) => (all["none/blossm.yaml"] = { name: "some" }),
      "none/blossm.yaml",
      "procedure",
      /procedure must be one of command, /,
    );
  });

  it("leaves another workspace inside this one alone", async () => {
    const result = await verify((all) => {
      all["tools/fixtures/config.yaml"] = {};
      all["tools/fixtures/a/blossm.yaml"] = "name: [unclosed";
    });
    assert.deepEqual(result.diagnostics, []);
  });
});

describe("Verifying a manifest", () => {
  after(() => {
    for (const root of made) fs.rmSync(root, { recursive: true, force: true });
  });

  it("takes every kind the build has a testing contract for", () => {
    assert.deepEqual(Object.keys(KINDS).sort(), Object.keys(kinds).sort());
  });

  it("refuses a key its kind does not read", async () => {
    for (const [file, key, message] of [
      [`${refresh}/blossm.yaml`, "validate", /its validate\.js/],
      [`${refresh}/blossm.yaml`, "rules", /the build writes it from `events`/],
      [`${refresh}/blossm.yaml`, "actions", /actions is not read by a command/],
      [
        "services/core/domains/scene/event_store/blossm.yaml",
        "payload",
        /payload is not read by a event-store/,
      ],
      [
        "views/view_gateway/blossm.yaml",
        "commands",
        /commands is not read by a view-gateway/,
      ],
    ])
      await refuses(
        (all) => (manifest(all, file)[key] = {}),
        file,
        key,
        message,
      );
  });

  it("takes postgres where a connection is given", async () => {
    const { diagnostics } = await verify(
      (all) => (manifest(all).postgres = "viewStore"),
    );
    assert.deepEqual(diagnostics, []);
  });

  it("reads a payload rule as the command's validator does", () => {
    assert.deepEqual(
      payloadErrors({
        name: "string",
        tags: ["string"],
        device: { type: "string", platform: "string" },
        kind: { type: "string", in: ["a"], optional: true },
        each: [{ root: "uuid", roles: [{ type: "string", in: ["a"] }] }],
        deep: { type: "object", properties: { type: "string" } },
        list: { type: [{ type: "number", is: 1 }], title: "numbers" },
      }),
      [],
    );
    assert.deepEqual(payloadErrors(undefined), []);
    assert.deepEqual(payloadErrors({}), []);
    const one = (payload, message) => {
      const errors = payloadErrors(payload);
      assert.match(errors[0], message);
      return errors;
    };
    one({ a: "array" }, /payload\.a names an unsupported validator: "array"/);
    one({ a: ["string", "number"] }, /payload\.a must name one item type/);
    one({ a: 1 }, /payload\.a must be a validator's name/);
    one({ a: { b: ["banana"] } }, /payload\.a\.b\[0\] names an unsupported/);
    one(
      { a: { type: "object", properties: { b: "banana" } } },
      /payload\.a\.properties\.b names an unsupported/,
    );
    // An option a rule does not take makes it a map of fields.
    const unknown = one(
      { a: { type: "string", of: "string", banana: "yes" } },
      /payload\.a\.banana names an unsupported validator: "yes"/,
    );
    assert.match(unknown[1], /payload\.a is read as a map of fields/);
    one("string", /payload must be a map of fields/);
    one("object", /payload is `object`, which nothing checks/);
    assert.deepEqual(payloadErrors("object", { customValidator: true }), []);
  });

  it("takes an object payload only beside the command's own validate.js", async () => {
    const open = (all) => {
      manifest(all).payload = "object";
      delete manifest(all).testing.validate.bad;
    };
    await refuses(
      open,
      `${refresh}/blossm.yaml`,
      "payload",
      /payload is `object`, which nothing checks/,
    );
    const { diagnostics } = await verify((all) => {
      open(all);
      all[`${refresh}/validate.js`] = "export default () => {};\n";
    });
    assert.deepEqual(diagnostics, []);
  });

  it("runs the command's validator and normalizer on its own examples", async () => {
    const file = `${refresh}/blossm.yaml`;
    await refuses(
      (all) => manifest(all).testing.validate.ok.push({ device: 1 }),
      file,
      "testing.validate.ok[1]",
      /ok\[1\] does not pass the command's validation: This device doesn't look right/,
    );
    await refuses(
      (all) => manifest(all).testing.validate.bad.push({ tags: ["a"] }),
      file,
      "testing.validate.bad[1]",
      /bad\[1\] passes the command's validation/,
    );
    await refuses(
      (all) =>
        (manifest(all).testing.normalize[0].normalized.device = " phone "),
      file,
      "testing.normalize[0]",
      /normalized is not what normalize\.js gives: \{"device":"phone"\}/,
    );
    await refuses(
      (all) => delete all[`${refresh}/normalize.js`],
      file,
      "testing.normalize",
      /declared but this command has no normalize\.js/,
    );
    // The command's own validator is the one run, with the context given.
    const own = (all) => {
      all[`${refresh}/validate.js`] =
        `export default (payload, { context } = {}) => {
  if (payload.device != context?.device)
    throw Object.assign(new Error("Not this device."), { statusCode: 409 });
};
`;
      manifest(all).testing.validate.context = { device: "phone" };
    };
    assert.deepEqual((await verify(own)).diagnostics, []);
    await refuses(
      (all) => {
        own(all);
        manifest(all).testing.validate.ok.push({ device: "desk" });
      },
      file,
      "testing.validate.ok[1]",
      /Not this device\./,
    );
    // What cannot be run here is said, and fails nothing.
    const { diagnostics, errors } = await verify(
      (all) =>
        (all[`${refresh}/normalize.js`] =
          `import missing from "@blossm/not-installed-here";\nexport default missing;\n`),
    );
    assert.equal(errors, 0);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].severity, "warning");
    assert.match(diagnostics[0].message, /normalize\.js could not be run here/);
  });

  it("holds a PostgreSQL store's schema and indexes to what it keeps", async () => {
    const store = "services/core/domains/scene/event_store/blossm.yaml";
    const view = "views/stores/sessions/view_store/blossm.yaml";
    await refuses(
      (all) => (manifest(all, store).schema.grid = [["Number"]]),
      store,
      "schema",
      /at grid: array of arrays/,
    );
    await refuses(
      (all) => (manifest(all, store).schema.id = "ObjectId"),
      store,
      "schema",
      /at id: ObjectId/,
    );
    await refuses(
      (all) => (manifest(all, view).schema.embedding.dimensions = 2001),
      view,
      "schema",
      /dimensions must be an integer between 1 and 2000/,
    );
    await refuses(
      (all) => (manifest(all, view).indexes[0][1].weights = { other: 2 }),
      view,
      "indexes",
      /weights are for its own text fields/,
    );
    // A store kept in MongoDB is not held to what PostgreSQL keeps.
    const { diagnostics } = await verify((all) => {
      all["config.yaml"].defaults.eventStore = "mongodb";
      all["config.yaml"].vendors.eventStore.mongodb = {};
      manifest(all, store).schema.id = "ObjectId";
    });
    assert.deepEqual(diagnostics, []);
  });

  it("holds a step's events to the store they are written to", async () => {
    const file = `${refresh}/blossm.yaml`;
    const pre = (all) => manifest(all).testing.steps[0].pre[0];
    await refuses(
      (all) => (pre(all).action = "begin"),
      file,
      "testing.steps[0].pre[0]",
      /has the action `begin`, which the core\.session event store does not declare/,
    );
    await refuses(
      (all) => (pre(all).payload.banana = 1),
      file,
      "testing.steps[0].pre[0]",
      /payload field `banana`, which the schema of the core\.session event store does not declare/,
    );
    await refuses(
      (all) => (pre(all).domain = "nowhere"),
      file,
      "testing.steps[0].pre[0]",
      /core\.nowhere event store, which is not in this workspace/,
    );
  });

  it("holds a projection's events to the workspace's stores", async () => {
    const file = "views/stores/sessions/projection/blossm.yaml";
    await refuses(
      (all) => manifest(all, file).events[0].actions.push("end"),
      file,
      "events[0].actions[1]",
      /is not an action of the session\.core event store: end/,
    );
    const diagnostics = await refuses(
      (all) => (manifest(all, file).events[0].domain = "nowhere"),
      file,
      "events[0]",
      /names an event store that is not in this workspace: nowhere\.core/,
    );
    // And its handlers to its events.
    assert.ok(
      diagnostics.some(({ message }) =>
        /handlers\.js handles core\.session, which events does not name/.test(
          message,
        ),
      ),
    );
  });

  it("checks a manifest alone, without a workspace or a CLI", async () => {
    const config = files()[`${refresh}/blossm.yaml`];
    const findings = await verifyManifest({
      config: { ...config, store: false },
      dir: "/nowhere",
      deployment: false,
    });
    assert.deepEqual(
      findings.map(({ key }) => key),
      ["store", "testing.steps[0].pre[0]"],
    );
  });
});

describe("Verifying what a procedure's source does", () => {
  after(() => {
    for (const root of made) fs.rmSync(root, { recursive: true, force: true });
  });
  const effectsOf = (
    sources,
    config = { domain: "session", service: "core" },
  ) => {
    const root = workspace((all) => {
      for (const file in all) delete all[file];
      Object.assign(all, sources);
    });
    return extractEffects(root, config, { network: "some.network" });
  };

  it("reads the entry files and what they import from beside them", () => {
    assert.ok(SOURCE_FILES.includes("services.js"));
    const effects = effectsOf({
      "main.js": `import "./a/one.js";\nexport default () => {};\n`,
      "a/one.js": `export * from "../two.js";\nimport("./gone.js");\nimport up from "../../out.js";\n`,
      "two.js": `export const two = 2;\n`,
      "test/main.js": `aggregateFn("r", { domain: "never" });\n`,
      "fill.js": `export default (`,
    });
    assert.deepEqual(effects.files.sort(), ["a/one.js", "main.js", "two.js"]);
    assert.deepEqual(effects.calls, []);
    assert.equal(effects.problems.length, 2);
    assert.match(effects.problems[0].message, /does not parse/);
    assert.match(
      effects.problems[1].message,
      /imports \.\/gone\.js, which is not there/,
    );
  });

  it("resolves what the source states, and says what it cannot", () => {
    const { calls } = effectsOf({
      "main.js": `const SCENE = "scene";
const options = { domain: "scene" };
export default async ({ aggregateFn, readFactFn, commandFn, countFn, queryAggregatesFn, streamFactFn, state, context }) => {
  await aggregateFn(state.root);
  await aggregateFn(state.root, { domain: SCENE, service: state.scene.service, network: state.scene.network });
  await aggregateFn(state.root, { domain: process.env.DOMAIN, service: process.env.SERVICE, network: process.env.NETWORK });
  await aggregateFn(state.root, { domain: state.domain || "account", service: context.service ?? \`core\` });
  await aggregateFn(state.root, options);
  await aggregateFn(state.root, { ...options, notFoundThrows: false });
  await readFactFn({ name: "valid", domain: "key", service: "system" });
  await streamFactFn({ name: state.name, domain: "key" });
  await commandFn({ name: "push", domain: "updates", service: "system", payload: { action: "a", root: "r" } });
  await countFn({ domain: "scene", service: "core" });
  await fns.queryAggregatesFn({ domain: "scene" });
};
`,
    });
    const told = calls.map(
      ({ fn, procedure, name, domain, service, network }) => [
        fn,
        procedure,
        name,
        domain,
        service,
        network,
      ],
    );
    assert.deepEqual(told, [
      [
        "aggregateFn",
        "event-store",
        undefined,
        undefined,
        undefined,
        undefined,
      ],
      ["aggregateFn", "event-store", undefined, "scene", null, null],
      [
        "aggregateFn",
        "event-store",
        undefined,
        "session",
        "core",
        "some.network",
      ],
      ["aggregateFn", "event-store", undefined, "account", "core", undefined],
      ["aggregateFn", "event-store", null, null, null, null],
      ["aggregateFn", "event-store", null, null, null, null],
      ["readFactFn", "fact", "valid", "key", "system", undefined],
      ["streamFactFn", "fact", null, "key", undefined, undefined],
      ["commandFn", "command", "push", "updates", "system", undefined],
      ["countFn", "event-store", undefined, "scene", "core", undefined],
      [
        "queryAggregatesFn",
        "event-store",
        undefined,
        "scene",
        undefined,
        undefined,
      ],
    ]);
    assert.deepEqual([calls[0].file, calls[0].line], ["main.js", 4]);
  });

  it("follows a secret or a key through deps.js to the package", () => {
    const { secrets, keys } = effectsOf({
      "main.js": `import deps from "./deps.js";
import gcpKms from "@blossm/gcp-kms";
const RING = "jwt";
export default async ({ name }) => {
  await deps.secret("some-secret");
  await deps.secret(name);
  await deps.signer({ ring: RING, key: "access" });
  await deps.publicKeys({ ring: "jwt", key: "updates" });
  await deps.open({ ring: "email", key: "address", message: "m" });
  await gcpKms.encrypt({ ring: "email", key: name });
  await deps.other({ ring: "jwt", key: "never" });
};
`,
      "deps.js": `import gcpKms, { decrypt } from "@blossm/gcp-kms";
import gcpSecret from "@blossm/gcp-secret";
import other from "some-other-package";
const read = gcpSecret.get;
export default {
  secret: read,
  signer: gcpKms.signer,
  publicKeys: (...args) => gcpKms.publicKeys(...args),
  open: decrypt,
  other,
};
`,
    });
    assert.deepEqual(
      secrets.map(({ name, line }) => [name, line]),
      [
        ["some-secret", 5],
        [null, 6],
      ],
    );
    assert.deepEqual(
      keys.map(({ use, ring, key }) => [use, ring, key]),
      [
        ["sign", "jwt", "access"],
        ["verify", "jwt", "updates"],
        ["decrypt", "email", "address"],
        ["encrypt", "email", null],
        // deps.js handing its arguments on: nothing is stated there.
        ["verify", null, null],
      ],
    );
  });

  it("reads emitted events, handlers and what a command answers with", () => {
    const effects = effectsOf({
      "main.js": `export default async ({ root, payload, commandFn, extra }) => {
  const { action } = payload;
  await commandFn({ name: "push", domain: "updates", payload: { events: [{ action: "carried", root }] } });
  return {
    events: [
      { root, action: "rotate", payload: { a: 1, ...(extra && { b: 2 }), ...(extra ? { c: 3 } : {}) } },
      { root, action: \`\${action}-done\`, domain: "scene", service: payload.service, payload },
      { action: "no-root-or-payload" },
    ],
    tokens: [{ type: "refresh" }, ...(extra ? [{ type: "access" }] : [])],
    revoke: [{ type: "refresh" }, { type: "challenge" }],
  };
};
`,
      "handlers.js": `const handlers = {
  core: { session: () => {}, "scene": () => {} },
  system: { ...{} },
  start: () => {},
};
export default handlers;
`,
    });
    assert.deepEqual(
      effects.emits.map(({ action, domain, service, payload, carried }) => [
        action,
        domain,
        service,
        payload,
        carried,
      ]),
      [
        ["carried", undefined, undefined, null, true],
        ["rotate", undefined, undefined, ["a", "b", "c"], false],
        [null, "scene", null, null, false],
      ],
    );
    assert.deepEqual(effects.handlers, {
      core: ["session", "scene"],
      system: null,
      start: null,
    });
    assert.equal(effects.answers.tokens.named, true);
    assert.equal(effects.answers.tokens.types, null);
    assert.deepEqual(
      [...effects.answers.revoke.types],
      ["refresh", "challenge"],
    );
  });

  const source = (all, file, from, to) =>
    (all[`${refresh}/${file}`] = all[`${refresh}/${file}`].replace(from, to));

  it("holds each call to what the manifest names, by what the source states", async () => {
    const main = (call) => (all) =>
      source(all, "main.js", "return {", `${call};\n  return {`);
    const passes = async (call, change = () => {}) =>
      assert.deepEqual(
        (
          await verify((all) => {
            main(call)(all);
            change(all);
          })
        ).diagnostics,
        [],
        call,
      );
    // Its own store, a stated dependency, and what only running would say.
    await passes(`await aggregateFn(root, { service: state.service })`);
    await passes(
      `await aggregateFn(root, { domain: "scene", service: state.scene.service, network: state.scene.network })`,
    );
    await passes(`await aggregateFn(root, { domain: state.domain })`);
    await passes(
      `await aggregateFn(root, { domain: "elsewhere", network: "other.network" })`,
    );
    await passes(`await readFactFn({ name: state.name, domain: "key" })`);
    await passes(
      `await readFactFn({ name: "valid", domain: "key", service: state.service })`,
      (all) =>
        manifest(all).testing.dependencies.push({
          procedure: "fact",
          name: "valid",
          domain: "key",
          service: "system",
        }),
    );
    await passes(
      `await commandFn({ name: "push", domain: "updates", service: "system", network: state.network })`,
      (all) =>
        manifest(all).testing.dependencies.push({
          procedure: "command-gateway",
          domain: "updates",
          service: "system",
          mocks: [{ command: "push", code: 200 }],
        }),
    );
    for (const [call, message] of [
      [
        `await aggregateFn(root, { domain: "account", service: state.account.service, network: state.account.network })`,
        /calls aggregateFn on the account event-store, which testing\.dependencies does not name/,
      ],
      [
        `await aggregateFn(root, { domain: "scene", service: "system" })`,
        /calls aggregateFn on the system scene event-store/,
      ],
      [
        `await readFactFn({ name: "valid", domain: "key", service: "system" })`,
        /calls readFactFn on the `valid` system key fact/,
      ],
      [
        `await commandFn({ name: "push", domain: "updates" })`,
        /calls commandFn on the `push` updates command/,
      ],
    ])
      await refuses(
        main(call),
        `${refresh}/main.js`,
        "testing.dependencies",
        message,
      );
  });

  it("holds a command's events to the store they are written to", async () => {
    await refuses(
      (all) => source(all, "main.js", `action: "rotate"`, `action: "spin"`),
      `${refresh}/main.js`,
      "events",
      /main\.js:11: the event `spin` has the action `spin`, which the core\.session event store does not declare/,
    );
    await refuses(
      (all) =>
        source(
          all,
          "main.js",
          "{ refreshHash: payload.device }",
          "{ device: payload.device, ...(root && { extra: 1 }) }",
        ),
      `${refresh}/main.js`,
      "events",
      /payload field `extra`, which the schema of the core\.session event store does not declare/,
    );
  });

  it("holds an event store's actions to its handlers, both ways", async () => {
    const store = "services/core/domains/session/event_store";
    await refuses(
      (all) => manifest(all, `${store}/blossm.yaml`).actions.push("end"),
      `${store}/blossm.yaml`,
      "actions",
      /actions declares `end`, which handlers\.js has no handler for/,
    );
    await refuses(
      (all) => manifest(all, `${store}/blossm.yaml`).actions.pop(),
      `${store}/handlers.js`,
      "actions",
      /handlers\.js handles `rotate`, which actions does not declare/,
    );
  });

  it("holds a gateway's routes to the workspace's procedures and roles", async () => {
    const gateway = "services/core/domains/session/command_gateway/blossm.yaml";
    const route = (all) => manifest(all, gateway).commands[0];
    await refuses(
      (all) => (route(all).name = "renew"),
      gateway,
      "commands[0]",
      /routes to the command `renew` of core\.session, which is not in this workspace/,
    );
    await refuses(
      (all) => (route(all).privileges = ["use", "abuse"]),
      gateway,
      "commands[0]",
      /asks for the permission core:session:abuse, which no role/,
    );
    await refuses(
      (all) =>
        (manifest(all, "views/view_gateway/blossm.yaml").views[0].permissions =
          ["core:session:read"]),
      "views/view_gateway/blossm.yaml",
      "views[0]",
      /asks for the permission core:session:read/,
    );
    for (const change of [
      // Another network's, the gateway's own, and a workspace with no roles.
      (all) =>
        Object.assign(route(all), { name: "renew", network: "other.network" }),
      (all) => Object.assign(route(all), { name: "renew", local: true }),
      (all) => {
        delete all["services/core/domains/session/roles.yaml"];
        route(all).privileges = ["abuse"];
      },
    ])
      assert.deepEqual((await verify(change)).diagnostics, []);
  });

  it("loads every procedure with its folder", () => {
    const root = workspace();
    const procedures = loadProcedures(root);
    assert.equal(procedures.length, 7);
    assert.deepEqual(
      procedures.map(({ dir }) => dir),
      [...procedures.map(({ dir }) => dir)].sort(),
    );
    assert.equal(
      procedures.find(({ dir }) => dir == refresh).config.name,
      "refresh",
    );
  });
});
