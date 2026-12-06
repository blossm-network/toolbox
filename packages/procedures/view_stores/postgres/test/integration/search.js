import assert from "node:assert/strict";
import { query as sql } from "@blossm/postgres-database";

import {
  connect,
  store as createStore,
  find,
  count,
  stream,
} from "../../index.js";
import { named as named_ } from "../../src/search.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvs_${Date.now().toString(36)}`;
const schema = {
  name: String,
  about: String,
  tags: [String],
  owner: { id: String },
  count: Number,
};
const indexes = [
  [
    { "body.name": "text", "body.about": "text", "body.tags": "text" },
    { weights: { "body.name": 10 } },
  ],
  [{ "body.owner.id": "text" }],
];
const uuid = "0b7d4a52-6c1e-4f3a-9d2b-8e5f1a7c3b90";
const rows = {
  shoes: { name: "Running shoes", about: "Light, for the road", count: 1 },
  runner: { name: "Ada", about: "She runs every morning", count: 2 },
  boots: { name: "Walking boots", about: "Not for running", count: 3 },
  tagged: { name: "Bag", about: "Carries things", tags: ["trail", "shoes"] },
  owned: { name: "Cap", about: "Keeps the sun off", owner: { id: uuid } },
  [uuid]: { name: "Named by an id", about: "Nothing else" },
};

describe("PostgreSQL view store search, on PostgreSQL", () => {
  let database, views;
  const found = async (text, options = {}) =>
    (await find({ store: views, query: {}, text, ...options })).map(
      (doc) => doc.headers.id,
    );

  before(async () => {
    database = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max: 4,
    });
    views = await createStore({
      database,
      namespace: `${run}_a`,
      schema,
      indexes,
    });
    for (const [id, body] of Object.entries(rows))
      await sql({
        database,
        text: `INSERT INTO ${views.table} (id, doc) VALUES ($1, $2)`,
        values: [id, JSON.stringify({ headers: { id }, body })],
      });
  });
  after(async () => {
    const { rows: schemas } = await sql({
      database,
      text: "SELECT nspname FROM pg_namespace WHERE nspname LIKE $1",
      values: [`${run}%`],
    });
    for (const { nspname } of schemas)
      await sql({ database, text: `DROP SCHEMA "${nspname}" CASCADE` });
    await database.end();
  });

  it("finds a word in any form, in any text field, best match first", async () => {
    // "run" is the stem of running and runs. The name weighs most.
    assert.deepEqual(await found("run"), ["shoes", "boots", "runner"]);
    assert.deepEqual(await found("RUNS"), ["shoes", "boots", "runner"]);
    // A member of a list of text, by word, by part and by phrase.
    assert.deepEqual(await found("trail"), ["tagged"]);
    assert.deepEqual(await found("rai"), ["tagged"]);
    assert.deepEqual(await found('"trail"'), ["tagged"]);
  });

  it("finds any of several words, every phrase, and none of what is excluded", async () => {
    assert.deepEqual((await found("boots cap")).sort(), ["boots", "owned"]);
    assert.deepEqual(await found('"for running"'), ["boots"]);
    assert.deepEqual(await found('shoes "for the road"'), ["shoes"]);
    assert.deepEqual((await found("shoes -trail")).sort(), ["shoes"]);
    assert.deepEqual(await found('running -"for the road"'), [
      "boots",
      "runner",
    ]);
    // Only what is excluded finds nothing.
    assert.deepEqual(await found("-shoes"), []);
  });

  it("finds part of a word, whatever its case, and treats a pattern's characters as text", async () => {
    assert.deepEqual(await found("alk"), ["boots"]);
    assert.deepEqual(await found("MORN"), ["runner"]);
    assert.deepEqual(await found("%"), []);
    assert.deepEqual(await found("_"), []);
    assert.deepEqual(await found("ight, f"), ["shoes"]);
  });

  it("finds an id whole: a row's own, or one in a text field", async () => {
    assert.deepEqual(await found(uuid), [uuid, "owned"]);
    // Never by a part of a word of it.
    assert.deepEqual(await found(uuid.slice(0, 5)), []);
    assert.deepEqual(await found("shoes"), ["shoes", "tagged"]);
  });

  it("searches within a query, then sorts, pages, counts and streams the same rows", async () => {
    const query = { "body.count": { $gte: 2 } };
    assert.deepEqual(
      (await find({ store: views, query, text: "run" })).map(
        (doc) => doc.headers.id,
      ),
      ["boots", "runner"],
    );
    assert.equal(await count({ store: views, query, text: "run" }), 2);
    assert.equal(await count({ store: views, query: {}, text: "run" }), 3);
    assert.deepEqual(await found("run", { limit: 1, skip: 1 }), ["boots"]);
    const streamed = [];
    await stream({
      store: views,
      query: {},
      text: "run",
      fn: (doc) => streamed.push(doc.headers.id),
    });
    assert.deepEqual(streamed, ["shoes", "boots", "runner"]);
    // Rows that match equally come in the order asked for.
    assert.deepEqual(await found("a", { sort: { "body.count": -1 } }), [
      "boots",
      "runner",
      "shoes",
      uuid,
      "owned",
      "tagged",
    ]);
  });

  it("searches a view whose only text is an id", async () => {
    const ids = await createStore({
      database,
      namespace: `${run}_c`,
      schema,
      indexes: [[{ "body.owner.id": "text" }]],
    });
    await sql({
      database,
      text: `INSERT INTO ${ids.table} (id, doc) VALUES ($1, $2)`,
      values: [
        "a",
        JSON.stringify({ headers: { id: "a" }, body: { owner: { id: uuid } } }),
      ],
    });
    const search = async (text) => [
      (await find({ store: ids, query: {}, text })).length,
      await count({ store: ids, query: {}, text }),
    ];
    assert.deepEqual(await search(uuid), [1, 1]);
    assert.deepEqual(await search("alice"), [0, 0]);
    assert.deepEqual(await search('"alice" -bob'), [0, 0]);
  });

  it("refuses a search of a view with no text, and keeps its indexes to what is declared", async () => {
    const plain = await createStore({
      database,
      namespace: `${run}_b`,
      schema,
    });
    await assert.rejects(
      find({ store: plain, query: {}, text: "run" }),
      (error) => error.statusCode == 400,
    );
    const named = async (namespace) =>
      (
        await sql({
          database,
          text: "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname LIKE $2 ORDER BY 1",
          values: [namespace, "views\\_search\\_%"],
        })
      ).rows.map(({ indexname }) => indexname);
    // One for the words, and one for each field matched in part.
    const before = await named(`${run}_a`);
    assert.equal(before.length, views.trigram ? 4 : 1);
    // Made again as it is: the same indexes. Declared anew: the old ones go.
    await createStore({ database, namespace: `${run}_a`, schema, indexes });
    assert.deepEqual(await named(`${run}_a`), before);
    const again = await createStore({
      database,
      namespace: `${run}_a`,
      schema,
      indexes: [[{ "body.name": "text" }]],
    });
    const after = await named(`${run}_a`);
    assert.equal(after.length, again.trigram ? 2 : 1);
    // Exactly the ones for what is declared now.
    assert.deepEqual(
      after,
      [
        named_("views_search", again.search.vector),
        ...(again.trigram
          ? again.search.fields.map(({ text }) => named_("views_search", text))
          : []),
      ].sort(),
    );
    assert.ok(!after.includes(named_("views_search", views.search.vector)));
    assert.deepEqual(
      (await find({ store: again, query: {}, text: "morning" })).length,
      0,
    );
  });
});
