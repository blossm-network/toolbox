import deps from "../deps.js";
import { literal } from "./search.js";

const refuse = (message, info) => {
  throw deps.badRequestError.message(message, { info });
};

// A field path as a JSONPath from a document. Lax mode steps through a list
// on the way to a field, as a MongoDB path does. A segment made of digits is
// a position in the list the field before it holds. Lax mode would take a
// position in anything, treating one value as a list of one, so the field
// is first required to be a list, in a holder that is an object: the test
// itself steps into a list of lists one level further than a path does.
const jsonPath = (path) => {
  const position = (segment) => /^\d+$/.test(segment);
  return `lax $${path
    .split(".")
    .map((segment, i, segments) => {
      const key = JSON.stringify(segment);
      if (!position(segment))
        return position(segments[i + 1] ?? "")
          ? ` ? (@.type() == "object" && @.${key}.type() == "array").${key}`
          : `.${key}`;
      if (i == 0 || position(segments[i - 1]))
        refuse("A position in a list follows the name of the field.", {
          field: path,
        });
      return `[${segment}]`;
    })
    .join("")}`;
};

// A path a view declares, as constants: an index is made of them, and a
// read is answered from one only where it is written the same way.
const segments = (path) => `ARRAY[${path.split(".").map(literal).join(", ")}]`;

// Every value at a path and, where one is a list, each of its members too,
// as one list: all a row can be equal to there.
export const held = (path) => {
  const found = (suffix = "") =>
    `jsonb_path_query_array(doc, ${literal(
      jsonPath(path) + suffix,
    )}::jsonpath, '{}', true)`;
  return `(${found()} || ${found("[*]")})`;
};

// What rows are ordered by at a path: by the field's type where the schema
// says one value is there, otherwise as PostgreSQL orders JSON. `parts`
// gives the path's parts each time they are written.
const ordering = ({ kind, parts }) => {
  const at = () => `doc #> ${parts()}`;
  const text = () => `doc #>> ${parts()}`;
  return kind == "number"
    ? `CASE WHEN jsonb_typeof(${at()}) = 'number' THEN (${text()})::numeric END`
    : kind == "boolean"
      ? `CASE WHEN jsonb_typeof(${at()}) = 'boolean' THEN (${text()})::boolean END`
      : kind
        ? `${text()} COLLATE "C"`
        : at();
};
// Absent sorts first ascending.
const placed = (direction) =>
  direction == 1 ? "ASC NULLS FIRST" : "DESC NULLS LAST";

// One key of a declared sort, as its index has it.
export const sorted = ({ schema, path, direction }) =>
  `(${ordering({
    kind: schema.field(path).kind,
    parts: () => segments(path),
  })}) ${placed(direction)}`;

const ranges = { $gt: ">", $gte: ">=", $lt: "<", $lte: "<=" };
// MongoDB's regular expression options as PostgreSQL's: whether a dot
// matches a line end (s) and whether ^ and $ match at each line (m).
const lineModes = { "": "p", m: "n", s: "s", ms: "w" };
const typeNames = {
  string: "string",
  number: "number",
  bool: "boolean",
  object: "object",
  array: "array",
  null: "null",
};
// A date is kept as text, in the form `Date.prototype.toISOString` gives
// for the years 0000 to 9999, the only dates a row is given.
const isoDate =
  "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d\\.\\d{3}Z$";

const isOperators = (value) =>
  value !== null &&
  typeof value == "object" &&
  !Array.isArray(value) &&
  Object.keys(value).some((key) => key.startsWith("$"));

