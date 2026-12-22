import deps from "../deps.js";
import translate from "./query.js";
import {
  apply,
  at,
  fits,
  isOperators,
  matches,
  names,
  refuse,
  step,
  supported,
} from "./apply.js";

// JSON would silently write a number that isn't finite as null.
const finite = (_, value) => {
  if (typeof value == "number" && !Number.isFinite(value))
    refuse("This update leaves a number that isn't valid.");
  return value;
};

// Whether a member of a list meets every condition the query puts on the
// list: on the member itself (`field` is null) or on a field of it.
const meets = (element, conditions) =>
  conditions.every(([field, condition]) => {
    const test = matches;
    const isObject =
      element !== null && typeof element == "object" && !Array.isArray(element);
    if (field != null) return isObject && test({ [field]: condition }, element);
    if (!isOperators(condition) || !("$elemMatch" in condition))
      return test({ value: condition }, { value: element });
    const { $elemMatch: inner, ...rest } = condition;
    return (
      (isOperators(inner)
        ? test({ value: inner }, { value: element })
        : isObject && test(inner, element)) &&
      (!Object.keys(rest).length || test({ value: rest }, { value: element }))
    );
  });

// The positional operator `$` stands for the first member of a list that
// meets the query's conditions on that list. It is resolved here, to that
// member's position, before the update is applied.
const positional = (doc, modifier, filter) =>
  Object.fromEntries(
    Object.entries(modifier).map(([operator, fields]) => [
      operator,
      Object.fromEntries(
        Object.entries(fields).map(([path, value]) => {
          const segments = path.split(".");
          const index = segments.indexOf("$");
          if (index < 0) return [path, value];
          if (segments.indexOf("$", index + 1) >= 0)
            refuse("A path takes the positional operator once.", { path });
          const list = segments.slice(0, index).join(".");
          const conditions = Object.entries(filter)
            .filter(([key]) => key == list || key.startsWith(`${list}.`))
            .map(([key, condition]) => [
              key == list ? null : key.slice(list.length + 1),
              condition,
            ]);
          // A member a condition says the list does not hold is no one
          // member, and MongoDB refuses the operator there too.
          if (
            conditions.some(
              ([field, condition]) =>
                isOperators(condition) &&
                ["$ne", "$not", "$nin"].some((key) => key in condition),
            )
          )
            refuse(
              "The positional operator can't follow a condition that excludes.",
              { path },
            );
          const elements = at(doc, list);
          const found =
            Array.isArray(elements) && conditions.length
              ? elements.findIndex((element) => meets(element, conditions))
              : -1;
          if (found < 0)
            refuse(
              "The query finds no one member of the list for the positional operator.",
              { path },
            );
          segments[index] = String(found);
          return [segments.join("."), value];
        }),
      ),
    ]),
  );

// No two paths in an update are the same, or one inside the other. A
// rename writes where it goes to as well.
const apart = (update) => {
  const paths = Object.entries(update).flatMap(([operator, fields]) => [
    ...Object.keys(fields ?? {}),
    ...(operator == "$rename" ? Object.values(fields ?? {}) : []),
  ]);
  for (const [i, path] of paths.entries())
    if (
      paths.some(
        (other, j) => i != j && (path == other || path.startsWith(`${other}.`)),
      )
    )
      refuse("A field is set one way in an update.", { path });
};

// Each name an update uses as `$[name]` has one array filter, a document
// of conditions on that name alone, and each filter is used. Checked before
// anything else reads the filters.
const named = (update, arrayFilters = []) => {
  const used = new Set(
    Object.entries(update)
      .flatMap(([key, fields]) =>
        key.startsWith("$") ? Object.keys(fields ?? {}) : [key],
      )
      .flatMap((path) => [...path.matchAll(/\$\[([^\]]+)\]/g)])
      .map(([, name]) => name),
  );
  const filtered = arrayFilters.map((filter) => {
    const names = new Set(Object.keys(filter).map((key) => key.split(".")[0]));
    const [name] = names;
    if (names.size != 1) refuse("An array filter is conditions on one name.");
    return name;
  });
  if (![...used, ...filtered].every((name) => /^[a-z][a-zA-Z0-9]*$/.test(name)))
    refuse(
      "A name for members of a list is letters and digits, lowercase first.",
    );
  if (
    new Set(filtered).size != filtered.length ||
    filtered.length != used.size ||
    !filtered.every((name) => used.has(name))
  )
    refuse("Each name in an update has one array filter, and each is used.");
};

// Every place a path names in the row: `$[]` is each member of a list and
// `$[name]` each member the array filter of that name picks.
const places = (doc, path, arrayFilters) => {
  const walk = (value, [segment, ...rest], prefix) => {
    if (segment === undefined) return [prefix.join(".")];
    const placeholder = /^\$\[(.*)\]$/.exec(segment);
    if (!placeholder)
      return walk(step(value, segment), rest, [...prefix, segment]);
    if (!Array.isArray(value))
      refuse("This update can't be applied.", { path });
    const name = placeholder[1];
    const filter = arrayFilters.find((filter) =>
      Object.keys(filter).some((key) => key.split(".")[0] == name),
    );
    return value.flatMap((member, i) =>
      !name || matches(filter, { [name]: member })
        ? walk(member, rest, [...prefix, String(i)])
        : [],
    );
  };
  return walk(doc, path.split("."), []);
};

// Whether a list is on the way to a path's end.
const inList = (doc, path) =>
  path
    .split(".")
    .slice(0, -1)
    .some((_, i, segments) =>
      Array.isArray(at(doc, segments.slice(0, i + 1).join("."))),
    );

