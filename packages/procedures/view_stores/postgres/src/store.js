import deps from "../deps.js";
import typed from "./schema.js";
import { declared, named } from "./search.js";
import unique from "./unique.js";

// What an index may say. Anything else is refused, not passed over.
const options = [
  "name",
  "weights",
  "unique",
  "sparse",
  "partialFilterExpression",
];

// One PostgreSQL schema for the view store, holding one table of rows. A
// row's document is `{ body, headers, trace }`, as the MongoDB view store
// keeps it, with dates as ISO text.
export default async ({ database, namespace, schema, indexes = [] }) => {
  const table = `${deps.db.schema(namespace)}.views`;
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
  // The text of a list of JSON values, one piece to a line.
  const strings = `${deps.db.schema(namespace)}.view_strings`;
  const search = declared({ indexes, strings });
  const rows = typed(schema);
  const only = unique({
    indexes,
    schema: rows,
    within: deps.db.schema(namespace),
  });
  let trigram = false;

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
      // What an index is on is bound when it is made: by PostgreSQL's own
      // functions and operators, whatever the connection searches.
      await query("SET LOCAL search_path = pg_catalog, pg_temp");
      await query(`CREATE SCHEMA IF NOT EXISTS ${deps.db.schema(namespace)}`);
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
      // Every read made for a context is scoped by it.
      await query(
        `CREATE INDEX IF NOT EXISTS views_context ON ${table} ((doc #> '{headers,context}'))`,
      );

      await query(`CREATE OR REPLACE FUNCTION ${strings}(jsonb) RETURNS text
        LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
          SELECT coalesce(string_agg(member #>> '{}', E'\n' ORDER BY position), '')
          FROM jsonb_array_elements($1) WITH ORDINALITY AS members(member, position)
          WHERE jsonb_typeof(member) = 'string'
        $$`);
      // An index for the words of the row, and one for each field whose
      // text is matched in part. The second kind needs the pg_trgm
      // extension, which only an administrator of the database can add;
      // without it the same search reads every row.
      const {
        rows: [extension],
      } = await query(
        `SELECT quote_ident(n.nspname) AS schema FROM pg_extension e
         JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'`,
      );
      trigram = Boolean(extension);
      const wanted = new Map();
      // A value, or values together, that one row at most may have. Made
      // over rows that already break it, this fails, and so does the store.
      for (const [name, body] of only.functions)
        await query(
          `CREATE OR REPLACE FUNCTION ${deps.db.schema(namespace)}.${name}${body}`,
        );
      for (const [name, on] of only.indexes) wanted.set(name, on);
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
      // The indexes of an earlier declaration go.
      const { rows: existing } = await query(
        `SELECT indexname FROM pg_indexes
         WHERE schemaname = $1 AND tablename = 'views' AND indexname ~ $2`,
        [namespace, "^views_(search|unique)_"],
      );
      for (const { indexname } of existing)
        if (!wanted.has(indexname))
          await query(
            `DROP INDEX ${deps.db.schema(namespace)}.${deps.db.identifier(indexname)}`,
          );
      for (const [name, on] of wanted)
        await query(
          `CREATE ${only.indexes.has(name) ? "UNIQUE " : ""}INDEX IF NOT EXISTS ${name} ON ${table} ${on}`,
        );
      // The conditions no index is left to use.
      const { rows: conditions } = await query(
        `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = $1 AND p.proname ~ $2`,
        [namespace, "^views_partial_"],
      );
      for (const { proname } of conditions)
        if (!only.functions.has(proname))
          await query(
            `DROP FUNCTION ${deps.db.schema(namespace)}.${deps.db.identifier(proname)}(jsonb)`,
          );
    },
  });

  return { database, table, schema: rows, search, trigram };
};
