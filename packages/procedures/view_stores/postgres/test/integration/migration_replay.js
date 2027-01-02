// The migration replay gate. Every schema startup DDL ever made is kept as a
// frozen fixture in ../fixtures/schemas, and each must start up, alone and
// under six instances at once, into exactly what a fresh start makes, with
// every row and mark it held and a count of replays that never goes back.
//
// When startup DDL changes, this fails until the new schema is added as the
// next fixture: start a fresh namespace with the `declared` below, seed it,
// `pg_dump --schema=<it> --no-owner --no-privileges --column-inserts`, take
// out the schema's name, and save it as `v<N+1>_<what>.sql`. Never edit a
// fixture: each is what some database may still hold.
//
// ponytail: text search and partialFilterExpression indexes are named by a
// hash that takes in the schema's name, so two schemas never have them
// alike; they are left out of `declared`. Compare by definition if they ever
// change shape.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  connect,
  store as createStore,
  find,
  write,
  remove,
  generation,
} from "../../index.js";
import { taken } from "../../src/write.js";
import {
  fixtures,
  load,
  catalog,
} from "../../../../event_stores/postgres/storage/test/fixtures/catalog.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bvr_${randomUUID().slice(0, 8)}`;
const declared = {
  schema: { title: String, value: Number },
  indexes: [[{ "body.title": 1 }, { unique: true, sparse: true }]],
  filters: [{ "body.title": 1 }],
  sorts: [{ "body.value": -1 }],
};
const frozen = fixtures(
  new URL("../fixtures/schemas", import.meta.url).pathname,
);

