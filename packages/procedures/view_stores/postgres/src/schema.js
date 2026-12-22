import { createHash } from "node:crypto";
import deps from "../deps.js";

const VECTOR_METRICS = {
  cosine: { opClass: "vector_cosine_ops", operator: "<=>" },
  l2: { opClass: "vector_l2_ops", operator: "<->" },
  inner_product: { opClass: "vector_ip_ops", operator: "<#>" },
};

const MAX_VECTOR_DIMENSIONS = 2000;

const isVectorDescriptor = (value) =>
  value !== null &&
  typeof value == "object" &&
  !Array.isArray(value) &&
  value.type === "vector";

const extractVectors = (definition) => {
  const vectors = [];
  const walk = (node, prefix = "") => {
    if (!node || typeof node != "object" || Array.isArray(node)) return node;
    const copy = {};
    for (const [key, value] of Object.entries(node)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (isVectorDescriptor(value)) {
        const { dimensions, metric = "cosine" } = value;
        if (
          !Number.isInteger(dimensions) ||
          dimensions < 1 ||
          dimensions > MAX_VECTOR_DIMENSIONS
        )
          throw new TypeError(
            `Vector field "${path}" dimensions must be an integer between 1 and ${MAX_VECTOR_DIMENSIONS}.`,
          );
        if (!Object.hasOwn(VECTOR_METRICS, metric))
          throw new TypeError(
            `Vector field "${path}" metric must be one of: ${Object.keys(VECTOR_METRICS).join(", ")}.`,
          );
        const fullPath = `body.${path}`;
        const column = `vec_${createHash("sha256")
          .update(`${fullPath}:${dimensions}:${metric}`)
          .digest("hex")
          .slice(0, 16)}`;
        vectors.push({
          path: fullPath,
          field: path,
          column,
          dimensions,
          metric,
          ...VECTOR_METRICS[metric],
        });
        copy[key] = {
          type: [Number],
          default: undefined,
          validate: (v) =>
            v == null ||
            (Array.isArray(v) &&
              v.length === dimensions &&
              v.every((n) => typeof n == "number" && Number.isFinite(n))),
        };
      } else if (
        value &&
        typeof value == "object" &&
        !Array.isArray(value) &&
        !(typeof value.type == "string" || Array.isArray(value.type) || typeof value.type == "function")
      ) {
        copy[key] = walk(value, path);
      } else {
        copy[key] = value;
      }
    }
    return copy;
  };
  return { cleaned: walk(definition), vectors };
};

const typeKey = "$type";
const kinds = {
  String: "string",
  Number: "number",
  Boolean: "boolean",
  Date: "date",
};
// What a row keeps as JSON without losing what it is. A type that needs
// more than JSON (a big integer, bytes, an object id, a map) is refused when
// the store is made, not when a row first holds one.
const supported = [
  ...Object.keys(kinds),
  "Array",
  "DocumentArray",
  "Embedded",
  "Mixed",
];

const refuse = (message, info) => {
  throw deps.badRequestError.message(message, { info });
};

// The four-digit years `toISOString` writes plainly. Within them a date's
// text sorts as the date does.
const plainYears = (date) =>
  date.getUTCFullYear() >= 0 && date.getUTCFullYear() <= 9999;

