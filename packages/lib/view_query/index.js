import deps from "./deps.js";

// What a view store accepts as a query, a sort and a search. A query can
// come from a client, so every adapter is handed only this grammar, within
// these sizes. Anything else is refused here, not ignored and not left for a
// database to interpret.
export const limits = {
  // Of the query as JSON.
  bytes: 16384,
  depth: 8,
  // Conditions and values in one query.
  nodes: 256,
  // Members of one $in, $nin or $all.
  members: 256,
  path: 256,
  regex: 256,
  sortKeys: 8,
  parallel: 100,
  arrayFilters: 16,
  text: 256,
  cursor: 2048,
  vectorDimensions: 2000,
};

export const comparisons = ["$eq", "$ne", "$gt", "$gte", "$lt", "$lte"];
export const lists = ["$in", "$nin", "$all"];
export const logical = ["$and", "$or", "$nor"];
export const types = [
  "string",
  "number",
  "bool",
  "object",
  "array",
  "null",
  "date",
];
export const regexOptions = "ims";

const refuse = (message, info) => {
  throw deps.badRequestError.message(message, { info });
};

const forbiddenSegments = ["__proto__", "constructor", "prototype"];

// Text every store can hold and compare: no NUL, and no half of a surrogate
// pair on its own.
export const sound = (value) => !value.includes("\0") && value.isWellFormed();

export const path = (value) => {
  if (
    typeof value != "string" ||
    !value.length ||
    value.length > limits.path ||
    !sound(value) ||
    value
      .split(".")
      .some(
        (segment) =>
          !segment.length ||
          segment.startsWith("$") ||
          forbiddenSegments.includes(segment),
      )
  )
    refuse("This field can't be queried.", { field: `${value}`.slice(0, 64) });
  return value;
};

// An object as JSON has them: not a Date, a pattern, a Map or anything else
// whose content would be read as empty.
const plain = (value) =>
  value !== null &&
  typeof value == "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

// A list as JSON has them: every position filled. A list with holes can be
// vast and cost nothing to make, so its length is checked before it is read.
const dense = (value, most) =>
  Array.isArray(value) &&
  value.length <= most &&
  Object.keys(value).length == value.length;

// A query sent in an address arrives as text, so an operator's own argument
// is read from its text form. A value compared with a field is left as it
// is: the adapter casts it to the field's type.
const whole = (value) =>
  typeof value == "string" && /^-?\d+$/.test(value) ? Number(value) : value;
const flag = (value) =>
  value === "true" ? true : value === "false" ? false : value;

// Returns the query to hand an adapter.
export const query = (root) => {
  let nodes = 0;
  const count = (depth) => {
    if (++nodes > limits.nodes) refuse("This query has too many conditions.");
    if (depth > limits.depth) refuse("This query is nested too deeply.");
  };

  // A value to compare with: no operators anywhere inside it.
  const literal = (value, depth) => {
    count(depth);
    if (value === null) return;
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) refuse("This date isn't valid.");
      return;
    }
    if (Array.isArray(value)) {
      if (!dense(value, limits.nodes))
        refuse("This value can't be queried for.");
      return value.forEach((v) => literal(v, depth + 1));
    }
    if (typeof value == "object") {
      if (!plain(value)) refuse("This value can't be queried for.");
      for (const key of Object.keys(value)) {
        if (
          key.startsWith("$") ||
          forbiddenSegments.includes(key) ||
          !sound(key)
        )
          refuse("This value can't be queried for.", { key });
        literal(value[key], depth + 1);
      }
      return;
    }
    if (typeof value == "string") {
      if (!sound(value)) refuse("This text can't be queried for.");
      return;
    }
    if (
      typeof value == "boolean" ||
      (typeof value == "number" && Number.isFinite(value))
    )
      return;
    refuse("This value can't be queried for.");
  };

  const list = (operator, value, depth) => {
    if (!dense(value, limits.members))
      refuse(`${operator} takes a list of at most ${limits.members} values.`);
    value.forEach((member) => literal(member, depth + 1));
  };

  const operators = (condition, depth) => {
    count(depth);
    const result = {};
    if ("$options" in condition && !("$regex" in condition))
      refuse("$options needs a $regex.");
    for (const operator of Object.keys(condition)) {
      let value = condition[operator];
      if (comparisons.includes(operator)) literal(value, depth + 1);
      else if (lists.includes(operator)) list(operator, value, depth);
      else if (operator == "$exists") {
        value = flag(value);
        if (typeof value != "boolean") refuse("$exists takes true or false.");
      } else if (operator == "$size") {
        value = whole(value);
        if (!Number.isSafeInteger(value) || value < 0)
          refuse("$size takes a whole number.");
      } else if (operator == "$mod") {
        value = dense(value, 2) ? value.map(whole) : value;
        if (
          !dense(value, 2) ||
          value.length != 2 ||
          !value.every(Number.isSafeInteger) ||
          value[0] == 0
        )
          refuse("$mod takes a divisor and a remainder.");
      } else if (operator == "$type") {
        const names = Array.isArray(value) ? value : [value];
        if (
          !dense(names, types.length) ||
          !names.length ||
          names.some((name) => !types.includes(name))
        )
          refuse(`$type takes any of ${types.join(", ")}.`);
      } else if (operator == "$regex") {
        if (
          typeof value != "string" ||
          value.length > limits.regex ||
          !sound(value)
        )
          refuse(`$regex takes text of at most ${limits.regex} characters.`);
      } else if (operator == "$options") {
        if (
          typeof value != "string" ||
          [...value].some((flag) => !regexOptions.includes(flag)) ||
          new Set(value).size != value.length
        )
          refuse(`$options takes any of ${[...regexOptions].join(", ")}.`);
      } else if (operator == "$not") {
        if (!plain(value) || !isOperators(value))
          refuse("$not takes a condition.");
        value = operators(value, depth + 1);
      } else if (operator == "$elemMatch") {
        if (!plain(value)) refuse("$elemMatch takes a condition.");
        value = isOperators(value)
          ? operators(value, depth + 1)
          : fields(value, depth + 1);
      } else refuse("This query operator isn't supported.", { operator });
      result[operator] = value;
    }
    return result;
  };

  // An object made only of operators. One that mixes operators with field
  // names means nothing, in any adapter.
  const isOperators = (value) => {
    const keys = Object.keys(value);
    const marked = keys.filter((key) => key.startsWith("$")).length;
    if (marked && marked != keys.length)
      refuse("A condition can't mix operators with fields.");
    return marked > 0;
  };

  const fields = (object, depth) => {
    count(depth);
    if (!plain(object)) refuse("A query is an object of conditions.");
    const result = {};
    for (const key of Object.keys(object)) {
      const value = object[key];
      if (logical.includes(key)) {
        if (!dense(value, limits.nodes) || !value.length)
          refuse(`${key} takes a list of queries.`);
        result[key] = value.map((each) => fields(each, depth + 1));
      } else if (key.startsWith("$"))
        refuse("This query operator isn't supported.", { operator: key });
      else {
        path(key);
        if (value instanceof RegExp)
          refuse("A pattern is written as $regex with $options.");
        if (plain(value) && isOperators(value))
          result[key] = operators(value, depth + 1);
        else {
          literal(value, depth + 1);
          result[key] = value;
        }
      }
    }
    return result;
  };

  if (root == undefined) return {};
  const result = fields(root, 1);
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > limits.bytes)
    refuse("This query is too large.");
  return result;
};

