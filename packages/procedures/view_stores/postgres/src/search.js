import { createHash } from "node:crypto";

import deps from "../deps.js";

const refuse = (message, info) => {
  throw deps.badRequestError.message(message, { info });
};

// The language words are reduced to their stems in, as MongoDB's default.
const language = "'english'::regconfig";

// Text as an SQL literal. Only for what a view's own configuration names:
// an index is made of constants, and cannot take a parameter.
export const literal = (text) => `'${text.replaceAll("'", "''")}'`;

// Whether a path is one an index can be on: sound, with each part a name,
// and none a position in a list.
export const plain = (path) =>
  deps.sound(path) &&
  path.split(".").every((segment) => segment.length && !/^\d+$/.test(segment));

// The fields a view declares as text, from its indexes, as MongoDB index
// specifications: `[{ "body.name": "text" }, { weights: { "body.name": 2 } }]`.
// A field's text is every piece of text at its path, a list's members
// included.
export const declared = ({ indexes = [], strings }) => {
  const fields = new Map();
  for (const [keys, options = {}] of indexes) {
    const text = Object.keys(keys).filter((path) => keys[path] == "text");
    const { weights = {} } = options;
    // A weight is for a field this index makes text. One for any other
    // field is a mistake in its name.
    if (
      weights === null ||
      typeof weights != "object" ||
      Array.isArray(weights) ||
      Object.keys(weights).some((path) => !text.includes(path))
    )
      throw new TypeError("An index's weights are for its own text fields.");
    for (const path of text) {
      const segments = path.split(".");
      if (!plain(path))
        throw new TypeError(`A text index can't be on "${path}".`);
      const weight = weights[path] ?? 1;
      // MongoDB's own range.
      if (!Number.isInteger(weight) || weight < 1 || weight > 99999)
        throw new TypeError(
          `The weight of "${path}" is a whole number from 1 to 99,999.`,
        );
      // Each value at the path, and each member where one is a list.
      const values = `jsonb_path_query_array(doc, ${literal(
        `lax $${segments.map((segment) => `.${JSON.stringify(segment)}`).join("")}[*]`,
      )}::jsonpath)`;
      fields.set(path, {
        path,
        weight,
        // Words, reduced to their stems.
        vector: `jsonb_to_tsvector(${language}, ${values}, '["string"]')`,
        // The text as it is, and whether a part of a word in it is enough
        // to find the row. An id is matched whole.
        text: `${strings}(${values})`,
        partial: !path.endsWith(".id"),
      });
    }
  }
  const all = [...fields.values()];
  // One document of words, as MongoDB's text index is one for the row.
  const vector = all.map(({ vector }) => vector).join(" || ");
  return { fields: all, vector };
};

// A name for an index that changes when what it is on does.
export const named = (prefix, expression) =>
  `${prefix}_${createHash("sha256").update(expression).digest("hex").slice(0, 16)}`;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A search as MongoDB reads one: words, any of which may be found;
// "phrases in quotes", each of which must be; and -words that must not be.
const parse = (text) => {
  const parts = { terms: [], phrases: [], negated: [] };
  if (uuid.test(text)) return { ...parts, phrases: [text] };
  for (const [, minus, quoted, word] of text.matchAll(
    /(-?)(?:"([^"]*)"|(\S+))/g,
  )) {
    const found = quoted ?? word;
    if (!found.length) continue;
    if (minus) parts.negated.push({ text: found, quoted: quoted != null });
    else (quoted != null ? parts.phrases : parts.terms).push(found);
  }
  return parts;
};

export const vectorSearch = ({ store, vector, vectorField, parameter }) => {
  const vectors = store.vectors || [];
  if (!vectors.length || !store.vectorSchema)
    refuse("This view has no vector fields to search.");
  let chosen;
  if (vectorField) {
    const normalized = vectorField.startsWith("body.")
      ? vectorField
      : `body.${vectorField}`;
    chosen = vectors.find(
      (v) => v.path === normalized || v.field === vectorField,
    );
    if (!chosen)
      refuse("This view does not have that vector field.", {
        field: vectorField,
      });
  } else if (vectors.length == 1) {
    [chosen] = vectors;
  } else {
    refuse("Specify vectorField when a view declares multiple vector fields.");
  }
  if (vector.length !== chosen.dimensions)
    refuse(
      `Vector length ${vector.length} does not match field dimensions ${chosen.dimensions}.`,
      { field: chosen.field, expected: chosen.dimensions },
    );
  const param = `${parameter(`[${vector.join(",")}]`)}::${store.vectorSchema}.vector(${chosen.dimensions})`;
  return {
    column: chosen.column,
    distance: `${chosen.column} OPERATOR(${store.vectorSchema}.${chosen.operator}) ${param}`,
  };
};

// The condition a row meets to be found, and what it is ranked by.
export default ({ store, text, parameter }) => {
  const { fields, vector } = store.search;
  if (!fields.length) refuse("This view has no text to search.");
  const { terms, phrases, negated } = parse(text);
  const words = (found) => `plainto_tsquery(${language}, ${parameter(found)})`;
  const phrase = (found) =>
    `phraseto_tsquery(${language}, ${parameter(found)})`;
  // The text as it is, somewhere in the text of a field.
  const within = (found, only = () => true) => {
    const searched = fields.filter(only);
    // A parameter is made only where it is used: PostgreSQL has to be able
    // to tell the type of each one.
    if (!searched.length) return [];
    const like = parameter(`%${found.replace(/[\\%_]/g, "\\$&")}%`);
    return searched.map(({ text }) => `${text} ILIKE ${like}`);
  };
  const conditions = [`id = ${parameter(text)}`];
  if (terms.length || phrases.length)
    conditions.push(
      `(${[
        // By the row's words, which an index answers: every phrase where
        // there are phrases, or else any word.
        `(${vector}) @@ (${
          phrases.length
            ? phrases.map(phrase).join(" && ")
            : terms.map(words).join(" || ")
        })`,
        // A phrase is also there word for word: stems alone would let
        // "for running" be found in "runs".
        ...phrases.map((found) => `(${within(found).join(" OR ")})`),
        ...negated.map(({ text, quoted }) =>
          quoted
            ? `NOT (${within(text).join(" OR ")})`
            : `NOT ((${vector}) @@ ${words(text)})`,
        ),
      ].join(" AND ")})`,
    );
  // Part of a word, anywhere in a field's text. Not for an id.
  if (!uuid.test(text))
    conditions.push(...within(text, ({ partial }) => partial));
  return {
    match: `(${conditions.join(" OR ")})`,
    // The row with the id searched for, then by how well the words match.
    // Made when asked for: a count has no use for its parameters.
    rank: () => {
      const any = [...terms.map(words), ...phrases.map(phrase)];
      const ranked = any.length
        ? fields
            .map(
              ({ vector, weight }) =>
                `${parameter(weight)}::float8 * ts_rank(${vector}, ${any.join(" || ")})`,
            )
            .join(" + ")
        : "0::float8";
      return `(id = ${parameter(text)}) DESC, (${ranked}) DESC`;
    },
  };
};
