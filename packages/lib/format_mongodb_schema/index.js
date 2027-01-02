const formatSchemaValue = (value, typeKey, { wrapType = true } = {}) => {
  if (typeof value != "object") {
    return wrapType ? { [typeKey]: value } : value;
  } else if (value instanceof Array) {
    return {
      [typeKey]:
        typeof value[0] == "object" &&
        value[0].type &&
        typeof value[0].type == "object"
          ? [
              formatSchemaValue(value[0], typeKey, {
                wrapType: false,
              }),
            ]
          : value,
    };
  } else if (value.type != undefined && typeof value.type != "object") {
    let formattedObj = {
      ...value,
      [typeKey]: value.type,
    };
    delete formattedObj.type;
    return formattedObj;
  } else if (value.type != undefined && value.type instanceof Array) {
    let formattedObj = {
      ...value,
      [typeKey]: value.type.map((e) =>
        formatSchemaValue(e, typeKey, {
          wrapType: false,
        }),
      ),
    };
    delete formattedObj.type;
    return formattedObj;
  } else {
    let newSchema = {};
    for (const key in value) {
      if (key == "type" && value[key] != undefined) {
        if (value[key].type != undefined) {
          newSchema[key] = formatSchemaValue(value[key].type, typeKey, {
            wrapType: false,
          });
        } else {
          newSchema[typeKey] = value[key];
          wrapType = false;
        }
      } else {
        newSchema[key] = value[key];
      }
    }
    return wrapType
      ? {
          [typeKey]: newSchema,
        }
      : newSchema;
  }
};

const removeIds = ({ schema, typeKey, subdocumentsOnly = true }) => {
  const newSchema = {
    ...schema,
  };
  for (const property in schema) {
    if (typeof schema[property] == "object") {
      if (schema[property][typeKey] == undefined) {
        for (const key in schema[property]) {
          newSchema[property][key] =
            typeof schema[property][key] == "object"
              ? removeIds({
                  schema: schema[property][key],
                  typeKey,
                  subdocumentsOnly: schema[property][key] instanceof Array,
                })
              : schema[property][key];
        }
        newSchema[property]._id = false;
      } else if (schema[property][typeKey] instanceof Array) {
        if (typeof newSchema[property][typeKey][0] != "object") {
          newSchema[property][typeKey][0] = schema[property][typeKey][0];
        } else if (schema[property][typeKey][0][typeKey] != undefined) {
          newSchema[property][typeKey][0][typeKey] =
            typeof schema[property][typeKey][0][typeKey] == "object"
              ? removeIds({
                  schema: schema[property][typeKey][0][typeKey],
                  typeKey,
                  subdocumentsOnly: false,
                })
              : schema[property][typeKey][0][typeKey];
        } else {
          newSchema[property][typeKey][0] = removeIds({
            schema: schema[property][typeKey][0],
            typeKey,
            subdocumentsOnly: false,
          });
        }
      } else if (typeof schema[property][typeKey] == "object") {
        for (const key in schema[property][typeKey]) {
          newSchema[property][typeKey][key] =
            typeof schema[property][typeKey][key] == "object"
              ? schema[property][typeKey][key] instanceof Array
                ? [
                    typeof schema[property][typeKey][key][0] == "object"
                      ? removeIds({
                          schema: schema[property][typeKey][key][0],
                          typeKey,
                          subdocumentsOnly: false,
                        })
                      : schema[property][typeKey][key][0],
                  ]
                : removeIds({
                    schema: schema[property][typeKey][key],
                    typeKey,
                    subdocumentsOnly: false,
                  })
              : schema[property][typeKey][key];
        }
        newSchema[property][typeKey]._id = false;
      } else {
        newSchema[property][typeKey] = schema[property][typeKey];
      }
    } else {
      newSchema[property] = schema[property];
    }
  }

  if (!subdocumentsOnly && schema[typeKey] == undefined) {
    newSchema._id = false;
  }

  return newSchema;
};

// Field options are read only on a top-level field with a `type`.
// Its other keys (default, enum, ...) hold data, not type declarations. A
// `type` that itself has a `type` instead declares a nested object's field.
export const hasOptions = (field) =>
  field !== null &&
  typeof field == "object" &&
  !Array.isArray(field) &&
  field.type != undefined &&
  (typeof field.type != "object" ||
    Array.isArray(field.type) ||
    field.type.type == undefined);

const copySchema = (value) => {
  if (Array.isArray(value)) return value.map(copySchema);
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, copySchema(item)]),
    );
  return value;
};

