// The migration replay gate. Every schema startup DDL ever made is kept as a
// frozen fixture in ../fixtures/schemas, and each must start up, alone and
// under six instances at once, into exactly what a fresh start makes, with
// every row it held.
//
// When startup DDL changes, this fails until the new schema is added as the
// next fixture: start a fresh namespace with `indexes: ["label"]`, seed it,
// `pg_dump --schema=<it> --no-owner --no-privileges --column-inserts`, take
// out the schema's name, and save it as `v<N+1>_<what>.sql`. Never edit a
// fixture: each is what some database may still hold.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect } from "chai";
import { connect } from "@blossm/postgres-database";

import stores, {
  find,
  create,
  save,
  findPublications,
  removePublication,
  incrementPublicationAttempts,
  streamPendingRoots,
  clearPendingBlocks,
} from "../../index.js";
import { fixtures, load, catalog } from "../fixtures/catalog.js";

if (!process.env.TEST_POSTGRES_URL)
  throw new Error(
    "Set TEST_POSTGRES_URL to a disposable PostgreSQL test database.",
  );

// Every schema this suite creates contains this marker, and only those drop.
const run = `bmr_${randomUUID().slice(0, 8)}`;
const indexes = ["label"];
const tables = ["events", "snapshots", "counts", "blockchain", "publications"];
const frozen = fixtures(
  new URL("../fixtures/schemas", import.meta.url).pathname,
);
const created = "2026-10-22T00:00:00.000Z";

