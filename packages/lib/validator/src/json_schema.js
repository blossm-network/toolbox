const SCHEMA_OPTION_KEYS = new Set([
  "type",
  "required",
  "default",
  "unique",
  "sparse",
  "index",
  "lowercase",
  "uppercase",
  "trim",
  "min",
  "max",
  "minlength",
  "maxlength",
  "minLength",
  "maxLength",
  "enum",
  "match",
  "validate",
  "description",
  "dimensions",
  "metric",
  "optional",
  "nullable",
]);

// Matches @blossm/format-mongodb-schema's rule: an object with a `type` key is
// only a field descriptor when `type` is a primitive/array/constructor/vector
// type name (and not a nested map containing a child field named `type`).
const hasSchemaOptions = (value) => {
  if (value === null || typeof value != "object" || Array.isArray(value))
    return false;
  if (!Object.hasOwn(value, "type")) return false;
  const t = value.type;
  if (typeof t == "string" || typeof t == "function" || Array.isArray(t))
    return true;
  if (t && typeof t == "object" && Object.hasOwn(t, "type")) return false;
  return Object.keys(value).every((k) => SCHEMA_OPTION_KEYS.has(k));
};

// One entry for each validator a payload rule may name: those that take one
// JSON value. Validators of functions or of several values have none.
const VALIDATOR_MAPPINGS = {
  string: () => ({ type: "string" }),
  number: () => ({ type: "number" }),
  boolean: () => ({ type: "boolean" }),
  object: () => ({ type: "object", additionalProperties: true }),
  stringArray: () => ({ type: "array", items: { type: "string" } }),
  numberArray: () => ({ type: "array", items: { type: "number" } }),
  booleanArray: () => ({ type: "array", items: { type: "boolean" } }),
  objectArray: () => ({
    type: "array",
    items: { type: "object", additionalProperties: true },
  }),
  buffer: () => ({ type: "string", contentEncoding: "base64" }),
  countryCode: () => ({ type: "string", minLength: 2, maxLength: 2 }),
  password: () => ({ type: "string", format: "password", minLength: 8 }),
  date: () => ({ type: "string", format: "date-time" }),
  name: () => ({ type: "string", minLength: 1 }),
  uuid: () => ({ type: "string", format: "uuid" }),
  ethAddress: () => ({ type: "string", pattern: "^0x[a-fA-F0-9]{40}$" }),
  email: () => ({ type: "string", format: "email" }),
  phoneNumber: () => ({ type: "string", pattern: "^\\+?[1-9]\\d{1,14}$" }),
  numeric: () => ({ type: "string", pattern: "^-?\\d+(\\.\\d+)?$" }),
  imageUrl: () => ({ type: "string", format: "uri" }),
  domain: () => ({ type: "string", format: "hostname" }),
  positiveNumber: () => ({ type: "number", exclusiveMinimum: 0 }),
  percentRange: () => ({ type: "number", minimum: 0, maximum: 100 }),
  dayRange: () => ({ type: "integer", minimum: 1, maximum: 31 }),
  dateRange: () => ({ type: "number", minimum: 1, maximum: 31 }),
  monthRange: () => ({ type: "integer", minimum: 1, maximum: 12 }),
  yearRange: () => ({ type: "integer" }),
  location: () => ({
    type: "object",
    properties: {
      latitude: { type: "number", minimum: -90, maximum: 90 },
      longitude: { type: "number", minimum: -180, maximum: 180 },
    },
    required: ["latitude", "longitude"],
  }),
  dateComponents: () => ({
    type: "object",
    properties: {
      year: { type: "integer" },
      month: { type: "integer", minimum: 1, maximum: 12 },
      day: { type: "integer", minimum: 1, maximum: 31 },
    },
  }),
};

export const PAYLOAD_VALIDATORS = new Set(Object.keys(VALIDATOR_MAPPINGS));

const RULE_OPTION_KEYS = new Set([
  "type",
  "optional",
  "default",
  "title",
  "in",
  "is",
  "enum",
  "properties",
  "min",
  "max",
  "minLength",
  "maxLength",
  "pattern",
  "description",
  "nullable",
  "required",
]);

// Whether a payload rule is a validator with options, and not a map of an
// object's fields that has a field named `type`. Such a map with no other
// field is written `{ type: "object", properties: { type: ... } }`.
export const hasRuleOptions = (rule) =>
  rule !== null &&
  typeof rule == "object" &&
  !Array.isArray(rule) &&
  Object.keys(rule).every((key) => RULE_OPTION_KEYS.has(key)) &&
  (Array.isArray(rule.type)
    ? rule.type.length === 1
    : PAYLOAD_VALIDATORS.has(rule.type));

const applyBounds = (schema, rule) => {
  const out = { ...schema };
  if (typeof rule.description == "string") out.description = rule.description;
  if (Array.isArray(rule.enum)) out.enum = [...rule.enum];
  if (typeof rule.min == "number") out.minimum = rule.min;
  if (typeof rule.max == "number") out.maximum = rule.max;
  if (typeof rule.minLength == "number") out.minLength = rule.minLength;
  if (typeof rule.maxLength == "number") out.maxLength = rule.maxLength;
  if (typeof rule.minlength == "number") out.minLength = rule.minlength;
  if (typeof rule.maxlength == "number") out.maxLength = rule.maxlength;
  if (typeof rule.pattern == "string") out.pattern = rule.pattern;
  if (rule.default !== undefined && typeof rule.default != "function")
    out.default = structuredClone(rule.default);
  if (rule.nullable) {
    out.type = Array.isArray(out.type)
      ? [...new Set([...out.type, "null"])]
      : out.type
        ? [out.type, "null"]
        : undefined;
  }
  return out;
};

