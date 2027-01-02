-- FROZEN FIXTURE. Append-only: never edit this file. When startup DDL changes,
-- add the next vN_*.sql beside it (test/integration/migration_replay.js says how).
-- The schema current startup DDL makes, as pg_dump wrote it, with seeded rows.
-- Names are unqualified: the test loads this into a schema of its own.

CREATE TABLE blockchain (
    hash text NOT NULL,
    number bigint NOT NULL,
    created timestamp with time zone NOT NULL,
    doc jsonb NOT NULL,
    events bytea NOT NULL,
    snapshots bytea NOT NULL,
    txs bytea NOT NULL,
    CONSTRAINT blockchain_number_check CHECK (((number >= 0) AND (number <= '9007199254740991'::bigint)))
);

CREATE TABLE counts (
    root text NOT NULL,
    value bigint NOT NULL,
    updated timestamp with time zone NOT NULL,
    pending_block boolean DEFAULT true NOT NULL,
    CONSTRAINT counts_value_check CHECK (((value >= 0) AND (value <= '9007199254740991'::bigint)))
);

CREATE TABLE events (
    hash text NOT NULL,
    nonce text NOT NULL,
    root text NOT NULL,
    number bigint NOT NULL,
    created timestamp with time zone NOT NULL,
    committed timestamp with time zone DEFAULT now() NOT NULL,
    idempotency text NOT NULL,
    doc jsonb NOT NULL,
    CONSTRAINT events_number_check CHECK (((number >= 0) AND (number <= '9007199254740991'::bigint)))
);

CREATE TABLE publications (
    hash text NOT NULL,
    created timestamp with time zone NOT NULL,
    attempts bigint DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    quarantined_at timestamp with time zone,
    doc jsonb NOT NULL
);

CREATE TABLE snapshots (
    hash text NOT NULL,
    nonce text NOT NULL,
    root text NOT NULL,
    kind text DEFAULT 'block'::text NOT NULL,
    number bigint NOT NULL,
    last_event_number bigint DEFAULT 0 NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    created timestamp with time zone NOT NULL,
    committed timestamp with time zone DEFAULT now() NOT NULL,
    doc jsonb NOT NULL,
    events bytea NOT NULL,
    CONSTRAINT snapshots_kind_check CHECK ((kind = ANY (ARRAY['block'::text, 'operational'::text]))),
    CONSTRAINT snapshots_last_event_number_check CHECK (((last_event_number >= 0) AND (last_event_number <= '9007199254740991'::bigint))),
    CONSTRAINT snapshots_number_check CHECK (((number >= 0) AND (number <= '9007199254740991'::bigint))),
    CONSTRAINT snapshots_schema_version_check CHECK ((schema_version >= 1))
);

INSERT INTO blockchain (hash, number, created, doc, events, snapshots, txs) VALUES ('block-0', 0, '2026-01-01 00:20:00+00', '{"hash": "block-0", "headers": {"number": 0, "created": "2026-01-01T00:20:00.000Z"}}', '\x01', '\x02', '\x03');

INSERT INTO counts (root, value, updated, pending_block) VALUES ('root-a', 3, '2026-01-01 00:02:00+00', true);
INSERT INTO counts (root, value, updated, pending_block) VALUES ('root-b', 1, '2026-01-01 00:03:00+00', true);
INSERT INTO counts (root, value, updated, pending_block) VALUES ('root-c', 2, '2026-01-01 00:03:00+00', false);

INSERT INTO events (hash, nonce, root, number, created, committed, idempotency, doc) VALUES ('event-root-a-0', 'event-nonce-root-a-0', 'root-a', 0, '2026-01-01 00:00:00+00', '2026-01-01 00:00:01+00', 'event-idempotency-root-a-0', '{"hash": "event-root-a-0", "headers": {"root": "root-a", "nonce": "event-nonce-root-a-0", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 0, "created": "2026-01-01T00:00:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-a-0"}, "payload": {"label": "root-a 0"}}');
INSERT INTO events (hash, nonce, root, number, created, committed, idempotency, doc) VALUES ('event-root-a-1', 'event-nonce-root-a-1', 'root-a', 1, '2026-01-01 00:01:00+00', '2026-01-01 00:01:01+00', 'event-idempotency-root-a-1', '{"hash": "event-root-a-1", "headers": {"root": "root-a", "nonce": "event-nonce-root-a-1", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 1, "created": "2026-01-01T00:01:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-a-1"}, "payload": {"label": "root-a 1"}}');
INSERT INTO events (hash, nonce, root, number, created, committed, idempotency, doc) VALUES ('event-root-a-2', 'event-nonce-root-a-2', 'root-a', 2, '2026-01-01 00:02:00+00', '2026-01-01 00:02:01+00', 'event-idempotency-root-a-2', '{"hash": "event-root-a-2", "headers": {"root": "root-a", "nonce": "event-nonce-root-a-2", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 2, "created": "2026-01-01T00:02:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-a-2"}, "payload": {"label": "root-a 2"}}');
INSERT INTO events (hash, nonce, root, number, created, committed, idempotency, doc) VALUES ('event-root-b-0', 'event-nonce-root-b-0', 'root-b', 0, '2026-01-01 00:00:00+00', '2026-01-01 00:00:01+00', 'event-idempotency-root-b-0', '{"hash": "event-root-b-0", "headers": {"root": "root-b", "nonce": "event-nonce-root-b-0", "topic": "create.thing.core", "action": "create", "domain": "thing", "number": 0, "created": "2026-01-01T00:00:00.000Z", "network": "test.network", "service": "core", "version": 0, "idempotency": "event-idempotency-root-b-0"}, "payload": {"label": "root-b 0"}}');

