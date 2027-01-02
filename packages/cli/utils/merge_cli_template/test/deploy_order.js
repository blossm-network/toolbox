import assert from "node:assert/strict";

import { KINDS, orderProcedures } from "../src/deploy_order.js";

const store = {
  dir: "z/store",
  config: { procedure: "event-store", domain: "d", service: "s" },
};
const command = (name, dependencies = []) => ({
  dir: `commands/${name}`,
  config: {
    procedure: "command",
    name,
    domain: "d",
    service: "s",
    testing: { dependencies },
  },
});
const calls = (name) => ({
  procedure: "command",
  name,
  domain: "d",
  service: "s",
});
const gateway = {
  dir: "a/gateway",
  config: {
    procedure: "command-gateway",
    domain: "d",
    service: "s",
    commands: [{ name: "first", protection: "none" }],
  },
};

describe("The order procedures deploy in", () => {
  it("has a rank for every kind a workspace deploys", () => {
    assert.deepEqual(KINDS, [
      "event-store",
      "fact",
      "view-store",
      "command",
      "projection",
      "view-composite",
      "job",
      "command-gateway",
      "fact-gateway",
      "view-gateway",
    ]);
  });

  it("is by kind, then by folder, with what one calls ahead of it", () => {
    // `first` calls `second`, which is after it by folder.
    const given = [
      gateway,
      command("first", [calls("second")]),
      command("second"),
      store,
    ];
    const ordered = orderProcedures(given, { coreIsOwn: false });
    assert.deepEqual(
      ordered.map(({ dir }) => dir),
      ["z/store", "commands/second", "commands/first", "a/gateway"],
    );
    const [, second, first, last] = ordered;
    assert.deepEqual(
      first.calls.map(({ dir }) => dir),
      ["z/store", "commands/second"],
    );
    assert.deepEqual(last.calls, [first]);
    assert.deepEqual(second.missing, []);
    // What was given is not put in another order.
    assert.equal(given[0], gateway);
  });

  it("names what is called and is not among them", () => {
    const [alone] = orderProcedures([command("first")]);
    assert.deepEqual(alone.missing, ["d.s.event-store"]);
    assert.deepEqual(alone.calls, []);
  });

  it("refuses procedures that call each other in a circle", () => {
    assert.throws(
      () =>
        orderProcedures([
          store,
          command("first", [calls("second")]),
          command("second", [calls("first")]),
        ]),
      /^Error: commands\/first depends on itself$/,
    );
  });

  it("refuses a call to a later kind, and a kind it does not know", () => {
    assert.throws(
      () =>
        orderProcedures([
          {
            dir: "store",
            config: {
              ...store.config,
              testing: { dependencies: [calls("first")] },
            },
          },
          command("first"),
        ]),
      /^Error: store calls commands\/first, a later kind\. Reorder KINDS\.$/,
    );
    assert.throws(
      () => orderProcedures([{ dir: "odd", config: { procedure: "roles" } }]),
      /^Error: odd: unknown procedure "roles"$/,
    );
  });
});
