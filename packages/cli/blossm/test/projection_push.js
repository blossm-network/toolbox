import assert from "assert";
import { load } from "./load.js";
import { formatView } from "../../../lib/view_store_mutations/index.js";

const fixture = async ({ handler, response = { body: {} } }) => {
  const updates = [];
  const deletions = [];
  const notifications = [];
  const lookups = [];
  const projection = await load("blossm/src/projection/deploy/src/index.js", {
    projection: (options) => options,
    config: { name: "cards" },
    process: { env: { NODE_ENV: "local", NAME: "sessions" } },
    handlers: { animals: { bird: handler } },
    viewStore: () => ({
      set: () => ({
        update: async (args) => {
          updates.push(args);
          return response;
        },
        delete: async (...args) => deletions.push(args),
      }),
    }),
    command: () => ({
      set: () => ({ issue: async (args) => notifications.push(args) }),
    }),
    // Answers with the principals of a group, or fails as its fact would.
    fact: (asked) => ({
      set: () => ({
        stream: async (fn, { root }) => {
          lookups.push({ ...asked, root });
          if (root == "gone") throw new Error("not found");
          await fn({ root: `principal-of-${root}` });
        },
      }),
    }),
    logger: { error: () => {} },
    gcpToken: () => {},
    nodeExternalToken: () => {},
    gcpSecret: { get: () => {} },
    gcpQueue: { enqueue: () => {} },
    composeUpdate: (update) => update,
  });
  return {
    updates,
    deletions,
    notifications,
    lookups,
    run: (push = false) =>
      projection.mainFn({
        aggregate: {
          headers: { service: "animals", domain: "bird", root: "root" },
        },
        push,
      }),
  };
};

describe("Generated projection helper semantics", () => {
  it("treats a no-content update as a completed no-op without pushing", async () => {
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "new" } }),
      response: { statusCode: 204 },
    });
    await test.run(true);
    assert.strictEqual(test.updates.length, 1);
    assert.deepStrictEqual(test.notifications, []);
  });
  it("publishes the returned view header trace", async () => {
    const trace = ["tx"];
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "new" } }),
      response: {
        statusCode: 200,
        body: formatView(
          { formatFn: ({ body }) => body },
          {
            headers: {
              id: "id",
              context: { root: "context" },
              created: "now",
              modified: "now",
            },
            trace: { animals: { bird: trace } },
            body: { label: "new" },
          },
        ),
      },
    });
    await test.run(true);
    assert.deepStrictEqual(test.notifications[0].trace, trace);
    // The projection names the view and its context, never a channel: the
    // updates service builds that from the network it knows the caller by.
    const [pushed] = test.notifications;
    assert.strictEqual(pushed.name, "sessions");
    assert.deepStrictEqual(pushed.context, { root: "context" });
    assert(!("channel" in pushed));
  });
  it("pushes to each group's principals, asked where the group is, and survives a group that can't be asked", async () => {
    const groups = [
      { root: "gone", service: "core", network: "here.network" },
      { root: "team", service: "core", network: "there.network" },
    ];
    const test = await fixture({
      handler: async () => ({ id: "id", update: { label: "new" } }),
      response: {
        statusCode: 200,
        body: formatView(
          { formatFn: ({ body }) => body },
          {
            headers: { id: "id", groups, created: "now", modified: "now" },
            body: { label: "new" },
          },
        ),
      },
    });
    // The view is written by now: a failed lookup must not fail the event.
    await test.run(true);
    assert.deepStrictEqual(
      test.lookups.map(({ service, network, root }) => [
        service,
        network,
        root,
      ]),
      groups.map(({ root, service, network }) => [service, network, root]),
    );
    assert.deepStrictEqual(
      test.notifications.map(({ principals }) => principals),
      [[{ root: "principal-of-team" }]],
    );
  });
});
