import deps from "../deps.js";

const number = "bigint NOT NULL CHECK (number BETWEEN 0 AND 9007199254740991)";

export default async ({ database, namespace = "public", indexes = [] }) => {
  const schema = deps.schema(namespace);
  const descriptors = Object.fromEntries(
    ["events", "snapshots", "counts", "blockchain", "publications"].map(
      (kind) => [
        kind,
        { database, table: `${schema}.${deps.identifier(kind)}`, kind },
      ],
    ),
  );
  const { events, snapshots, counts, blockchain, publications } = descriptors;

  await deps.db.createTransaction({
    database,
    // Each statement sees what was committed before it: what an initializer
    // ahead of this one made is seen once the lock is had.
    isolation: "READ COMMITTED",
    fn: async (transaction) => {
      const query = (text, values = []) =>
        deps.db.query({ database, transaction, text, values });

      // Serialize initializers, including CREATE SCHEMA/INDEX IF NOT EXISTS.
      await query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `blossm-event-store:${namespace}`,
      ]);
      await query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await query(`CREATE TABLE IF NOT EXISTS ${events.table} (
        hash text PRIMARY KEY,
        nonce text NOT NULL UNIQUE,
        root text NOT NULL,
        number ${number},
        created timestamptz NOT NULL,
        committed timestamptz NOT NULL DEFAULT NOW(),
        idempotency text NOT NULL UNIQUE,
        doc jsonb NOT NULL,
        UNIQUE (root, number)
      )`);
      const { rows: existingEventCols } = await query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'events'`,
        [namespace],
      );
      if (
        existingEventCols.length &&
        !existingEventCols.some((row) => row.column_name === "committed")
      ) {
        await query(
          `ALTER TABLE ${events.table}
            ADD COLUMN IF NOT EXISTS committed timestamptz NOT NULL DEFAULT NOW()`,
        );
        await query(`UPDATE ${events.table} SET committed = created`);
      }
      await query(`CREATE TABLE IF NOT EXISTS ${snapshots.table} (
        hash text PRIMARY KEY,
        nonce text NOT NULL UNIQUE,
        root text NOT NULL,
        kind text NOT NULL DEFAULT 'block' CHECK (kind IN ('block', 'operational')),
        number ${number},
        last_event_number bigint NOT NULL DEFAULT 0 CHECK (last_event_number BETWEEN 0 AND 9007199254740991),
        schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
        created timestamptz NOT NULL,
        committed timestamptz NOT NULL DEFAULT NOW(),
        doc jsonb NOT NULL,
        events bytea NOT NULL,
        UNIQUE (root, kind, number)
      )`);
      const { rows: existingSnapshotCols } = await query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'snapshots'`,
        [namespace],
      );
      if (
        existingSnapshotCols.length &&
        !existingSnapshotCols.some((row) => row.column_name === "schema_version")
      ) {
        await query(
          `ALTER TABLE ${snapshots.table}
            ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'block' CHECK (kind IN ('block', 'operational')),
            ADD COLUMN IF NOT EXISTS last_event_number bigint NOT NULL DEFAULT 0 CHECK (last_event_number BETWEEN 0 AND 9007199254740991),
            ADD COLUMN IF NOT EXISTS schema_version integer NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
            ADD COLUMN IF NOT EXISTS committed timestamptz NOT NULL DEFAULT NOW()`,
        );
        await query(
          `UPDATE ${snapshots.table}
            SET last_event_number = COALESCE((doc->'headers'->>'lastEventNumber')::bigint, number),
                committed = COALESCE((doc->'headers'->>'committed')::timestamptz, created)`,
        );
        await query(
          `ALTER TABLE ${snapshots.table}
            DROP CONSTRAINT IF EXISTS snapshots_root_number_key,
            ADD CONSTRAINT snapshots_root_kind_number_key UNIQUE (root, kind, number)`,
        );
      }
      await query(`CREATE TABLE IF NOT EXISTS ${counts.table} (
        root text PRIMARY KEY,
        value bigint NOT NULL CHECK (value BETWEEN 0 AND 9007199254740991),
        updated timestamptz NOT NULL,
        pending_block boolean NOT NULL DEFAULT true
      )`);
      await query(
        `ALTER TABLE ${counts.table}
          ADD COLUMN IF NOT EXISTS pending_block boolean NOT NULL DEFAULT true`,
      );
      await query(`CREATE TABLE IF NOT EXISTS ${blockchain.table} (
        hash text PRIMARY KEY,
        number ${number} UNIQUE,
        created timestamptz NOT NULL,
        doc jsonb NOT NULL,
        events bytea NOT NULL,
        snapshots bytea NOT NULL,
        txs bytea NOT NULL
      )`);
      await query(`CREATE TABLE IF NOT EXISTS ${publications.table} (
        hash text PRIMARY KEY,
        created timestamptz NOT NULL,
        attempts bigint NOT NULL DEFAULT 0,
        locked_until timestamptz,
        next_attempt_at timestamptz NOT NULL DEFAULT NOW(),
        quarantined_at timestamptz,
        doc jsonb NOT NULL
      )`);
      // A pre-Part-2 `publications_pending` is on other columns and covers
      // quarantined rows: dropped here, it is made below as it is now.
      const { rows: leased } = await query(
        `SELECT 1 FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'publications' AND column_name = 'locked_until'`,
        [namespace],
      );
      if (!leased.length)
        await query(`DROP INDEX IF EXISTS ${schema}.publications_pending`);
      await query(
        `ALTER TABLE ${publications.table}
          ADD COLUMN IF NOT EXISTS locked_until timestamptz,
          ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT NOW(),
          ADD COLUMN IF NOT EXISTS quarantined_at timestamptz`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS publications_pending ON ${publications.table} (next_attempt_at, attempts, created, hash) WHERE quarantined_at IS NULL`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS events_created_number ON ${events.table} (created, number)`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS events_committed_number ON ${events.table} (committed, number)`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS snapshots_root_created ON ${snapshots.table} (root, created DESC)`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS snapshots_root_schema_last_event ON ${snapshots.table} (root, schema_version, last_event_number DESC, committed DESC)`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS snapshots_root_block_number ON ${snapshots.table} (root, number DESC) WHERE kind = 'block'`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS counts_updated_root ON ${counts.table} (updated, root)`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS counts_updated_reverse_root ON ${counts.table} (updated DESC, root)`,
      );
      await query(
        `CREATE INDEX IF NOT EXISTS counts_pending_block_updated_root ON ${counts.table} (updated, root) WHERE pending_block`,
      );

      // One GIN index covers declared payload/state paths and array traversal.
      if (indexes.length)
        for (const store of [events, snapshots])
          await query(
            `CREATE INDEX IF NOT EXISTS ${store.kind}_document ON ${store.table} USING gin (doc jsonb_path_ops)`,
          );
    },
  });

  return {
    eventStore: events,
    snapshotStore: snapshots,
    countsStore: counts,
    blockchainStore: blockchain,
    publicationsStore: publications,
  };
};
