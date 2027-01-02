-- FROZEN FIXTURE. Append-only: never edit this file. When startup DDL changes,
-- add the next vN_*.sql beside it (test/integration/migration_replay.js says how).
-- The schema startup DDL made before Part 2 (src/stores.js before 373c5ad75),
-- for a store with declared document indexes, with seeded rows.
-- Names are unqualified: the test loads this into a schema of its own.

CREATE TABLE events (
    hash text PRIMARY KEY,
    nonce text NOT NULL UNIQUE,
    root text NOT NULL,
    number bigint NOT NULL CHECK (number BETWEEN 0 AND 9007199254740991),
    created timestamptz NOT NULL,
    idempotency text NOT NULL UNIQUE,
    doc jsonb NOT NULL,
    UNIQUE (root, number)
);

CREATE TABLE snapshots (
    hash text PRIMARY KEY,
    nonce text NOT NULL UNIQUE,
    root text NOT NULL,
    number bigint NOT NULL CHECK (number BETWEEN 0 AND 9007199254740991),
    created timestamptz NOT NULL,
    doc jsonb NOT NULL,
    events bytea NOT NULL,
    UNIQUE (root, number)
);

CREATE TABLE counts (
    root text PRIMARY KEY,
    value bigint NOT NULL CHECK (value BETWEEN 0 AND 9007199254740991),
    updated timestamptz NOT NULL
);

CREATE TABLE blockchain (
    hash text PRIMARY KEY,
    number bigint NOT NULL CHECK (number BETWEEN 0 AND 9007199254740991) UNIQUE,
    created timestamptz NOT NULL,
    doc jsonb NOT NULL,
    events bytea NOT NULL,
    snapshots bytea NOT NULL,
    txs bytea NOT NULL
);

CREATE TABLE publications (
    hash text PRIMARY KEY,
    created timestamptz NOT NULL,
    attempts bigint NOT NULL DEFAULT 0,
    doc jsonb NOT NULL
);

CREATE INDEX publications_pending ON publications (attempts, created, hash);
CREATE INDEX events_created_number ON events (created, number);
CREATE INDEX snapshots_root_created ON snapshots (root, created DESC);
CREATE INDEX counts_updated_root ON counts (updated, root);
CREATE INDEX counts_updated_reverse_root ON counts (updated DESC, root);
CREATE INDEX events_document ON events USING gin (doc jsonb_path_ops);
CREATE INDEX snapshots_document ON snapshots USING gin (doc jsonb_path_ops);

INSERT INTO events (hash, nonce, root, number, created, idempotency, doc) VALUES ('event-root-a-0', 'event-nonce-root-a-0', 'root-a', 0, '2026-01-01 00:00:00+00', 'event-idempotency-root-a-0', '{"hash": "event-root-a-0", "headers": {"root": "root-a", "nonce": "event-nonce-root-a-0", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 0, "created": "2026-01-01T00:00:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-a-0"}, "payload": {"label": "root-a 0"}}');
INSERT INTO events (hash, nonce, root, number, created, idempotency, doc) VALUES ('event-root-a-1', 'event-nonce-root-a-1', 'root-a', 1, '2026-01-01 00:01:00+00', 'event-idempotency-root-a-1', '{"hash": "event-root-a-1", "headers": {"root": "root-a", "nonce": "event-nonce-root-a-1", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 1, "created": "2026-01-01T00:01:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-a-1"}, "payload": {"label": "root-a 1"}}');
INSERT INTO events (hash, nonce, root, number, created, idempotency, doc) VALUES ('event-root-a-2', 'event-nonce-root-a-2', 'root-a', 2, '2026-01-01 00:02:00+00', 'event-idempotency-root-a-2', '{"hash": "event-root-a-2", "headers": {"root": "root-a", "nonce": "event-nonce-root-a-2", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 2, "created": "2026-01-01T00:02:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-a-2"}, "payload": {"label": "root-a 2"}}');
INSERT INTO events (hash, nonce, root, number, created, idempotency, doc) VALUES ('event-root-b-0', 'event-nonce-root-b-0', 'root-b', 0, '2026-01-01 00:00:00+00', 'event-idempotency-root-b-0', '{"hash": "event-root-b-0", "headers": {"root": "root-b", "nonce": "event-nonce-root-b-0", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 0, "created": "2026-01-01T00:00:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-b-0"}, "payload": {"label": "root-b 0"}}');

-- One snapshot says how far it read and when it was committed; one, older still, says neither.
INSERT INTO snapshots (hash, nonce, root, number, created, doc, events) VALUES ('snapshot-root-a-0', 'snapshot-nonce-root-a-0', 'root-a', 0, '2026-01-01 00:10:00+00', '{"hash": "snapshot-root-a-0", "state": {"label": "root-a at 1"}, "headers": {"root": "root-a", "nonce": "snapshot-nonce-root-a-0", "number": 0, "created": "2026-01-01T00:10:00.000Z", "committed": "2026-01-01T00:10:05.000Z", "lastEventNumber": 1}}', '\x010203');
INSERT INTO snapshots (hash, nonce, root, number, created, doc, events) VALUES ('snapshot-root-b-3', 'snapshot-nonce-root-b-3', 'root-b', 3, '2026-01-01 00:11:00+00', '{"hash": "snapshot-root-b-3", "state": {"label": "root-b"}, "headers": {"root": "root-b", "nonce": "snapshot-nonce-root-b-3", "number": 3, "created": "2026-01-01T00:11:00.000Z"}}', '\x04');

INSERT INTO counts (root, value, updated) VALUES ('root-a', 3, '2026-01-01 00:02:00+00');
INSERT INTO counts (root, value, updated) VALUES ('root-b', 1, '2026-01-01 00:03:00+00');

INSERT INTO blockchain (hash, number, created, doc, events, snapshots, txs) VALUES ('block-0', 0, '2026-01-01 00:20:00+00', '{"hash": "block-0", "headers": {"number": 0, "created": "2026-01-01T00:20:00.000Z"}}', '\x01', '\x02', '\x03');

INSERT INTO publications (hash, created, attempts, doc) VALUES ('publication-pending', '2026-01-01 00:30:00+00', 0, '{"hash": "publication-pending", "topic": "create.thing.core", "created": "2026-01-01T00:30:00.000Z"}');
INSERT INTO publications (hash, created, attempts, doc) VALUES ('publication-retried', '2026-01-01 00:31:00+00', 3, '{"hash": "publication-retried", "topic": "create.thing.core", "created": "2026-01-01T00:31:00.000Z"}');
