import assert from "assert";
import { load } from "./load.js";

// Both generated view stores ask core which groups the caller is in. The
// network's own core reads the caller's context, and another network's core
// reads the caller's token, so the question carries both.
const lookup = async (entrypoint, declaration) => {
  const asked = [];
  const options = await load(
    entrypoint,
    {
      viewStore: (options) => options,
      optionalImport: async () => undefined,
      config: {
        schema: {},
        indexes: [],
        sorts: [],
        group: true,
        updateKeys: ["status"],
        // The keys a procedure signs with: not what a view is updated by.
        keys: [{ ring: "r", name: "n", use: "sign" }],
      },
      gcpSecret: { get: () => {} },
      gcpToken: "internal",
      process: {
        env: {
          CORE_NETWORK: "core.network",
          PG_HOST: "h",
          PG_DATABASE: "d",
          PG_USER: "u",
          PG_PASSWORD: "p",
          PG_MAX: "1",
          PG_NAMESPACE: "n",
        },
      },
      fact: (named) => ({
        set: (set) => ({
          read: async () => {
            asked.push({ named, set });
            return { body: ["a-group"] };
          },
        }),
      }),
    },
    declaration,
  );
  const context = { principal: { root: "someone" } };
  const groups = await options.groupsLookupFn({ token: "t", context });
  return { asked, groups, context, options };
};

describe("Generated view store group lookup", () => {
  for (const [name, entrypoint, declaration] of [
    ["MongoDB", "blossm/src/view_store/deploy/src/index.js", undefined],
    [
      "PostgreSQL",
      "blossm/src/view_store/postgres/deploy/src/index.js",
      "export default await ",
    ],
  ])
    it(`asks as the caller on ${name}`, async () => {
      const { asked, groups, context, options } = await lookup(
        entrypoint,
        declaration,
      );
      assert.strictEqual(options.group, true);
      assert.deepStrictEqual(options.updateKeys, ["status"]);
      assert.deepStrictEqual(groups, ["a-group"]);
      const [{ named, set }] = asked;
      assert.deepStrictEqual(named, {
        name: "groups",
        domain: "principal",
        service: "core",
        network: "core.network",
      });
      assert.deepStrictEqual(set.context, context);
      assert.strictEqual(set.currentToken, "t");
      assert.strictEqual(set.token.internalFn, "internal");
      assert.deepStrictEqual(set.token.externalFn(), {
        token: "t",
        type: "Bearer",
      });
    });
});
