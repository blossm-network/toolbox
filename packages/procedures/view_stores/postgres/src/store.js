import deps from "../deps.js";
import typed from "./schema.js";
import { declared, named, plain } from "./search.js";
import { held, sorted } from "./query.js";
import unique from "./unique.js";

// What an index may say. Anything else is refused, not passed over.
const options = [
  "name",
  "weights",
  "unique",
  "sparse",
  "partialFilterExpression",
];

const CLOUD_ENVS = new Set(["development", "staging", "sandbox", "production"]);

const queryCatalogIndexes = async ({ database, namespace }) => {
  const { rows } = await deps.db.query({
    database,
    text: `SELECT c.relname AS indexname, i.indisvalid
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1
        AND t.relname = 'views'
        AND (c.relname = 'views_context' OR c.relname ~ $2)`,
    values: [namespace, "^views_(search|unique|index)_"],
  });
  return new Map(rows.map((row) => [row.indexname, row.indisvalid]));
};

// Ensures one index outside any transaction via CREATE INDEX CONCURRENTLY.
// Recovers from an earlier failed concurrent build (indisvalid = false) by
// dropping the invalid index first, and tolerates concurrent deploy races.
const ensureIndexConcurrently = async ({
  database,
  namespace,
  schemaName,
  table,
  name,
  on,
  isUnique,
  existing,
}) => {
  const valid = existing.get(name);
  if (valid === true) return;
  if (valid === false) {
    await deps.db.query({
      database,
      text: `DROP INDEX CONCURRENTLY IF EXISTS ${schemaName}.${deps.db.identifier(name)}`,
    });
  }
  const createSql = `CREATE ${isUnique ? "UNIQUE " : ""}INDEX CONCURRENTLY ${name} ON ${table} ${on}`;
  const dropInvalidIfPresent = async () => {
    const refreshed = await queryCatalogIndexes({ database, namespace });
    if (refreshed.get(name) === false) {
      await deps.db.query({
        database,
        text: `DROP INDEX CONCURRENTLY IF EXISTS ${schemaName}.${deps.db.identifier(name)}`,
      });
    }
    return refreshed;
  };
  try {
    await deps.db.query({ database, text: createSql });
  } catch (error) {
    const isCatalogRace =
      error?.code === "42P07" ||
      (error?.code === "23505" && error?.constraint !== name);
    if (!isCatalogRace) {
      await dropInvalidIfPresent();
      throw error;
    }
    const refreshed = await queryCatalogIndexes({ database, namespace });
    if (refreshed.get(name) === true) return;
    if (refreshed.get(name) === false) {
      await deps.db.query({
        database,
        text: `DROP INDEX CONCURRENTLY IF EXISTS ${schemaName}.${deps.db.identifier(name)}`,
      });
      try {
        await deps.db.query({ database, text: createSql });
      } catch (retryError) {
        await dropInvalidIfPresent();
        throw retryError;
      }
      return;
    }
    throw error;
  }
};

