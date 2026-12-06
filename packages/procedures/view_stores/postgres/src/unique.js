import deps from "../deps.js";
import translate from "./query.js";
import { literal, named } from "./search.js";

// What a statement would take as a parameter, written into it: an index and
// a function are made of constants.
const inline = (value) =>
  Array.isArray(value)
    ? `ARRAY[${value.map(inline).join(", ")}]::text[]`
    : literal(String(value));

// Whether a query has a condition on the row's id, at any depth.
const onId = (query) =>
  query !== null &&
  typeof query == "object" &&
  (Array.isArray(query)
    ? query.some(onId)
    : Object.entries(query).some(
        ([key, value]) => key == "headers.id" || onId(value),
      ));

// The unique indexes a view declares, as MongoDB index specifications:
// `[{ "body.email": 1 }, { unique: true }]`. `functions` are the conditions
// of the ones that hold for only some rows, by name.
export default ({ indexes = [], schema, within }) => {
  const made = new Map();
  const functions = new Map();
  for (const [keys, given = {}] of indexes) {
    if (!given.unique) continue;
    const paths = Object.keys(keys);
    const bad = paths.find(
      (path) =>
        ![1, -1].includes(keys[path]) ||
        !deps.sound(path) ||
        path
          .split(".")
          .some((segment) => !segment.length || /^\d+$/.test(segment)) ||
        // One value a row, which a list is not.
        schema.field(path).list,
    );
    if (bad != null || !paths.length)
      throw new TypeError(`A unique index can't be on "${bad ?? ""}".`);
    if (given.sparse && given.partialFilterExpression)
      throw new TypeError(
        "A unique index is sparse or has a partialFilterExpression, not both.",
      );
    const at = (path) =>
      `doc #> ARRAY[${path.split(".").map(literal).join(", ")}]`;
    // Nothing at a path is a null there, as MongoDB has it.
    const on = paths
      .map((path) => `(coalesce(${at(path)}, 'null'::jsonb))`)
      .join(", ");
    let where = "";
    // Sparse: only rows with something at one of the paths.
    if (given.sparse)
      where = ` WHERE ${paths.map((path) => `${at(path)} IS NOT NULL`).join(" OR ")}`;
    if (given.partialFilterExpression) {
      let body;
      try {
        // A row's id is its own column, which a function of the document
        // does not see.
        if (onId(given.partialFilterExpression))
          throw new TypeError("A partialFilterExpression can't be on the id.");
        const { where: condition, values } = translate({ schema });
        body = condition(given.partialFilterExpression).replace(
          /\$(\d+)/g,
          (_, n) => inline(values[n - 1]),
        );
      } catch (cause) {
        throw new TypeError("This partialFilterExpression can't be made.", {
          cause,
        });
      }
      // The condition reads the document with subqueries, which an index
      // takes only inside a function.
      // Quoted by a mark the condition does not hold.
      let quote = "$body$";
      while (body.includes(quote)) quote = `$b${quote.slice(1)}`;
      const name = named("views_partial", body);
      functions.set(
        name,
        `(doc jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS ${quote} SELECT coalesce(${body}, FALSE) ${quote}`,
      );
      where = ` WHERE ${within}.${name}(doc)`;
    }
    const definition = `(${on})${where}`;
    made.set(named("views_unique", definition), definition);
  }
  return { indexes: made, functions };
};