describe("PostgreSQL view store migration replay", function () {
  this.timeout(120000);
  const pools = [];
  let database;
  let expected;

  const pool = (max) => {
    const made = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max,
    });
    pools.push(made);
    return made;
  };
  const rows = async (text) => (await database.query(text)).rows;
  // Every row, every mark as `view|root number generation`, whichever way
  // the marks are kept, and how far the count of replays has gone.
  const held = async (namespace) => {
    const marks = await rows(`SELECT * FROM "${namespace}"."view_marks"`);
    const [sequence] = await rows(
      `SELECT last_value, is_called FROM "${namespace}"."replay_generation"`,
    );
    return {
      views: await rows(`SELECT * FROM "${namespace}"."views" ORDER BY id`),
      marks: marks
        .flatMap((row) =>
          "marks" in row
            ? Object.entries(row.marks).map(
                ([key, [number, generation]]) =>
                  `${row.id}|${key} ${number} ${generation}`,
              )
            : [
                `${row.view_id}|${row.root_key} ${row.number} ${row.generation}`,
              ],
        )
        .sort(),
      generation: sequence.is_called ? Number(sequence.last_value) : 0,
    };
  };
  const start = (namespace, options) =>
    createStore({ database, namespace, ...declared, ...options });
  const alike = async (namespace) =>
    assert.deepEqual(await catalog({ database, namespace }), expected);

  before(async () => {
    database = pool(8);
    assert.deepEqual(
      frozen.map(({ name }) => name.split("_")[0]),
      frozen.map((_, index) => `v${index}`),
    );
    const namespace = `${run}_fresh`;
    await start(namespace);
    expected = await catalog({ database, namespace });
    assert.ok(expected.columns.length);
  });

  after(async () => {
    try {
      const found = await database.query(
        "SELECT nspname FROM pg_namespace WHERE nspname LIKE $1",
        [`${run}%`],
      );
      for (const { nspname } of found.rows)
        await database.query(`DROP SCHEMA "${nspname}" CASCADE`);
    } finally {
      await Promise.allSettled(pools.map((made) => made.end()));
    }
  });

  for (const { name, path } of frozen) {
    describe(name, () => {
      it("should start one instance into the fresh schema with every row and mark, and work", async () => {
        const namespace = `${run}_${name}_upgraded`;
        await load({ database, namespace, path });
        const before = await held(namespace);
        assert.ok(before.views.length && before.marks.length);
        assert.ok(before.generation > 0);
        const views = await start(namespace);
        await alike(namespace);
        assert.deepEqual(await held(namespace), before);

        // The count of replays goes on from where it was.
        const first = await generation({ store: views });
        assert.ok(first > before.generation);

        // Reads of what was there.
        const read = async (id) =>
          (await find({ store: views, query: { "headers.id": id } }))[0];
        assert.deepEqual(
          (await find({ store: views, query: {} }))
            .map(({ headers }) => headers.id)
            .sort(),
          before.views.map(({ id }) => id),
        );
        assert.equal((await read("view-1")).body.title, "first");

        // A mark kept from before refuses an older reading and one the
        // same, and takes a newer one.
        const mark = (number) => ({ key: "root-a", number, generation: 0 });
        assert.ok(before.marks.includes("view-1|root-a 5 0"));
        for (const stale of [4, 5])
          assert.equal(
            await taken({ store: views, id: "view-1", mark: mark(stale) }),
            false,
          );
        assert.equal(
          await write({
            store: views,
            query: { "headers.id": "view-1" },
            data: { "body.value": 40 },
            mark: mark(4),
          }),
          null,
        );
        assert.equal((await read("view-1")).body.value, 2);
        const written = await write({
          store: views,
          query: { "headers.id": "view-1" },
          data: { "body.value": 60 },
          mark: mark(6),
        });
        assert.equal(written.body.value, 60);
        assert.equal(
          await taken({ store: views, id: "view-1", mark: mark(6) }),
          false,
        );
        // The same number read again by a later replay is newer.
        assert.equal(
          await taken({
            store: views,
            id: "view-1",
            mark: { key: "root-a", number: 6, generation: first },
          }),
          true,
        );
        // What was kept of a row that went still refuses an older reading.
        assert.ok(before.marks.includes("view-gone|root-c 4 0"));
        assert.equal(
          await write({
            store: views,
            query: { "headers.id": "view-gone" },
            data: { "headers.id": "view-gone", "body.title": "back" },
            mark: { key: "root-c", number: 3, generation: 0 },
          }),
          null,
        );
        assert.equal(await read("view-gone"), undefined);
        // A new row, the unique index it meets, and a removal.
        const id = randomUUID();
        await write({
          store: views,
          query: { "headers.id": id },
          data: { "headers.id": id, "body.title": "new" },
          mark: { key: "root-new", number: 0, generation: 0 },
        });
        const twin = randomUUID();
        await assert.rejects(
          write({
            store: views,
            query: { "headers.id": twin },
            data: { "headers.id": twin, "body.title": "new" },
            mark: { key: "root-new", number: 1, generation: 0 },
          }),
          { statusCode: 409 },
        );
        await remove({
          store: views,
          query: { "headers.id": id },
          mark: { key: "root-new", number: 2, generation: 0 },
        });
        assert.equal(await read(id), undefined);

        // Warm second starts, keeping and pruning, change nothing, and the
        // count of replays still only goes up.
        let last = await generation({ store: views });
        for (const prune of [false, true]) {
          const warm = await held(namespace);
          const again = await start(namespace, { prune });
          await alike(namespace);
          assert.deepEqual(await held(namespace), warm);
          const next = await generation({ store: again });
          assert.ok(next > last);
          last = next;
        }
      });

      it("should start six instances at once into the fresh schema with every row and mark", async () => {
        const namespace = `${run}_${name}_race`;
        await load({ database, namespace, path });
        const before = await held(namespace);
        // A pool each, as each instance has: none waits on another's connection.
        const started = await Promise.all(
          Array.from({ length: 6 }, () =>
            createStore({ database: pool(2), namespace, ...declared }),
          ),
        );
        await alike(namespace);
        assert.deepEqual(await held(namespace), before);
        assert.ok(
          (await generation({ store: started[0] })) > before.generation,
        );
      });
    });
  }

  it("should have the latest fixture be exactly what a fresh start makes", async () => {
    const { name, path } = frozen.at(-1);
    const namespace = `${run}_${name}_raw`;
    await load({ database, namespace, path });
    assert.deepEqual(
      await catalog({ database, namespace }),
      expected,
      "Startup DDL changed: add the next frozen fixture (see the top of this file).",
    );
  });
});
