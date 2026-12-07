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
