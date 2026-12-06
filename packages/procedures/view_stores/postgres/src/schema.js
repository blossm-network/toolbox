import deps from "../deps.js";

const typeKey = "$type";
const scalars = {
  String: "string",
  Number: "number",
  Boolean: "boolean",
  Date: "date",
};

// What the view's schema says about a field of the body: the type of its
// values, how to cast a value compared with it, and whether exactly one
// value can be there (no list on the way to it, and not a list itself).
// A disconnected Mongoose schema answers, so a field is typed and cast as
// the MongoDB view store types and casts it.
export default (definition = {}) => {
  const mongoose = new deps.Mongoose();
  const schema = new mongoose.Schema(deps.formatSchema(definition, typeKey), {
    typeKey,
    _id: false,
    strict: true,
    minimize: false,
    autoIndex: false,
    autoCreate: false,
  });

  const field = (path) => {
    const segments = path.split(".");
    // A position in a list is not part of a declared path.
    const declared = segments.filter((segment) => !/^\d+$/.test(segment));
    let type = schema.path(declared.join("."));
    let single = declared.length == segments.length;
    // Every list on the way, the field's own included, means many values.
    for (let i = 1; i <= declared.length && single; i++) {
      const at = schema.path(declared.slice(0, i).join("."));
      if (at && at.instance == "Array") single = false;
    }
    if (type && type.$isUnderneathDocArray) single = false;
    // A list of scalars is typed by its members.
    if (type && type.instance == "Array" && type.embeddedSchemaType)
      type = type.embeddedSchemaType;
    const kind = type && scalars[type.instance];
    return {
      kind,
      single: Boolean(kind) && single,
      cast: (value) => {
        if (!kind || value === null) return value;
        try {
          return type.cast(value);
        } catch {
          throw deps.badRequestError.message(
            "This value isn't of the field's type.",
            { info: { field: path } },
          );
        }
      },
    };
  };

  return { field };
};