// Translates a query the shared grammar accepted (@blossm/view-query) into
// one SQL condition on a row. `schema` casts it to the fields' types first.
// `filters` and `sorts` are the paths the store keeps an index for.
export default ({ schema, filters = new Set(), sorts = new Set() }) => {
  const values = [];
  const parameter = (value) => {
    values.push(value);
    return `$${values.length}`;
  };
  let aliases = 0;
  const json = (list) =>
    `${parameter(list.map((value) => JSON.stringify(value)))}::jsonb[]`;
  const members = (value) =>
    `jsonb_array_elements(CASE WHEN jsonb_typeof(${value}) = 'array' THEN ${value} END)`;

  // Where a condition looks. A test is SQL over one value, and may be null
  // for a value it does not apply to.

  // At a field: `whole` is what is at the path, and `any` is that and,
  // where it is a list, each of its members.
  const field = (doc, path) => {
    const found = (alias) =>
      `jsonb_path_query(${doc}, ${parameter(
        jsonPath(path),
      )}::jsonpath, '{}', true) AS ${alias}(value)`;
    return {
      present: () =>
        `jsonb_path_exists(${doc}, ${parameter(
          jsonPath(path),
        )}::jsonpath, '{}', true)`,
      whole: (test) => {
        const at = `w${++aliases}`;
        return `EXISTS (SELECT 1 FROM ${found(at)} WHERE ${test(`${at}.value`)})`;
      },
      any: (test) => {
        const at = `m${++aliases}`;
        const each = `c${aliases}`;
        return `EXISTS (SELECT 1 FROM ${found(at)}
          CROSS JOIN LATERAL (
            SELECT ${at}.value
            UNION ALL
            SELECT e.value FROM ${members(`${at}.value`)} AS e(value)
          ) AS ${each} WHERE ${test(`${each}.value`)})`;
      },
    };
  };
  // At one member of a list, itself: it is there, and nothing inside it is
  // looked through.
  const member = (element) => {
    const test = (of) => `COALESCE(${of(element)}, FALSE)`;
    return { present: () => "TRUE", whole: test, any: test };
  };

  // Equal to any of `list`. A field that is absent equals null.
  const among = (target, list) => {
    const given = list.filter((value) => value !== null);
    const tests = [
      ...(given.length
        ? [target.any((each) => `${each} = ANY(${json(given)})`)]
        : []),
      ...(given.length < list.length
        ? [
            `NOT ${target.present()}`,
            target.any((each) => `${each} = 'null'::jsonb`),
          ]
        : []),
    ];
    return tests.length ? `(${tests.join(" OR ")})` : "FALSE";
  };

  // Ordered against a value of the same type only, as MongoDB brackets types.
  const range = (target, operator, bound) => {
    const [type, left, right] =
      typeof bound == "string"
        ? ["string", (each) => `(${each} #>> '{}') COLLATE "C"`, "text"]
        : typeof bound == "number"
          ? ["number", (each) => `(${each} #>> '{}')::numeric`, "numeric"]
          : typeof bound == "boolean"
            ? ["boolean", (each) => `(${each} #>> '{}')::boolean`, "boolean"]
            : refuse(`${operator} compares text, numbers, dates and booleans.`);
    return target.any(
      (each) =>
        `CASE WHEN jsonb_typeof(${each}) = '${type}' THEN ${left(each)} ${
          ranges[operator]
        } ${parameter(String(bound))}::${right} END`,
    );
  };

  const operators = (target, condition) =>
    Object.entries(condition)
      .filter(([operator]) => operator != "$options")
      .map(([operator, value]) => {
        if (operator == "$eq") return among(target, [value]);
        if (operator == "$ne") return `NOT ${among(target, [value])}`;
        if (operator == "$in") return among(target, value);
        if (operator == "$nin") return `NOT ${among(target, value)}`;
        if (operator == "$all")
          return value.length
            ? value.map((each) => among(target, [each])).join(" AND ")
            : "FALSE";
        if (operator in ranges) return range(target, operator, value);
        if (operator == "$exists")
          return `${value ? "" : "NOT "}${target.present()}`;
        if (operator == "$type") {
          const names = [].concat(value);
          const plain = names
            .filter((name) => name != "date")
            .map((name) => typeNames[name]);
          return target.any((each) =>
            [
              ...(plain.length
                ? [`jsonb_typeof(${each}) = ANY(${parameter(plain)}::text[])`]
                : []),
              ...(names.includes("date")
                ? [
                    `COALESCE(CASE WHEN jsonb_typeof(${each}) = 'string' THEN (${each} #>> '{}') ~ '${isoDate}' END, FALSE)`,
                  ]
                : []),
            ].join(" OR "),
          );
        }
        if (operator == "$size")
          return target.whole(
            (at) =>
              `CASE WHEN jsonb_typeof(${at}) = 'array' THEN jsonb_array_length(${at})::bigint = ${parameter(
                String(value),
              )}::bigint END`,
          );
        if (operator == "$mod")
          return target.any(
            (each) =>
              `CASE WHEN jsonb_typeof(${each}) = 'number' THEN mod(trunc((${each} #>> '{}')::numeric), ${parameter(
                String(value[0]),
              )}::numeric) = ${parameter(String(value[1]))}::numeric END`,
          );
        if (operator == "$regex") {
          const options = condition.$options ?? "";
          const flags =
            lineModes[
              [...options]
                .filter((option) => option != "i")
                .sort()
                .join("")
            ] + (options.includes("i") ? "i" : "");
          return target.any(
            (each) =>
              `CASE WHEN jsonb_typeof(${each}) = 'string' THEN regexp_like(${each} #>> '{}', ${parameter(
                value,
              )}, ${parameter(flags)}) END`,
          );
        }
        if (operator == "$not") return `NOT (${operators(target, value)})`;
        if (operator == "$elemMatch") {
          const element = `e${++aliases}`;
          // Operators test the member itself. Fields are looked up in a
          // member that is an object.
          const test = isOperators(value)
            ? operators(member(`${element}.value`), value)
            : `jsonb_typeof(${element}.value) = 'object' AND ${fields(
                `${element}.value`,
                value,
              )}`;
          return target.whole(
            (at) =>
              `EXISTS (SELECT 1 FROM ${members(at)} AS ${element}(value) WHERE ${test})`,
          );
        }
        // The shared grammar refuses the rest before this is reached.
        return refuse("This query operator isn't supported.", { operator });
      })
      // Conditions on one field hold together: (a) AND (b).
      .map((test) => `(${test})`)
      .join(" AND ");

  // What an index can answer of a condition on a declared field: that the
  // row holds the value, which every row the condition finds does. It
  // chooses the rows to look at, and the condition itself still decides.
  // None for null, which a row without the field equals too.
  const holding = (path, condition) => {
    const one = (value) =>
      `${held(path)} @> ${parameter(JSON.stringify([value]))}::jsonb`;
    const among = (list) =>
      list.length && list.every((value) => value != null)
        ? [`(${list.map(one).join(" OR ")})`]
        : [];
    return Object.entries(condition).flatMap(([operator, value]) =>
      operator == "$eq"
        ? among([value])
        : operator == "$in"
          ? among(value)
          : operator == "$all"
            ? value.filter((each) => each != null).map(one)
            : // A member that is equal to a value.
              operator == "$elemMatch" && isOperators(value)
              ? holding(path, {
                  ...("$eq" in value && { $eq: value.$eq }),
                  ...("$in" in value && { $in: value.$in }),
                })
              : [],
    );
  };

  // `indexed` is whether the conditions are on the row and must all hold
  // for it to be found: under a negation, a row the index leaves out may
  // be one the query finds.
  const fields = (doc, query, indexed = false) => {
    const conditions = Object.entries(query).map(([key, value]) => {
      if (key == "$and" || key == "$or")
        return `(${value
          .map((each) => fields(doc, each, indexed))
          .join(key == "$and" ? " AND " : " OR ")})`;
      if (key == "$nor")
        return `NOT (${value.map((each) => fields(doc, each)).join(" OR ")})`;
      // The row's own column and index, for what every read is scoped by.
      if (doc == "doc" && key == "headers.id" && typeof value == "string")
        return `id = ${parameter(value)}`;
      if (
        doc == "doc" &&
        key == "headers.context" &&
        value !== null &&
        typeof value == "object" &&
        !Array.isArray(value) &&
        !isOperators(value)
      )
        return `doc #> '{headers,context}' = ${parameter(
          JSON.stringify(value),
        )}::jsonb`;
      const condition = isOperators(value) ? value : { $eq: value };
      const exact = operators(field(doc, key), condition);
      const quick = indexed && filters.has(key) ? holding(key, condition) : [];
      return quick.length ? `(${[...quick, exact].join(" AND ")})` : exact;
    });
    return conditions.length ? `(${conditions.join(" AND ")})` : "TRUE";
  };

  // By the field's type where the schema says one value is there; otherwise
  // as PostgreSQL orders JSON. Absent sorts first ascending, and the id
  // settles every tie. A sort has one value a row: a path through a list
  // has many, and is refused, not quietly ignored.
  const order = (sort = {}) =>
    [
      ...Object.entries(sort).map(([path, direction]) => {
        const { kind, list } = schema.field(path);
        if (list || path.split(".").some((segment) => /^\d+$/.test(segment)))
          refuse("A sort can't go by a list, or by a position in one.", {
            field: path,
          });
        // As its index has it where the view declares the sort. Any other
        // path is the asker's, and stays a parameter.
        if (sorts.has(path)) return sorted({ schema, path, direction });
        return `${ordering({
          kind,
          parts: () => `${parameter(path.split("."))}::text[]`,
        })} ${placed(direction)}`;
      }),
      "id ASC",
    ].join(", ");

  // Keyset pagination predicate strictly after `cursor` under `sort` + `id ASC`,
  // handling mixed ASC/DESC directions and NULLs (ASC NULLS FIRST, DESC NULLS LAST).
  const afterCursor = ({ sort = {}, cursor }) => {
    const entries = Object.entries(sort);
    if (cursor.k.length !== entries.length)
      refuse("This cursor doesn't match the current sort.");
    const terms = entries.map(([path, direction], index) => {
      const { kind, list } = schema.field(path);
      if (list || path.split(".").some((segment) => /^\d+$/.test(segment)))
        refuse("A sort can't go by a list, or by a position in one.", {
          field: path,
        });
      const expr = sorts.has(path)
        ? `(${ordering({ kind, parts: () => segments(path) })})`
        : `(${ordering({ kind, parts: () => `${parameter(path.split("."))}::text[]` })})`;
      const value = cursor.k[index];
      const typedParam = (val) =>
        kind == "number"
          ? `${parameter(String(val))}::numeric`
          : kind == "boolean"
            ? `${parameter(String(val))}::boolean`
            : kind
              ? `${parameter(String(val))}::text COLLATE "C"`
              : `${parameter(JSON.stringify(val))}::jsonb`;
      const eq =
        value === null || value === undefined
          ? `${expr} IS NULL`
          : `${expr} = ${typedParam(value)}`;
      const after =
        direction == 1
          ? value === null || value === undefined
            ? `${expr} IS NOT NULL`
            : `${expr} > ${typedParam(value)}`
          : value === null || value === undefined
            ? "FALSE"
            : `(${expr} < ${typedParam(value)} OR ${expr} IS NULL)`;
      return { eq, after };
    });

    const branches = [];
    for (let i = 0; i < terms.length; i++) {
      if (terms[i].after === "FALSE") continue;
      const prefix = terms.slice(0, i).map((t) => t.eq);
      branches.push(`(${[...prefix, terms[i].after].join(" AND ")})`);
    }
    const idTie = [
      ...terms.map((t) => t.eq),
      `id > ${parameter(cursor.id)}`,
    ].join(" AND ");
    branches.push(`(${idTie})`);
    return `(${branches.join(" OR ")})`;
  };

  return {
    // `typed` is a query already cast, which is not cast again: a schema's
    // setters run once.
    where: (query = {}, { typed = false } = {}) =>
      fields("doc", typed ? query : schema.cast(query), true),
    order,
    afterCursor,
    parameter,
    values,
  };
};
