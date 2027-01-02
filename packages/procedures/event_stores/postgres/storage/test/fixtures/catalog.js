// What a migration replay gate needs of PostgreSQL itself: frozen fixtures
// loaded into a schema, and a schema's structure as its catalog has it.
// Shared by the event store's and the view store's `migration_replay.js`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Every frozen fixture of a directory, oldest first: `v0_*.sql`, `v1_*.sql`…
export const fixtures = (directory) =>
  readdirSync(directory)
    .filter((name) => /^v\d+_.+\.sql$/.test(name))
    .sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)))
    .map((name) => ({
      name: name.replace(/\.sql$/, ""),
      path: join(directory, name),
    }));

// A fixture names nothing by schema, so one file loads into any. All of it
// or none: one statement list is one transaction.
export const load = ({ database, namespace, path }) =>
  database.query(
    `BEGIN;
    CREATE SCHEMA "${namespace}";
    SET LOCAL search_path = "${namespace}";
    ${readFileSync(path, "utf8")};
    COMMIT;`,
  );

// A schema's columns, constraints, indexes, sequences and functions, with
// the schema's own name taken out, so two schemas made alike compare equal.
// Columns are by name, not position: a column added later sits last.
export const catalog = async ({ database, namespace }) => {
  const rows = async (text) =>
    (await database.query(text, [namespace])).rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value == "string"
            ? value.replaceAll(`${namespace}.`, "")
            : value,
        ]),
      ),
    );
  const indexes = await rows(
    `SELECT c.relname AS name, t.relname AS "table",
        i.indisvalid AND i.indisready AS usable,
        pg_get_indexdef(i.indexrelid) AS definition
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 ORDER BY c.relname`,
  );
  const unusable = indexes.filter(({ usable }) => !usable);
  if (unusable.length)
    throw new Error(
      `Indexes not valid and ready in ${namespace}: ${unusable.map(({ name }) => name).join(", ")}.`,
    );
  return {
    columns: await rows(
      `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_schema = $1 ORDER BY table_name, column_name`,
    ),
    constraints: await rows(
      `SELECT t.relname AS "table", c.conname AS name, c.contype AS type,
          pg_get_constraintdef(c.oid) AS definition
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname = $1 ORDER BY t.relname, c.conname`,
    ),
    indexes,
    sequences: await rows(
      `SELECT c.relname AS name, s.seqtypid::regtype::text AS type,
          s.seqstart::text AS start, s.seqincrement::text AS increment,
          s.seqmin::text AS min, s.seqmax::text AS max,
          s.seqcache::text AS cache, s.seqcycle AS cycle
        FROM pg_sequence s
        JOIN pg_class c ON c.oid = s.seqrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 ORDER BY c.relname`,
    ),
    functions: await rows(
      `SELECT p.proname AS name,
          pg_get_function_identity_arguments(p.oid) AS arguments,
          pg_get_function_result(p.oid) AS result,
          l.lanname AS language, p.provolatile AS volatility,
          p.proparallel AS parallel, p.proisstrict AS strict,
          p.prosecdef AS definer, p.proconfig::text AS config,
          p.prosrc AS source
        FROM pg_proc p
        JOIN pg_language l ON l.oid = p.prolang
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = $1 ORDER BY p.proname, arguments`,
    ),
  };
};
