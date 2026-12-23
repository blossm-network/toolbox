import deps from "./deps.js";
import buildQuery from "./src/query.js";
import { columns, encode, decode } from "./src/document.js";
import stores from "./src/stores.js";

export { stores };
export default stores;

export const find = async ({
  store,
  query,
  sort,
  select,
  limit = 100,
  transaction,
}) => {
  const result = await deps.db.query({
    database: store.database,
    ...buildQuery({ store, query, sort, select, limit }),
    transaction,
  });
  return result.rows.map((row) => decode({ kind: store.kind, row, select }));
};

export const stream = ({
  store,
  query,
  sort,
  limit,
  parallel = 1,
  signal,
  fn,
  transaction,
}) =>
  deps.db.stream({
    database: store.database,
    ...buildQuery({ store, query, sort, limit }),
    transaction,
    parallel,
    ...(signal && { signal }),
    fn: (row) => fn(decode({ kind: store.kind, row })),
  });

export const create = async ({ store, data, transaction }) => {
  if (!data.length) return [];

  // ponytail: one atomic insert, chunk inside a transaction above 9,362 events.
  const names = columns(store.kind);
  const values = data.flatMap((document) =>
    encode({ kind: store.kind, document }),
  );
  const tuples = data.map(
    (_, index) =>
      `(${names
        .map((_, column) => `$${index * names.length + column + 1}`)
        .join(", ")})`,
  );
  const result = await deps.db.query({
    database: store.database,
    text: `INSERT INTO ${store.table} (${names.join(
      ", ",
    )}) VALUES ${tuples.join(", ")} RETURNING *`,
    values,
    transaction,
  });
  return result.rows.map((row) => decode({ kind: store.kind, row }));
};

export const save = async ({
  store,
  data,
  transaction,
  onConflictDoNothing = false,
}) => {
  const names = columns(store.kind);
  const conflictClause = onConflictDoNothing
    ? "ON CONFLICT DO NOTHING"
    : `ON CONFLICT (hash) DO UPDATE SET ${names
        .filter((name) => name != "hash")
        .map((name) => `${name} = EXCLUDED.${name}`)
        .join(", ")}`;
  const result = await deps.db.query({
    database: store.database,
    text: `INSERT INTO ${store.table} (${names.join(", ")}) VALUES (${names
      .map((_, index) => `$${index + 1}`)
      .join(", ")})
      ${conflictClause}
      RETURNING *`,
    values: encode({ kind: store.kind, document: data }),
    transaction,
  });
  return result.rows[0]
    ? decode({ kind: store.kind, row: result.rows[0] })
    : undefined;
};

export const findPublications = async ({ store, limit, leaseMs = 60_000 }) => {
  const { rows } = await deps.db.query({
    database: store.database,
    text: `WITH claimed AS (
      SELECT hash FROM ${store.table}
      WHERE quarantined_at IS NULL
        AND next_attempt_at <= NOW()
        AND (locked_until IS NULL OR locked_until <= NOW())
      ORDER BY attempts, created, hash
      LIMIT $1
      FOR UPDATE SKIP LOCKED
    ),
    updated AS (
      UPDATE ${store.table} p
      SET locked_until = NOW() + ($2 * INTERVAL '1 millisecond')
      FROM claimed
      WHERE p.hash = claimed.hash
      RETURNING p.doc, p.attempts, p.created, p.hash
    )
    SELECT doc FROM updated ORDER BY attempts, created, hash`,
    values: [limit, leaseMs],
  });
  return rows.map((row) => decode({ kind: store.kind, row }));
};

export const removePublication = ({ store, query: { hash } }) =>
  deps.db.query({
    database: store.database,
    text: `DELETE FROM ${store.table} WHERE hash = $1`,
    values: [hash],
  });

export const incrementPublicationAttempts = async ({
  store,
  query: { hash },
  baseBackoffMs = 5_000,
  maxBackoffMs = 3_600_000,
  maxAttempts = 20,
}) => {
  const result = await deps.db.query({
    database: store.database,
    text: `UPDATE ${store.table}
      SET attempts = attempts + 1,
          locked_until = NULL,
          next_attempt_at = CASE
            WHEN attempts = 0 THEN NOW()
            ELSE NOW() + (LEAST($2::bigint, ($3::bigint * POWER(2, LEAST(attempts - 1, 20)))::bigint) * INTERVAL '1 millisecond')
          END,
          quarantined_at = CASE
            WHEN attempts + 1 >= $4 THEN NOW()
            ELSE quarantined_at
          END
      WHERE hash = $1
      RETURNING attempts, quarantined_at`,
    values: [hash, maxBackoffMs, baseBackoffMs, maxAttempts],
  });
  const row = result?.rows?.[0];
  if (row?.quarantined_at) {
    deps.logger.error(
      "Event publication quarantined after max delivery attempts.",
      {
        hash,
        attempts: Number(row.attempts),
        quarantinedAt: row.quarantined_at,
      },
    );
  }
  return result;
};

// Uses the partial index `counts_pending_block_updated_root (updated, root) WHERE pending_block`
// so block creation scans O(dirty_roots) rather than O(total_roots), while still
// excluding empty roots and roots already covered by a block snapshot before LIMIT.
export const streamPendingRoots = ({
  store,
  snapshotStore,
  query = {},
  sort,
  limit,
  parallel = 1,
  signal,
  fn,
  transaction,
}) => {
  const { text, values } = buildQuery({
    store,
    query: { ...query, pendingBlock: true, value: { $gt: 0 } },
    sort,
    limit,
  });
  const coveredGuard = snapshotStore
    ? ` AND NOT EXISTS (SELECT 1 FROM ${snapshotStore.table} s WHERE s.root = ${store.table}.root AND s.kind = 'block' AND s.last_event_number >= ${store.table}.value - 1)`
    : "";
  const sql = coveredGuard
    ? text.replace(/(?=\s+(?:ORDER BY|LIMIT)\b|$)/, coveredGuard)
    : text;
  return deps.db.stream({
    database: store.database,
    text: sql,
    values,
    transaction,
    parallel,
    ...(signal && { signal }),
    fn: (row) => fn(decode({ kind: store.kind, row })),
  });
};

// Clears `pending_block` only when no concurrent write advanced `counts.value`
// past the sealed snapshot count.
export const clearPendingBlocks = async ({ store, sealed, transaction }) => {
  if (!sealed?.length) return;
  const roots = sealed.map(({ root }) => root);
  const sealedCounts = sealed.map(({ sealedCount }) => sealedCount);
  await deps.db.query({
    database: store.database,
    text: `UPDATE ${store.table} c
      SET pending_block = false
      FROM unnest($1::text[], $2::bigint[]) AS s(root, sealed_count)
      WHERE c.root = s.root AND c.value <= s.sealed_count`,
    values: [roots, sealedCounts],
    transaction,
  });
};