// What casting made, checked as it is written as JSON: JSON would silently
// write a number that isn't finite as null, PostgreSQL cannot hold some
// text, and a date outside the plain years would sort out of order.
function kept(key, value) {
  if (typeof value == "number" && !Number.isFinite(value))
    refuse("This number isn't valid.");
  // JSON would drop it, and a condition with it: a query for nothing in
  // particular finds every row.
  if (!["string", "number", "boolean", "object"].includes(typeof value))
    refuse("This value can't be kept or queried for.");
  if (!deps.sound(key) || (typeof value == "string" && !deps.sound(value)))
    refuse("This text can't be kept or queried for.");
  // `value` is already text; what it was is still on its holder.
  const original = this[key];
  if (
    original instanceof Date &&
    (Number.isNaN(original.getTime()) || !plainYears(original))
  )
    refuse("A date is between the years 0000 and 9999.");
  return value;
}
// Only what Mongoose says is a value that does not fit, an operator the
// field's type does not take (which it words this way for every type), or
// a path the schema does not have.
// Anything else a schema's own code throws is not the asker's mistake.
const askers = (cause) =>
  ["CastError", "ValidationError", "StrictModeError"].includes(cause.name) ||
  /^(Can't use \$|Could not find path )/.test(`${cause.message}`);

const asJson = (value) => JSON.parse(JSON.stringify(value, kept));

// A view row as a disconnected Mongoose model, so a query is cast exactly as
// the MongoDB view store casts it, by the same library, with no MongoDB.
export default (definition = {}) => {
  const { cleaned, vectors } = extractVectors(definition);
  // A private instance keeps the model out of the global Mongoose registry.
  const mongoose = new deps.Mongoose();
  const schema = new mongoose.Schema(
    deps.viewRow({
      body: deps.formatSchema(cleaned, typeKey),
      typeKey,
      uuid: deps.uuid,
      dateString: deps.dateString,
    }),
    {
      // Same schema options as the MongoDB store (@blossm/mongodb-database).
      strict: true,
      typePojoToMixed: false,
      versionKey: false,
      minimize: false,
      typeKey,
      autoIndex: false,
      autoCreate: false,
    },
  );
  const unsupported = [];
  const check = (of, prefix = "") =>
    of.eachPath((path, type) => {
      // The id Mongoose gives every model. A row has `headers.id` instead.
      if (of == schema && path == "_id") return;
      if (!supported.includes(type.instance))
        unsupported.push(`${prefix}${path} (${type.instance})`);
      // A list's members, where they are not documents of their own.
      const member = type.embeddedSchemaType;
      if (member && !member.schema && !supported.includes(member.instance))
        unsupported.push(`${prefix}${path} (${member.instance})`);
      if (type.schema) check(type.schema, `${prefix}${path}.`);
    });
  check(schema);
  if (unsupported.length)
    throw new TypeError(
      `A PostgreSQL view store keeps text, numbers, booleans, dates, objects and lists. Not: ${unsupported.join(", ")}.`,
    );
  const model = mongoose.model("views", schema);

  // The query with every value as the field's type, and as JSON has it: a
  // date becomes its ISO text, which is how a row keeps one.
  const cast = (query) => {
    let typed;
    try {
      // Bound to the model, as the MongoDB view store's query is, so a
      // schema's setters see what they see there. Nothing is sent.
      typed = model.find(structuredClone(query)).cast();
    } catch (cause) {
      if (!askers(cause)) throw cause;
      throw deps.badRequestError.message(
        "This query doesn't fit the field's type.",
        { cause, info: { field: cause.path } },
      );
    }
    return asJson(typed);
  };

  // An update as the MongoDB view store would send it: Mongoose casts the
  // filter, the update and the array filters, drops what the schema does not
  // declare, validates what is set, and adds the defaults a new row takes.
  // The model's one call to a database is replaced by a function that hands
  // back what it was about to send.
  model.collection.findOneAndUpdate = async (filter, update, options) => ({
    filter,
    update,
    ...(options.arrayFilters && { arrayFilters: options.arrayFilters }),
  });
  // With nothing left to set, once what the schema does not declare is
  // dropped, Mongoose only looks the row up. That is an update of nothing.
  model.collection.findOne = async (filter) => ({ filter, update: {} });
  const castUpdate = async ({ query, update, upsert, arrayFilters }) => {
    let typed;
    try {
      typed = await model.findOneAndUpdate(
        structuredClone(query),
        structuredClone(update),
        {
          // Same options as the MongoDB view store's write.
          lean: true,
          omitUndefined: true,
          upsert,
          returnDocument: "after",
          runValidators: true,
          setDefaultsOnInsert: true,
          ...(arrayFilters && { arrayFilters: structuredClone(arrayFilters) }),
        },
      );
    } catch (cause) {
      if (!askers(cause)) throw cause;
      throw deps.badRequestError.message(
        "This update doesn't fit the view's schema.",
        { cause, info: { reason: cause.message } },
      );
    }
    return asJson(typed);
  };

  // For sorting: the type of a field's values where exactly one value can
  // be there, and whether a list is on the way to it or is it.
  const field = (path) => {
    const segments = path.split(".");
    const type = schema.path(path);
    const list =
      segments.some((_, i) =>
        ["Array", "DocumentArray"].includes(
          schema.path(segments.slice(0, i + 1).join("."))?.instance,
        ),
      ) || Boolean(type?.$isUnderneathDocArray);
    return { kind: list ? undefined : kinds[type?.instance], list };
  };

  return { cast, castUpdate, field, vectors };
};
