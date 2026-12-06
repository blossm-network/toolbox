import deps from "../deps.js";

const typeKey = "$type";
const kinds = {
  String: "string",
  Number: "number",
  Boolean: "boolean",
  Date: "date",
};

// JSON would silently write a number that isn't finite as null.
const finite = (_, value) => {
  if (typeof value == "number" && !Number.isFinite(value))
    throw deps.badRequestError.message("This number isn't valid.");
  return value;
};

// A view row as a disconnected Mongoose model, so a query is cast exactly as
// the MongoDB view store casts it, by the same library, with no MongoDB.
export default (definition = {}) => {
  // A private instance keeps the model out of the global Mongoose registry.
  const mongoose = new deps.Mongoose();
  const schema = new mongoose.Schema(
    deps.viewRow({
      body: deps.formatSchema(definition, typeKey),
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
  const model = mongoose.model("views", schema);

  // The query with every value as the field's type, and as JSON has it: a
  // date becomes its ISO text, which is how a row keeps one.
  const cast = (query) => {
    let typed;
    try {
      typed = new mongoose.Query().cast(model, structuredClone(query));
    } catch (cause) {
      throw deps.badRequestError.message(
        "This query doesn't fit the field's type.",
        { cause, info: { field: cause.path } },
      );
    }
    return JSON.parse(JSON.stringify(typed, finite));
  };

  // For sorting: the type of a field's values, and whether exactly one
  // value can be there (no list on the way to it, and not a list itself).
  const field = (path) => {
    const segments = path.split(".");
    // A position in a list is not part of a declared path.
    const declared = segments.filter((segment) => !/^\d+$/.test(segment));
    const type = schema.path(declared.join("."));
    let single = declared.length == segments.length;
    for (let i = 1; i <= declared.length && single; i++)
      if (schema.path(declared.slice(0, i).join("."))?.instance == "Array")
        single = false;
    if (type?.$isUnderneathDocArray) single = false;
    const kind = single ? kinds[type?.instance] : undefined;
    return { kind };
  };

  return { cast, field };
};