export default (schema, typeKey, { options } = {}) => {
  schema = copySchema(schema);
  const newSchema = {};
  for (const property in schema) {
    newSchema[property] = {
      ...formatSchemaValue(schema[property], typeKey),
      ...options,
    };
  }

  return removeIds({ schema: newSchema, typeKey });
};

// A view store's row around a view's own body: what every row carries,
// whichever database keeps it. `body` is the body's schema, formatted.
export const viewRow = ({ body, typeKey, uuid, dateString }) => ({
  body,
  headers: {
    id: {
      [typeKey]: String,
      required: true,
      unique: true,
      default: uuid,
    },
    context: {
      [typeKey]: {
        root: String,
        domain: String,
        service: String,
        network: String,
        _id: false,
      },
      required: true,
    },
    groups: {
      [typeKey]: [
        {
          root: String,
          service: String,
          network: String,
          _id: false,
        },
      ],
      default: undefined,
    },
    created: {
      [typeKey]: Date,
      required: true,
      default: dateString,
    },
    modified: {
      [typeKey]: Date,
      required: true,
      default: dateString,
    },
    _id: false,
  },
  trace: { [typeKey]: Object },
});

// The indexes a view store keeps, as MongoDB index specifications, from the
// indexes and sorts a view declares: the context every read is scoped by,
// the context with each sort, groups, and each declared index under `body`.
// `partial` names the text fields a search matches in part.
//
// Beside that list, for a store that keeps an index for each purpose: the
// `filters` reads are answered by (groups, and the fields of each declared
// index that are not text), and the `sorts` they are ordered by, within the
// context where there is one.
export const viewIndexes = ({ indexes, sorts, context } = {}) => {
  const under = (keys) =>
    Object.fromEntries(
      Object.entries(keys).map(([key, value]) => [`body.${key}`, value]),
    );
  const allIndexes = [
    ...(context
      ? [
          [
            {
              "headers.context": 1,
            },
          ],
          ...(sorts
            ? sorts.map((sort) => [
                {
                  "headers.context": 1,
                  ...Object.keys(sort).reduce((result, key) => {
                    result[`body.${key}`] = sort[key];
                    return result;
                  }, {}),
                },
              ])
            : []),
        ]
      : []),
    [
      {
        "headers.groups": 1,
      },
    ],
  ];

  const partialWordTextIndexes = [];

  if (indexes) {
    const customIndexes = [];
    for (const index of indexes) {
      let customElement = {};
      let hasTextIndex = false;
      const newPartialWordIndexes = [];
      for (const key in index[0]) {
        customElement[`body.${key}`] = index[0][key];
        //Make text indexes partially searchable, with the exception of ids.
        if (index[0][key] == "text") {
          hasTextIndex = true;
          if (
            !key.endsWith(".id") &&
            !partialWordTextIndexes.includes(`body.${key}`)
          ) {
            partialWordTextIndexes.push(`body.${key}`);
            newPartialWordIndexes.push(`body.${key}`);
          }
        }
      }

      if (newPartialWordIndexes.length > 0)
        for (const field of newPartialWordIndexes)
          if (
            !indexes.some(
              ([keys]) =>
                Object.keys(keys).length === 1 &&
                keys[field.slice("body.".length)] === 1,
            )
          )
            customIndexes.push([{ [field]: 1 }]);

      const customOptions = { ...index[1] };

      //Make the id searchable.
      if (hasTextIndex) {
        customElement["headers.id"] = "text";
        customOptions.name = customOptions.name || "text-search";
      }

      if (index[1] && index[1].weights) {
        customOptions.weights = {};
        for (const key in index[1].weights)
          customOptions.weights[`body.${key}`] = index[1].weights[key];
      }

      customIndexes.push([
        customElement,
        ...(Object.keys(customOptions).length > 0 ? [customOptions] : []),
      ]);

      if (sorts && !hasTextIndex) {
        for (const sort of sorts) {
          const sortIndex = {
            ...customElement,
            ...Object.keys(sort).reduce((result, key) => {
              result[`body.${key}`] = sort[key];
              return result;
            }, {}),
          };
          if (Object.keys(sortIndex).length > Object.keys(customElement).length)
            customIndexes.push([sortIndex]);
        }
      }
    }

    allIndexes.push(...customIndexes);
  }

  return {
    indexes: allIndexes,
    partial: partialWordTextIndexes,
    filters: [
      { "headers.groups": 1 },
      ...(indexes ?? [])
        .map(([keys]) =>
          under(
            Object.fromEntries(
              Object.entries(keys).filter(([, value]) => value != "text"),
            ),
          ),
        )
        .filter((keys) => Object.keys(keys).length),
    ],
    sorts: (sorts ?? []).map((sort) => ({
      ...(context && { "headers.context": 1 }),
      ...under(sort),
    })),
  };
};