INSERT INTO publications (hash, created, attempts, locked_until, next_attempt_at, quarantined_at, doc) VALUES ('publication-quarantined', '2026-01-01 00:31:00+00', 20, NULL, '2026-01-01 00:40:00+00', '2026-01-01 00:40:00+00', '{"hash": "publication-quarantined", "topic": "create.thing.core", "created": "2026-01-01T00:31:00.000Z"}');
INSERT INTO publications (hash, created, attempts, locked_until, next_attempt_at, quarantined_at, doc) VALUES ('publication-pending', '2026-01-01 00:30:00+00', 0, NULL, '2026-01-01 00:30:00+00', NULL, '{"hash": "publication-pending", "topic": "create.thing.core", "created": "2026-01-01T00:30:00.000Z"}');

INSERT INTO snapshots (hash, nonce, root, kind, number, last_event_number, schema_version, created, committed, doc, events) VALUES ('snapshot-block-root-a-0', 'snapshot-nonce-block-root-a-0', 'root-a', 'block', 0, 1, 1, '2026-01-01 00:10:00+00', '2026-01-01 00:10:01+00', '{"hash": "snapshot-block-root-a-0", "state": {"label": "root-a at 1"}, "headers": {"kind": "block", "root": "root-a", "nonce": "snapshot-nonce-block-root-a-0", "number": 0, "created": "2026-01-01T00:10:00.000Z", "schemaVersion": 1, "lastEventNumber": 1}}', '\x010203');
INSERT INTO snapshots (hash, nonce, root, kind, number, last_event_number, schema_version, created, committed, doc, events) VALUES ('snapshot-operational-root-a-0', 'snapshot-nonce-operational-root-a-0', 'root-a', 'operational', 0, 2, 1, '2026-01-01 00:10:00+00', '2026-01-01 00:10:01+00', '{"hash": "snapshot-operational-root-a-0", "state": {"label": "root-a at 2"}, "headers": {"kind": "operational", "root": "root-a", "nonce": "snapshot-nonce-operational-root-a-0", "number": 0, "created": "2026-01-01T00:10:00.000Z", "schemaVersion": 1, "lastEventNumber": 2}}', '\x010203');

ALTER TABLE ONLY blockchain
    ADD CONSTRAINT blockchain_number_key UNIQUE (number);

ALTER TABLE ONLY blockchain
    ADD CONSTRAINT blockchain_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY counts
    ADD CONSTRAINT counts_pkey PRIMARY KEY (root);

ALTER TABLE ONLY events
    ADD CONSTRAINT events_idempotency_key UNIQUE (idempotency);

ALTER TABLE ONLY events
    ADD CONSTRAINT events_nonce_key UNIQUE (nonce);

ALTER TABLE ONLY events
    ADD CONSTRAINT events_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY events
    ADD CONSTRAINT events_root_number_key UNIQUE (root, number);

ALTER TABLE ONLY publications
    ADD CONSTRAINT publications_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY snapshots
    ADD CONSTRAINT snapshots_nonce_key UNIQUE (nonce);

ALTER TABLE ONLY snapshots
    ADD CONSTRAINT snapshots_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY snapshots
    ADD CONSTRAINT snapshots_root_kind_number_key UNIQUE (root, kind, number);

CREATE INDEX counts_pending_block_updated_root ON counts USING btree (updated, root) WHERE pending_block;

CREATE INDEX counts_updated_reverse_root ON counts USING btree (updated DESC, root);

CREATE INDEX counts_updated_root ON counts USING btree (updated, root);

CREATE INDEX events_committed_number ON events USING btree (committed, number);

CREATE INDEX events_created_number ON events USING btree (created, number);

CREATE INDEX events_document ON events USING gin (doc jsonb_path_ops);

CREATE INDEX publications_pending ON publications USING btree (next_attempt_at, attempts, created, hash) WHERE (quarantined_at IS NULL);

CREATE INDEX snapshots_document ON snapshots USING gin (doc jsonb_path_ops);

CREATE INDEX snapshots_root_block_number ON snapshots USING btree (root, number DESC) WHERE (kind = 'block'::text);

CREATE INDEX snapshots_root_created ON snapshots USING btree (root, created DESC);

CREATE INDEX snapshots_root_schema_last_event ON snapshots USING btree (root, schema_version, last_event_number DESC, committed DESC);