describe("Postgres event store migration replay", function () {
  this.timeout(60000);
  const pools = [];
  let database;
  let expected;

  const pool = (max) => {
    const made = connect({
      connectionString: process.env.TEST_POSTGRES_URL,
      max,
      connectionTimeoutMillis: 5000,
    });
    pools.push(made);
    return made;
  };
  // Every row of every table, by its first column.
  const held = async (namespace) =>
    Object.fromEntries(
      await Promise.all(
        tables.map(async (table) => [
          table,
          (
            await database.query(
              `SELECT * FROM "${namespace}"."${table}" ORDER BY 1`,
            )
          ).rows,
        ]),
      ),
    );
  // Each row as it was, in every column it had, and what an upgrade fills
  // in filled from the row itself.
  const kept = async (namespace, before) => {
    const after = await held(namespace);
    for (const table of tables) {
      expect(after[table], table).to.have.length(before[table].length);
      before[table].forEach((row, index) => {
        const now = after[table][index];
        for (const [column, value] of Object.entries(row))
          expect(now[column], `${table}.${column}`).to.deep.equal(value);
      });
    }
    for (const [index, row] of after.events.entries())
      expect(row.committed).to.deep.equal(
        before.events[index].committed ?? row.created,
      );
    for (const [index, row] of after.snapshots.entries()) {
      const { headers } = row.doc;
      expect(row.kind).to.equal(headers.kind ?? "block");
      expect(Number(row.last_event_number)).to.equal(
        headers.lastEventNumber ?? Number(row.number),
      );
      expect(row.committed).to.deep.equal(
        before.snapshots[index].committed ??
          (headers.committed ? new Date(headers.committed) : row.created),
      );
    }
    for (const row of after.counts)
      expect(row.pending_block).to.be.a("boolean");
    return after;
  };

  // node:assert, not chai: its failure prints which catalog rows differ.
  const alike = async (namespace, message) =>
    assert.deepEqual(
      await catalog({ database, namespace }),
      expected,
      ...(message ? [message] : []),
    );

  before(async () => {
    database = pool(4);
    expect(frozen.map(({ name }) => name.split("_")[0])).to.deep.equal(
      frozen.map((_, index) => `v${index}`),
    );
    const namespace = `${run}_fresh`;
    await stores({ database, namespace, indexes });
    expected = await catalog({ database, namespace });
    expect(expected.columns).to.not.be.empty;
  });

  after(async () => {
    try {
      const { rows } = await database.query(
        "SELECT nspname FROM pg_namespace WHERE position($1::text in nspname) > 0",
        [run],
      );
      for (const { nspname } of rows)
        await database.query(`DROP SCHEMA "${nspname}" CASCADE`);
    } finally {
      await Promise.allSettled(pools.map((made) => made.end()));
    }
  });

  for (const { name, path } of frozen) {
    describe(name, () => {
      it("should start one instance into the fresh schema with every row, and work", async () => {
        const namespace = `${run}_${name}_upgraded`;
        await load({ database, namespace, path });
        const before = await held(namespace);
        const upgraded = await stores({ database, namespace, indexes });
        await alike(namespace);
        await kept(namespace, before);

        // Reads of what was there, by the columns an upgrade adds.
        const seeded = await find({
          store: upgraded.eventStore,
          query: {
            "headers.root": "root-a",
            "headers.committed": { $lte: created },
          },
          sort: { "headers.number": 1 },
        });
        expect(seeded.map(({ hash }) => hash)).to.deep.equal(
          before.events
            .filter(({ root }) => root == "root-a")
            .map(({ hash }) => hash),
        );
        // Writes, and the constraints they meet.
        const id = randomUUID();
        const event = {
          hash: `hash-${id}`,
          headers: {
            nonce: `nonce-${id}`,
            root: "root-a",
            number: seeded.length,
            created,
            idempotency: `idempotency-${id}`,
          },
          payload: { label: "new" },
        };
        await create({ store: upgraded.eventStore, data: [event] });
        let conflict;
        try {
          await create({
            store: upgraded.eventStore,
            data: [{ ...event, hash: "other" }],
          });
        } catch (err) {
          conflict = err;
        }
        expect(conflict?.code).to.equal("23505");
        // A block and an operational snapshot of one root and number.
        for (const kind of ["block", "operational"])
          await save({
            store: upgraded.snapshotStore,
            data: {
              hash: `snapshot-${kind}-${id}`,
              headers: {
                nonce: `nonce-${kind}-${id}`,
                root: "root-new",
                kind,
                number: 0,
                lastEventNumber: 0,
                created,
              },
              state: {},
              events: Buffer.from([1]),
            },
          });
        expect(
          await find({
            store: upgraded.snapshotStore,
            query: { "headers.root": "root-new" },
          }),
        ).to.have.length(2);

        // Leasing: what is due and not quarantined, once, in order.
        const due = before.publications
          .filter((row) => !row.quarantined_at)
          .sort(
            (a, b) =>
              Number(a.attempts) - Number(b.attempts) || a.created - b.created,
          )
          .map(({ hash }) => hash);
        expect(due).to.not.be.empty;
        const claim = async () =>
          (
            await findPublications({
              store: upgraded.publicationsStore,
              limit: 10,
            })
          ).map(({ hash }) => hash);
        expect(await claim()).to.deep.equal(due);
        expect(await claim()).to.deep.equal([]);
        // A failed delivery of one never tried is due again at once.
        const untried = before.publications.find(
          (row) => !row.quarantined_at && Number(row.attempts) == 0,
        ).hash;
        await incrementPublicationAttempts({
          store: upgraded.publicationsStore,
          query: { hash: untried },
        });
        expect(await claim()).to.deep.equal([untried]);
        await removePublication({
          store: upgraded.publicationsStore,
          query: { hash: untried },
        });
        await save({
          store: upgraded.publicationsStore,
          data: { hash: `publication-${id}`, created, topic: "topic" },
        });
        expect(await claim()).to.deep.equal([`publication-${id}`]);

        // Roots awaiting a block, and sealing one.
        const pending = async () => {
          const roots = [];
          await streamPendingRoots({
            store: upgraded.countsStore,
            snapshotStore: upgraded.snapshotStore,
            fn: ({ root }) => roots.push(root),
          });
          return roots;
        };
        expect(await pending()).to.include("root-a");
        await clearPendingBlocks({
          store: upgraded.countsStore,
          sealed: [{ root: "root-a", sealedCount: 3 }],
        });
        expect(await pending()).to.not.include("root-a");

        // A warm second start changes nothing.
        const warm = await held(namespace);
        await stores({ database, namespace, indexes });
        await alike(namespace);
        expect(await held(namespace)).to.deep.equal(warm);
      });

      it("should start six instances at once into the fresh schema with every row", async () => {
        const namespace = `${run}_${name}_race`;
        await load({ database, namespace, path });
        const before = await held(namespace);
        // A pool each, as each instance has: none waits on another's connection.
        const started = await Promise.all(
          Array.from({ length: 6 }, () =>
            stores({ database: pool(1), namespace, indexes }),
          ),
        );
        expect(started).to.have.length(6);
        await alike(namespace);
        await kept(namespace, before);
      });
    });
  }

  it("should have the latest fixture be exactly what a fresh start makes", async () => {
    const { name, path } = frozen.at(-1);
    const namespace = `${run}_${name}_raw`;
    await load({ database, namespace, path });
    await alike(
      namespace,
      "Startup DDL changed: add the next frozen fixture (see the top of this file).",
    );
  });
});