// What a PostgreSQL store can keep, read from the schema as it is written
// and without Mongoose: a store refuses the same when it starts, which is
// after it is deployed. Each gives what is wrong in words, and nothing when
// all is well.

// The types whose values survive a JSON round trip, by the names a schema
// is written with. `Object` is how Mixed is also written.
export const JSON_TYPES = [
  "String",
  "Number",
  "Boolean",
  "Date",
  "Mixed",
  "Object",
];

export const VECTOR_METRICS = ["cosine", "l2", "inner_product"];
export const MAX_VECTOR_DIMENSIONS = 2000;

const isMap = (value) =>
  value !== null && typeof value == "object" && !Array.isArray(value);

const typeName = (type) =>
  typeof type == "function" ? type.name : typeof type == "string" ? type : null;

const schemaErrors = (schema, { what, vectors = false }) => {
  if (schema === undefined || schema === null) return [];
  if (!isMap(schema)) return [`${what} schema must be a map.`];
  const errors = [];
  const walk = (value, path) => {
    if (Array.isArray(value)) {
      if (Array.isArray(value[0]))
        return errors.push(
          `Unsupported ${what} schema type at ${path}: array of arrays.`,
        );
      // A list with no member named keeps any.
      if (value.length) walk(value[0], `${path}.$`);
    } else if (isMap(value)) {
      if (vectors && value.type === "vector") {
        const { dimensions, metric = "cosine" } = value;
        if (
          !Number.isInteger(dimensions) ||
          dimensions < 1 ||
          dimensions > MAX_VECTOR_DIMENSIONS
        )
          errors.push(
            `Vector field "${path}" dimensions must be an integer between 1 and ${MAX_VECTOR_DIMENSIONS}.`,
          );
        if (!VECTOR_METRICS.includes(metric))
          errors.push(
            `Vector field "${path}" metric must be one of: ${VECTOR_METRICS.join(", ")}.`,
          );
      } else if (hasOptions(value)) walk(value.type, path);
      else
        for (const [key, child] of Object.entries(value))
          walk(child, `${path}.${key}`);
    } else if (!JSON_TYPES.includes(typeName(value)))
      errors.push(
        `Unsupported ${what} schema type at ${path}: ${typeName(value) ?? JSON.stringify(value) ?? typeof value}.`,
      );
  };
  for (const [name, field] of Object.entries(schema)) walk(field, name);
  return errors;
};

export const validateEventStoreSchema = (schema) =>
  schemaErrors(schema, { what: "PostgreSQL event-store" });

// Whether a path is one an index can be on: each part a name, and none a
// position in a list.
const plain = (path) =>
  path.split(".").every((segment) => segment.length && !/^\d+$/.test(segment));

// `indexes` as a view declares them: `[[{ name: "text" }, { weights }]]`.
export const validateViewStoreSchema = (schema, indexes) => {
  const errors = schemaErrors(schema, {
    what: "PostgreSQL view-store",
    vectors: true,
  });
  if (indexes === undefined || indexes === null) return errors;
  if (!Array.isArray(indexes)) return [...errors, "indexes must be a list."];
  indexes.forEach((index, i) => {
    const at = `indexes[${i}]`;
    if (!Array.isArray(index) || !isMap(index[0]))
      return errors.push(
        `${at} must be a list of the fields it is on, then its options.`,
      );
    const [keys, options = {}] = index;
    if (!isMap(options))
      return errors.push(`${at}[1] must be a map of options.`);
    for (const [path, order] of Object.entries(keys))
      if (!plain(path) || ![1, -1, "text"].includes(order))
        errors.push(`${at}: an index can't be on "${path}".`);
    const text = Object.keys(keys).filter((path) => keys[path] == "text");
    const { weights = {} } = options;
    if (
      !isMap(weights) ||
      Object.keys(weights).some((path) => !text.includes(path))
    )
      return errors.push(
        `${at}: an index's weights are for its own text fields.`,
      );
    for (const path of text) {
      const weight = weights[path] ?? 1;
      if (!Number.isInteger(weight) || weight < 1 || weight > 99999)
        errors.push(
          `${at}: the weight of "${path}" is a whole number from 1 to 99,999.`,
        );
    }
  });
  return errors;
};
