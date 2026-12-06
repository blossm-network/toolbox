import deps from "../deps.js";
import typed from "./schema.js";

// One PostgreSQL schema for the view store, holding one table of rows. A
// row's document is `{ body, headers, trace }`, as the MongoDB view store
// keeps it, with dates as ISO text.
export default async ({ database, namespace, schema }) => {
  const table = `${deps.db.schema(namespace)}.views`;

  await deps.db.createTransaction({
    database,
    fn: async () => {
      const query = (text, values = []) =>
        deps.db.query({ database, text, values });
      // Serialize initializers, including CREATE ... IF NOT EXISTS.
      await query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `blossm-view-store:${namespace}`,
      ]);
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
    },
  });

  return { database, table, schema: typed(schema) };
};
