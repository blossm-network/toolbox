-- FROZEN FIXTURE. Append-only: never edit this file. When startup DDL changes,
-- add the next vN_*.sql beside it (test/integration/migration_replay.js says how).
-- The schema current startup DDL makes, as pg_dump wrote it, with seeded rows.
-- Names are unqualified: the test loads this into a schema of its own.

CREATE FUNCTION view_strings(jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $_$
          SELECT coalesce(string_agg(member #>> '{}', E'
' ORDER BY position), '')
          FROM jsonb_array_elements($1) WITH ORDINALITY AS members(member, position)
          WHERE jsonb_typeof(member) = 'string'
        $_$;

CREATE SEQUENCE replay_generation
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE view_marks (
    view_id text NOT NULL,
    root_key text NOT NULL,
    number bigint NOT NULL,
    generation bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT view_marks_generation_check CHECK ((generation >= 0)),
    CONSTRAINT view_marks_number_check CHECK ((number >= 0))
);

CREATE TABLE views (
    id text NOT NULL,
    doc jsonb NOT NULL,
    CONSTRAINT views_check CHECK (((NOT (jsonb_typeof((doc #> '{headers,id}'::text[])) IS DISTINCT FROM 'string'::text)) AND ((doc #>> '{headers,id}'::text[]) = id)))
);

INSERT INTO view_marks (view_id, root_key, number, generation, updated_at) VALUES ('view-1', 'root-a', 5, 0, '2026-01-01 00:50:00+00');
INSERT INTO view_marks (view_id, root_key, number, generation, updated_at) VALUES ('view-1', 'root-b', 2, 1, '2026-01-01 00:50:00+00');
INSERT INTO view_marks (view_id, root_key, number, generation, updated_at) VALUES ('view-2', 'root-a', 3, 0, '2026-01-01 00:50:00+00');
INSERT INTO view_marks (view_id, root_key, number, generation, updated_at) VALUES ('view-gone', 'root-c', 4, 0, '2026-01-01 00:50:00+00');

INSERT INTO views (id, doc) VALUES ('view-1', '{"body": {"title": "first", "value": 2}, "headers": {"id": "view-1", "created": "2027-01-02T12:41:29.106Z", "modified": "2027-01-02T12:41:29.106Z"}}');
INSERT INTO views (id, doc) VALUES ('view-2', '{"body": {"title": "second", "value": 7}, "headers": {"id": "view-2", "created": "2027-01-02T12:41:29.114Z", "modified": "2027-01-02T12:41:29.114Z"}}');

SELECT pg_catalog.setval('replay_generation', 5, true);

ALTER TABLE ONLY view_marks
    ADD CONSTRAINT view_marks_pkey PRIMARY KEY (view_id, root_key);

ALTER TABLE ONLY views
    ADD CONSTRAINT views_pkey PRIMARY KEY (id);

CREATE INDEX view_marks_updated_at ON view_marks USING btree (updated_at);

CREATE INDEX views_context ON views USING btree (((doc #> '{headers,context}'::text[])));

CREATE INDEX views_index_6fc7f5ac6a40bac2 ON views USING gin (((jsonb_path_query_array(doc, '$."body"."title"'::jsonpath, '{}'::jsonb, true) || jsonb_path_query_array(doc, '$."body"."title"[*]'::jsonpath, '{}'::jsonb, true))) jsonb_path_ops);

CREATE INDEX views_index_8f3e504872970f69 ON views USING btree ((
CASE
    WHEN (jsonb_typeof((doc #> ARRAY['body'::text, 'value'::text])) = 'number'::text) THEN ((doc #>> ARRAY['body'::text, 'value'::text]))::numeric
    ELSE NULL::numeric
END) DESC NULLS LAST);

CREATE UNIQUE INDEX views_unique_37e753d999d856b8 ON views USING btree (COALESCE((doc #> ARRAY['body'::text, 'title'::text]), 'null'::jsonb)) WHERE ((doc #> ARRAY['body'::text, 'title'::text]) IS NOT NULL);

