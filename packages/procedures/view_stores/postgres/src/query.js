import deps from "../deps.js";

const refuse = (message, info) => {
  throw deps.badRequestError.message(message, { info });
};

// A field path as a JSONPath from the row's document. Lax mode steps through
// a list on the way to a field, as a MongoDB path does. A segment made of
// digits is a position in a list.
const jsonPath = (path) =>
  `lax $${path
    .split(".")
    .filter((segment) => segment.length)
    .map((segment) =>
      /^\d+$/.test(segment) ? `[${segment}]` : `.${JSON.stringify(segment)}`,
    )
    .join("")}`;
const pathArray = (path) => `{${path.split(".").map(quoted).join(",")}}`;
const quoted = (segment) => `"${segment.replace(/(["\\])/g, "\\$1")}"`;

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
// A date is kept as text, in the one form `Date.prototype.toISOString` gives.
const isoDate = "^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z$";

// Translates a query the shared grammar accepted (@blossm/view-query) into
// one SQL condition on a row. `schema` types the body's fields.
export default ({ schema }) => {
  const values = [];
  const parameter = (value) => {
    values.push(value);
    return `$${values.length}`;
  };
  let aliases = 0;

  // A field of the body is typed by the schema, wherever the query names it.
  const caster = (path) => {
    if (path != "body" && !path.startsWith("body.")) return (value) => value;
    const field = schema.field(path.slice("body.".length));
    const cast = (value) =>
      Array.isArray(value)
        ? value.map(cast)
        : value !== null && typeof value == "object" && !(value instanceof Date)
          ? value
          : field.cast(value);
    return cast;
  };

  // Every value a condition on `path` is tested against: what is at the
  // path and, where that is a list, each of its members.
  const candidates = (doc, path) => {
    const at = `m${++aliases}`;
    const each = `c${aliases}`;
    return {
      each: `${each}.value`,
      from: `jsonb_path_query(${doc}, ${parameter(
        jsonPath(path),
      )}::jsonpath, '{}', true) AS ${at}(value)
        CROSS JOIN LATERAL (
          SELECT ${at}.value
          UNION ALL
          SELECT e.value FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(${at}.value) = 'array' THEN ${at}.value END
          ) AS e(value)
        ) AS ${each}`,
    };
  };
  const any = (doc, path, test) => {
    const { each, from } = candidates(doc, path);
    return `EXISTS (SELECT 1 FROM ${from} WHERE ${test(each)})`;
  };
  const present = (doc, path) =>
    `jsonb_path_exists(${doc}, ${parameter(jsonPath(path))}::jsonpath, '{}', true)`;
  const json = (value) => `${parameter(JSON.stringify(value))}::jsonb`;

  // Equal to any of `list`. A field that is absent equals null.
  const among = (doc, path, list) => {
    const given = list.filter((value) => value !== null);
    const tests = [
      ...(given.length
        ? [
            any(
              doc,
              path,
              (each) =>
                `${each} = ANY(${parameter(
                  given.map((value) => JSON.stringify(value)),
                )}::jsonb[])`,
            ),
          ]
        : []),
      ...(given.length < list.length
        ? [
            `NOT ${present(doc, path)}`,
            any(doc, path, (each) => `${each} = 'null'::jsonb`),
          ]
        : []),
    ];
    return tests.length ? `(${tests.join(" OR ")})` : "FALSE";
  };

  // Ordered against a value of the same type only, as MongoDB brackets types.
  const range = (doc, path, operator, bound) => {
    const [type, left, right] =
      typeof bound == "string"
        ? ["string", (each) => `(${each} #>> '{}') COLLATE "C"`, "text"]
        : typeof bound == "number"
          ? ["number", (each) => `(${each} #>> '{}')::numeric`, "numeric"]
          : typeof bound == "boolean"
            ? ["boolean", (each) => `(${each} #>> '{}')::boolean`, "boolean"]
            : refuse(`${operator} compares text, numbers, dates and booleans.`);
    return any(
      doc,
      path,
      (each) =>
        `CASE WHEN jsonb_typeof(${each}) = '${type}' THEN ${left(each)} ${
          ranges[operator]
        } ${parameter(String(bound))}::${right} END`,
    );
  };

  // `typed` is the field's place in the row, which types what it is
  // compared with; `path` is where it is from `doc`.
  const operators = (doc, path, condition, typed = path) => {
    const cast = caster(typed);
    // JSON has no date: one compares as its text.
    const plain = (value) => JSON.parse(JSON.stringify(cast(value)));
    return Object.entries(condition)
      .filter(([operator]) => operator != "$options")
      .map(([operator, value]) => {
        if (operator == "$eq") return among(doc, path, [plain(value)]);
        if (operator == "$ne") return `NOT ${among(doc, path, [plain(value)])}`;
        if (operator == "$in") return among(doc, path, plain(value));
        if (operator == "$nin") return `NOT ${among(doc, path, plain(value))}`;
        if (operator == "$all")
          return value.length
            ? `(${plain(value)
                .map((each) => among(doc, path, [each]))
                .join(" AND ")})`
            : "FALSE";
        if (operator in ranges) return range(doc, path, operator, plain(value));
        if (operator == "$exists")
          return `${value ? "" : "NOT "}${present(doc, path)}`;
        if (operator == "$type") {
          const names = [].concat(value);
          const tests = (each) => [
            ...(names.some((name) => name != "date")
              ? [
                  `jsonb_typeof(${each}) = ANY(${parameter(
                    names
                      .filter((name) => name != "date")
                      .map((name) => typeNames[name]),
                  )}::text[])`,
                ]
              : []),
            ...(names.includes("date")
              ? [
                  `CASE WHEN jsonb_typeof(${each}) = 'string' THEN (${each} #>> '{}') ~ '${isoDate}' END`,
                ]
              : []),
          ];
          return any(doc, path, (each) => `(${tests(each).join(" OR ")})`);
        }
        if (operator == "$size") {
          const at = `s${++aliases}`;
          return `EXISTS (SELECT 1 FROM jsonb_path_query(${doc}, ${parameter(
            jsonPath(path),
          )}::jsonpath, '{}', true) AS ${at}(value)
            WHERE CASE WHEN jsonb_typeof(${at}.value) = 'array' THEN jsonb_array_length(${at}.value) = ${parameter(
              value,
            )}::int END)`;
        }
        if (operator == "$mod")
          return any(
            doc,
            path,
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
                .filter((o) => o != "i")
                .sort()
                .join("")
            ] + (options.includes("i") ? "i" : "");
          return any(
            doc,
            path,
            (each) =>
              `CASE WHEN jsonb_typeof(${each}) = 'string' THEN regexp_like(${each} #>> '{}', ${parameter(
                value,
              )}, ${parameter(flags)}) END`,
          );
        }
        if (operator == "$not")
          return `NOT (${operators(doc, path, value, typed)})`;
        if (operator == "$elemMatch") {
          const at = `l${++aliases}`;
          const element = `e${aliases}`;
          const ofOperators = Object.keys(value).some((key) =>
            key.startsWith("$"),
          );
          return `EXISTS (SELECT 1 FROM jsonb_path_query(${doc}, ${parameter(
            jsonPath(path),
          )}::jsonpath, '{}', true) AS ${at}(value)
            CROSS JOIN LATERAL jsonb_array_elements(
              CASE WHEN jsonb_typeof(${at}.value) = 'array' THEN ${at}.value END
            ) AS ${element}(value)
            WHERE ${
              ofOperators
                ? own(`${element}.value`, typed, value)
                : fields(`${element}.value`, value, `${typed}.`)
            })`;
        }
        // The shared grammar refuses the rest before this is reached.
        return refuse("This query operator isn't supported.", { operator });
      })
      .map((test) => `(${test})`)
      .join(" AND ");
  };

  // Operators on an element itself, not on a field of it. A list is not
  // stepped into a second time: the element is the candidate.
  const own = (element, typed, condition) => {
    const cast = caster(typed);
    const plain = (value) => JSON.parse(JSON.stringify(cast(value)));
    const direct = Object.fromEntries(
      Object.entries(condition).filter(([operator]) =>
        ["$eq", "$ne", "$in", "$nin"].includes(operator),
      ),
    );
    const rest = Object.fromEntries(
      Object.entries(condition).filter(([operator]) => !(operator in direct)),
    );
    const list = (value) =>
      `${element} = ANY(${parameter(
        value.map((each) => JSON.stringify(each)),
      )}::jsonb[])`;
    return [
      ...Object.entries(direct).map(([operator, value]) =>
        operator == "$eq"
          ? `${element} = ${json(plain(value))}`
          : operator == "$ne"
            ? `${element} <> ${json(plain(value))}`
            : operator == "$in"
              ? list(plain(value))
              : `NOT ${list(plain(value))}`,
      ),
      ...(Object.keys(rest).length
        ? [operators(element, "", rest, typed)]
        : []),
    ].join(" AND ");
  };

  // `prefix` is where `doc` sits in the row, for typing the fields under it.
  // Conditions on one field hold together: (a AND b).
  const fields = (doc, query, prefix = "") => {
    const conditions = Object.entries(query).map(([key, value]) => {
      if (key == "$and" || key == "$or")
        return `(${value
          .map((each) => fields(doc, each, prefix))
          .join(key == "$and" ? " AND " : " OR ")})`;
      if (key == "$nor")
        return `NOT (${value
          .map((each) => fields(doc, each, prefix))
          .join(" OR ")})`;
      // The row's own column and index, for what every read is scoped by.
      if (doc == "doc" && key == "headers.id" && typeof value == "string")
        return `id = ${parameter(value)}`;
      if (
        doc == "doc" &&
        key == "headers.context" &&
        value !== null &&
        typeof value == "object" &&
        !Object.keys(value).some((key) => key.startsWith("$"))
      )
        return `doc #> '{headers,context}' = ${json(value)}`;
      const isOperators =
        value !== null &&
        typeof value == "object" &&
        !Array.isArray(value) &&
        !(value instanceof Date) &&
        Object.keys(value).some((key) => key.startsWith("$"));
      return operators(
        doc,
        key,
        isOperators ? value : { $eq: value },
        `${prefix}${key}`,
      );
    });
    return conditions.length ? `(${conditions.join(" AND ")})` : "TRUE";
  };

  // Typed by the schema where one value can be there; otherwise by JSON's
  // own order. Absent sorts first ascending, and the id settles every tie.
  const order = (sort = {}) =>
    [
      ...Object.entries(sort).map(([path, direction]) => {
        const at = `doc #> '${pathArray(path).replace(/'/g, "''")}'`;
        const text = `doc #>> '${pathArray(path).replace(/'/g, "''")}'`;
        const { kind, single } = path.startsWith("body.")
          ? schema.field(path.slice("body.".length))
          : {};
        const expression = !single
          ? at
          : kind == "number"
            ? `CASE WHEN jsonb_typeof(${at}) = 'number' THEN (${text})::numeric END`
            : kind == "boolean"
              ? `CASE WHEN jsonb_typeof(${at}) = 'boolean' THEN (${text})::boolean END`
              : `${text} COLLATE "C"`;
        return `${expression} ${
          direction == 1 ? "ASC NULLS FIRST" : "DESC NULLS LAST"
        }`;
      }),
      "id ASC",
    ].join(", ");

  return {
    where: (query = {}) => fields("doc", query),
    order,
    parameter,
    values,
  };
};