// Converts a single Blossm validator rule descriptor into JSON Schema 2020-12
// without mutating the input.
export const toJsonSchema = (rule) => {
  if (rule === undefined || rule === null) return {};
  if (typeof rule == "string") {
    const mapper = VALIDATOR_MAPPINGS[rule];
    return mapper ? mapper() : { type: "string" };
  }
  if (Array.isArray(rule)) {
    return {
      type: "array",
      items: rule.length ? toJsonSchema(rule[0]) : {},
    };
  }
  if (typeof rule != "object") return {};

  if (rule.type === "vector") {
    const schema = {
      type: "array",
      items: { type: "number" },
      ...(Number.isInteger(rule.dimensions) && {
        minItems: rule.dimensions,
        maxItems: rule.dimensions,
      }),
    };
    return applyBounds(schema, rule);
  }

  if (!hasRuleOptions(rule)) return payloadToJsonSchema(rule);

  const base = Array.isArray(rule.type)
    ? { type: "array", items: toJsonSchema(rule.type[0]) }
    : VALIDATOR_MAPPINGS[rule.type]();
  if (rule.properties && typeof rule.properties == "object") {
    const nested = payloadToJsonSchema(rule.properties);
    base.properties = nested.properties;
    if (nested.required) base.required = nested.required;
    base.additionalProperties = false;
  }
  // A list is held to `in` item by item, as the command's validation holds it.
  if (Array.isArray(rule.in)) {
    if (base.type == "array") base.items = { ...base.items, enum: [...rule.in] };
    else base.enum = [...rule.in];
  }
  // `$network` is resolved per request, so it has no constant to state.
  if (rule.is !== undefined && rule.is !== "$network") base.const = rule.is;
  return applyBounds(base, rule);
};

// Converts a map of named validator rules into an object JSON Schema 2020-12.
export const payloadToJsonSchema = (rules = {}) => {
  // A payload declared as `object`, or not as a map of rules, is any object.
  if (!rules || typeof rules != "object" || Array.isArray(rules))
    return { type: "object", additionalProperties: true };

  const properties = {};
  const required = [];
  for (const [key, rawRule] of Object.entries(rules)) {
    const isOptional =
      rawRule &&
      typeof rawRule == "object" &&
      !Array.isArray(rawRule) &&
      (rawRule.optional === true ||
        rawRule.required === false ||
        rawRule.default !== undefined);
    properties[key] = toJsonSchema(rawRule);
    if (!isOptional) required.push(key);
  }
  return {
    type: "object",
    properties,
    ...(required.length && { required }),
    additionalProperties: false,
  };
};

const primitiveTypeName = (t) => {
  if (typeof t == "string") return t;
  if (typeof t == "function") return t.name;
  return null;
};

const primitiveToSchema = (name) => {
  switch (name) {
    case "String":
      return { type: "string" };
    case "Number":
      return { type: "number" };
    case "Boolean":
      return { type: "boolean" };
    case "Date":
      return { type: "string", format: "date-time" };
    case "Object":
    case "Mixed":
      return { type: "object", additionalProperties: true };
    case "Buffer":
      return { type: "string", contentEncoding: "base64" };
    default:
      return {};
  }
};

// Converts a Blossm/Mongoose schema declaration (as in blossm.yaml `schema:`)
// into JSON Schema 2020-12 without mutating input. Respects `hasSchemaOptions`
// so nested objects containing a child named `type` are converted as objects.
export const mongooseSchemaToJsonSchema = (definition) => {
  if (definition === undefined || definition === null) return {};

  const prim = primitiveTypeName(definition);
  if (prim) return primitiveToSchema(prim);

  if (Array.isArray(definition)) {
    return {
      type: "array",
      items: definition.length ? mongooseSchemaToJsonSchema(definition[0]) : {},
    };
  }

  if (typeof definition != "object") return {};

  if (definition.type === "vector") {
    return applyBounds(
      {
        type: "array",
        items: { type: "number" },
        ...(Number.isInteger(definition.dimensions) && {
          minItems: definition.dimensions,
          maxItems: definition.dimensions,
        }),
      },
      definition,
    );
  }

  if (hasSchemaOptions(definition)) {
    const base = mongooseSchemaToJsonSchema(definition.type);
    return applyBounds(base, definition);
  }

  const properties = {};
  const required = [];
  for (const [key, value] of Object.entries(definition)) {
    properties[key] = mongooseSchemaToJsonSchema(value);
    if (
      hasSchemaOptions(value) &&
      value.required === true
    ) {
      required.push(key);
    }
  }
  return {
    type: "object",
    properties,
    ...(required.length && { required }),
    additionalProperties: false,
  };
};

export default {
  PAYLOAD_VALIDATORS,
  hasRuleOptions,
  toJsonSchema,
  payloadToJsonSchema,
  mongooseSchemaToJsonSchema,
};