// One PostgreSQL schema for the view store, holding one table of rows. A
// row's document is `{ body, headers, trace }`, as the MongoDB view store
// keeps it, with dates as ISO text.
// `filters` are the fields reads are answered by, and `sorts` the orders
// they are given in: each a list of `{ path: 1 or -1 }`.
export default async ({
  database,
  namespace,
  schema,
  indexes = [],
  filters = [],
  sorts = [],
  // Prune undeclared indexes/functions in local/test runs by default; in
  // deployed cloud environments keep old revision indexes until post-cutover
  // prune is run explicitly so rolling revisions never drop each other's DDL.
  prune = !CLOUD_ENVS.has(process.env.NODE_ENV),
}) => {
  const schemaName = deps.db.schema(namespace);
  const table = `${schemaName}.views`;
  for (const [, given = {}] of indexes) {
    const unknown = Object.keys(given).filter((key) => !options.includes(key));
    if (unknown.length)
      throw new TypeError(
        `A PostgreSQL view store's index can't be ${unknown.join(", ")}.`,
      );
    const filter = given.partialFilterExpression;
    if (
      [given.unique, given.sparse].some(
        (value) => value !== undefined && typeof value != "boolean",
      ) ||
      (filter !== undefined &&
        (filter === null || typeof filter != "object" || Array.isArray(filter)))
    )
      throw new TypeError(
        "An index's unique and sparse are true or false, and its partialFilterExpression a query.",
      );
  }
  const marks = `${schemaName}.view_marks`;
  const generations = `${schemaName}.replay_generation`;
  // The text of a list of JSON values, one piece to a line.
  const strings = `${schemaName}.view_strings`;
  const search = declared({ indexes, strings });
  const rows = typed(schema);
  const only = unique({
    indexes,
    schema: rows,
    within: schemaName,
  });
  // An index of what each row holds at the fields of a filter, and one in
  // the order of each sort. Both by name of what they are on.
  const ordinary = new Map();
  const keyed = (keys, refused = () => false) => {
    const paths = Object.keys(keys ?? {});
    const bad = paths.find(
      (path) => !plain(path) || ![1, -1].includes(keys[path]) || refused(path),
    );
    if (bad != null || !paths.length)
      throw new TypeError(`An index can't be on "${bad ?? ""}".`);
    return paths;
  };
  for (const keys of filters) {
    const on = `USING gin (${keyed(keys)
      .map((path) => `${held(path)} jsonb_path_ops`)
      .join(", ")})`;
    ordinary.set(named("views_index", on), on);
  }
  for (const keys of sorts) {
    // One value a row, which a list is not.
    const on = `(${keyed(keys, (path) => rows.field(path).list)
      .map((path) => sorted({ schema: rows, path, direction: keys[path] }))
      .join(", ")})`;
    ordinary.set(named("views_index", on), on);
  }
  let trigram = false;
  let extension;

  // Phase 1: Transactional bootstrap of schema, tables, sequence, and helper functions.
  await deps.db.createTransaction({
    database,
    // Each statement sees what was committed before it: what an initializer
    // ahead of this one made is seen once the lock is had.
    isolation: "READ COMMITTED",
    fn: async () => {
      const query = (text, values = []) =>
        deps.db.query({ database, text, values });
      // Serialize initializers, including CREATE ... IF NOT EXISTS.
      await query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `blossm-view-store:${namespace}`,
      ]);
      // What a function is on is bound when it is made: by PostgreSQL's own
      // functions and operators, whatever the connection searches.
      await query("SET LOCAL search_path = pg_catalog, pg_temp");
      await query(`CREATE SCHEMA IF NOT EXISTS ${schemaName}`);
      // A check passes on null, so a missing or non-text id is ruled out
      // by name.
      await query(`CREATE TABLE IF NOT EXISTS ${table} (
        id text PRIMARY KEY,
        doc jsonb NOT NULL,
        CHECK (
          jsonb_typeof(doc #> '{headers,id}') IS NOT DISTINCT FROM 'string'
          AND doc #>> '{headers,id}' = id
        )
      )`);
      // The greatest mark each row took from each root that feeds it, as
      // `{ key: [number, generation] }`, kept apart from the rows so that
      // it outlasts a row's removal: an older reading that arrives after a
      // removal is known as older, and makes no row. Nothing takes a row
      // out of here.
      await query(`CREATE TABLE IF NOT EXISTS ${marks} (
        id text PRIMARY KEY,
        marks jsonb NOT NULL
      )`);
      // What a replay is given before it reads any root: a number above
      // zero, higher each time, whoever asks.
      await query(`CREATE SEQUENCE IF NOT EXISTS ${generations}`);

      await query(`CREATE OR REPLACE FUNCTION ${strings}(jsonb) RETURNS text
        LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
          SELECT coalesce(string_agg(member #>> '{}', E'\n' ORDER BY position), '')
          FROM jsonb_array_elements($1) WITH ORDINALITY AS members(member, position)
          WHERE jsonb_typeof(member) = 'string'
        $$`);
      const {
        rows: [foundExtension],
      } = await query(
        `SELECT quote_ident(n.nspname) AS schema FROM pg_extension e
         JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'`,
      );
      extension = foundExtension;
      trigram = Boolean(extension);
      for (const [name, body] of only.functions)
        await query(`CREATE OR REPLACE FUNCTION ${schemaName}.${name}${body}`);
    },
  });

  // Phase 2: Additive non-blocking CREATE INDEX CONCURRENTLY outside any transaction.
  const wanted = new Map();
  wanted.set("views_context", "((doc #> '{headers,context}'))");
  for (const [name, on] of only.indexes) wanted.set(name, on);
  for (const [name, on] of ordinary) wanted.set(name, on);
  if (search.fields.length)
    wanted.set(
      named("views_search", search.vector),
      `USING gin ((${search.vector}))`,
    );
  if (extension)
    for (const { text, partial } of search.fields)
      if (partial)
        wanted.set(
          named("views_search", text),
          `USING gin ((${text}) ${extension.schema}.gin_trgm_ops)`,
        );

  const existing = await queryCatalogIndexes({ database, namespace });

  for (const [name, on] of wanted) {
    await ensureIndexConcurrently({
      database,
      namespace,
      schemaName,
      table,
      name,
      on,
      isUnique: only.indexes.has(name),
      existing,
    });
  }

  // Phase 3: Optional post-cutover prune of obsolete indexes and partial functions.
  if (prune) {
    for (const indexname of existing.keys()) {
      if (indexname === "views_context" || wanted.has(indexname)) continue;
      await deps.db.query({
        database,
        text: `DROP INDEX CONCURRENTLY IF EXISTS ${schemaName}.${deps.db.identifier(indexname)}`,
      });
    }
    const { rows: conditions } = await deps.db.query({
      database,
      text: `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = $1 AND p.proname ~ $2`,
      values: [namespace, "^views_partial_"],
    });
    for (const { proname } of conditions)
      if (!only.functions.has(proname))
        await deps.db.query({
          database,
          text: `DROP FUNCTION IF EXISTS ${schemaName}.${deps.db.identifier(proname)}(jsonb)`,
        });
  }

  return {
    database,
    table,
    marks,
    generations,
    schema: rows,
    search,
    trigram,
    filters: new Set(filters.flatMap(Object.keys)),
    sorts: new Set(sorts.flatMap(Object.keys)),
  };
};