// The conditions that pick which elements of a list an update reaches. Each
// is a query on the element, named by the update's own identifier.
export const arrayFilters = (value) => {
  if (value == undefined) return;
  if (!dense(value, limits.arrayFilters))
    refuse(`An update takes at most ${limits.arrayFilters} array filters.`);
  return value.map(query);
};

// The same query or sort with every field placed under `prefix`. A view's
// query names fields of its body; an adapter stores the body under a key of
// its own. Fields inside $elemMatch are relative to the element, and stay.
export const under = (prefix, object) =>
  Object.fromEntries(
    Object.entries(object).map(([key, value]) =>
      logical.includes(key)
        ? [key, value.map((each) => under(prefix, each))]
        : [`${prefix}.${key}`, value],
    ),
  );

// How many rows a stream may hand on at once.
export const parallel = (value) => {
  if (value == undefined) return;
  const number = whole(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > limits.parallel)
    refuse(`A stream runs at most ${limits.parallel} at once.`);
  return number;
};

// Field paths to 1 or -1, in the order given.
export const sort = (value) => {
  if (value == undefined) return;
  if (!plain(value)) refuse("A sort is an object of fields.");
  const keys = Object.keys(value);
  if (keys.length > limits.sortKeys)
    refuse(`A sort takes at most ${limits.sortKeys} fields.`);
  const result = {};
  for (const key of keys) {
    const direction =
      typeof value[key] == "string" && /^-?1$/.test(value[key])
        ? Number(value[key])
        : value[key];
    if (direction !== 1 && direction !== -1)
      refuse("A sort direction is 1 or -1.", { field: key.slice(0, 64) });
    result[path(key)] = direction;
  }
  return result;
};

export const text = (value) => {
  if (value == undefined) return;
  if (
    typeof value != "string" ||
    !value.length ||
    value.length > limits.text ||
    !sound(value)
  )
    refuse(`A search takes text of at most ${limits.text} characters.`);
  return value;
};

export const sortSignature = (sortSpec) =>
  JSON.stringify(Object.entries(sortSpec || {}));

export const encodeCursor = ({ sort: sortSpec, values = [], id }) =>
  Buffer.from(
    JSON.stringify({ v: 1, s: sortSignature(sortSpec), k: values, id }),
    "utf8",
  ).toString("base64url");

export const cursor = (value) => {
  if (value == undefined) return;
  if (typeof value != "string" || !value.length || value.length > limits.cursor)
    refuse("This cursor isn't valid.");
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    refuse("This cursor isn't valid.");
  }
  if (
    !plain(parsed) ||
    parsed.v !== 1 ||
    typeof parsed.s != "string" ||
    !Array.isArray(parsed.k) ||
    parsed.k.length > limits.sortKeys ||
    typeof parsed.id != "string" ||
    !parsed.id.length ||
    !sound(parsed.id)
  )
    refuse("This cursor isn't valid.");
  return parsed;
};

export const includeCount = (value) => {
  if (value == undefined) return false;
  const parsed = flag(value);
  if (typeof parsed != "boolean") refuse("includeCount takes true or false.");
  return parsed;
};

export const vector = (value) => {
  if (value == undefined) return;
  let parsed = value;
  if (typeof value == "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      refuse("This vector isn't valid.");
    }
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length < 1 ||
    parsed.length > limits.vectorDimensions ||
    !parsed.every((n) => typeof n == "number" && Number.isFinite(n))
  )
    refuse(
      `A vector is a list of 1 to ${limits.vectorDimensions} finite numbers.`,
    );
  return parsed;
};

export const vectorField = (value) => {
  if (value == undefined) return;
  return path(value);
};