// Applies the update to the row's document, in place: every path made a
// plain one, each place checked for what its operator needs, then all of
// it applied.
const change = (doc, modifier, arrayFilters = []) => {
  const plain = {};
  for (const [operator, fields] of Object.entries(modifier)) {
    plain[operator] = {};
    for (const [path, value] of Object.entries(fields)) {
      if (operator == "$rename") {
        // A field of an object, to another: MongoDB renames nothing inside
        // a list.
        if (
          `${path}.${value}`.includes("$[") ||
          inList(doc, path) ||
          inList(doc, value)
        )
          refuse("A rename is from one field to another, outside any list.", {
            path,
          });
        // Where it goes to must be able to hold what is there to move.
        if (at(doc, path) !== undefined) fits(doc, "$set", value);
      }
      for (const place of places(doc, path, arrayFilters)) {
        // One way to write a position: `01` would be a field of its own.
        if (
          place
            .split(".")
            .some(
              (segment, i, segments) =>
                /^0\d/.test(segment) &&
                Array.isArray(at(doc, segments.slice(0, i).join("."))),
            )
        )
          refuse("A position in a list is written without leading zeros.", {
            path,
          });
        fits(doc, operator, place);
        plain[operator][place] = value;
      }
    }
  }
  // Again, now each path is a place: two paths can name one member.
  apart(plain);
  apply(doc, plain, { now: deps.dateString() });
};

// Takes a mark for a (view_id, root_key) pair in one statement. Callers hold
// the advisory xact lock on `${store.table}:${id}` so concurrent mutations and
// removals of the same row serialize cleanly across all feeding roots.
export const taken = async ({ store, id, mark }) => {
  const { rows } = await deps.db.query({
    database: store.database,
    text: `INSERT INTO ${store.marks} AS kept (view_id, root_key, number, generation, updated_at)
      VALUES ($1, $2, $3, $4, NOW())
      ON CONFLICT (view_id, root_key) DO UPDATE
      SET number = EXCLUDED.number,
          generation = EXCLUDED.generation,
          updated_at = NOW()
      WHERE (kept.number, kept.generation) < (EXCLUDED.number, EXCLUDED.generation)
      RETURNING view_id`,
    values: [id, mark.key, mark.number, mark.generation],
  });
  return rows.length == 1;
};

// One row, named by its id, read and written under a lock on that id. A row
// lock cannot cover a row that is not there yet, and a snapshot taken before
// waiting for the lock would miss what its holder wrote, so the transaction
// reads what is committed at each statement.
class Noop extends Error {}

export default async ({
  store,
  query,
  data,
  arrayFilters,
  mark,
  timeoutMs,
}) => {
  const id = query["headers.id"];
  if (typeof id != "string" || !id.length)
    refuse("A write names the row by its id.");
  for (const key of Object.keys(data))
    if (key.startsWith("$") && !names.includes(key))
      refuse("This update operator isn't supported.", { operator: key });
  const { update, upsert } = deps.writePlan({ query, data });
  named(update, arrayFilters);
  const typed = await store.schema.castUpdate({
    query,
    update,
    upsert,
    arrayFilters,
  });
  supported(typed.update);
  apart(typed.update);

  try {
    return await deps.db.createTransaction({
      database: store.database,
      isolation: "READ COMMITTED",
      fn: async () => {
        const run = (text, values) =>
          deps.db.query({ database: store.database, text, values });
        if (timeoutMs > 0)
          await run(`SET LOCAL statement_timeout = ${Number(timeoutMs)}`);
        await run("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `${store.table}:${id}`,
        ]);
        // An older reading writes nothing, and is answered as a write whose
        // query no row met.
        if (!(await taken({ store, id, mark }))) return null;
        // By the query as the update cast it, and held: a removal does not
        // take the lock on the id, and waits for the row instead.
        const { where, values } = translate(store);
        const {
          rows: [row],
        } = await run(
          `SELECT doc FROM ${store.table} WHERE ${where(typed.filter, { typed: true })} FOR UPDATE`,
          values,
        );
        // No row meets the query: roll back mark if not upserting so retries can apply.
        if (!row && !upsert) throw new Noop();
        const doc = row ? row.doc : { headers: { id } };

        // Defaults are for a row being made, never for one already there.
        const { $setOnInsert: defaults, ...modifier } = typed.update;
        if (!row && defaults) modifier.$set = { ...defaults, ...modifier.$set };
        change(doc, positional(doc, modifier, typed.filter), typed.arrayFilters);

        const next = JSON.parse(JSON.stringify(doc, finite));
        if (next.headers?.id !== id) refuse("A write keeps the row's id.");
        const vectors = store.vectors || [];
        const writeParams = [id, JSON.stringify(next)];
        const vectorAssignments = vectors.map((v) => {
          const val = at(next, v.path);
          const encoded =
            Array.isArray(val) && val.length === v.dimensions
              ? `[${val.join(",")}]`
              : null;
          writeParams.push(encoded);
          return {
            column: v.column,
            expr: `$${writeParams.length}::${store.vectorSchema}.vector(${v.dimensions})`,
          };
        });
        const { rowCount } = await run(
          row
            ? `UPDATE ${store.table} SET ${[
                "doc = $2",
                ...vectorAssignments.map(
                  ({ column, expr }) => `${column} = ${expr}`,
                ),
              ].join(", ")} WHERE id = $1`
            : `INSERT INTO ${store.table} (${[
                "id",
                "doc",
                ...vectorAssignments.map(({ column }) => column),
              ].join(", ")}) VALUES (${[
                "$1",
                "$2",
                ...vectorAssignments.map(({ expr }) => expr),
              ].join(", ")})`,
          writeParams,
        );
        if (rowCount != 1)
          throw deps.internalServerError.message("The row was not written.", {
            info: { id },
          });
        return next;
      },
    });
  } catch (error) {
    if (error instanceof Noop) return null;
    throw error;
  }
};
