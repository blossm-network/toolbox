import deps from "../deps.js";

// The update operators, applied to a row's document. Every path is a plain
// one by the time it is here: no `$`, `$[]` or `$[name]`.

export const refuse = (message, info) => {
  throw deps.badRequestError.message(message, { info });
};

export const isOperators = (value) =>
  value !== null &&
  typeof value == "object" &&
  !Array.isArray(value) &&
  Object.keys(value).some((key) => key.startsWith("$"));

// Whether a value meets conditions, by the matcher in the process. A
// pattern it cannot compile is the asker's mistake.
export const matches = (criteria, value) => {
  try {
    return new deps.mingo.Query(criteria).test(value);
  } catch (cause) {
    return refuse("These conditions can't be tested.", {
      reason: cause.message,
      cause,
    });
  }
};

// A step into an object or a list, to what it holds itself. Text has
// positions too, and every object inherits fields; neither is in a row.
export const step = (value, segment) =>
  value !== null && typeof value == "object" && Object.hasOwn(value, segment)
    ? value[segment]
    : undefined;
export const at = (doc, path) => path.split(".").reduce(step, doc);

// The order MongoDB puts values in: by kind, then within the kind. A list
// is compared member by member, and an object field by field with its
// fields in the order of their names: a row is kept as `jsonb`, which keeps
// no order of its own for them. A date is text here.
const kind = (value) =>
  value === null || value === undefined
    ? 0
    : typeof value == "number"
      ? 1
      : typeof value == "string"
        ? 2
        : Array.isArray(value)
          ? 4
          : typeof value == "object"
            ? 3
            : 5;
export const compare = (a, b) => {
  if (kind(a) != kind(b)) return kind(a) - kind(b);
  if (kind(a) == 0) return 0;
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const order = compare(a[i], b[i]);
      if (order) return order;
    }
    return a.length - b.length;
  }
  if (typeof a == "object") {
    const [left, right] = [a, b].map((value) =>
      Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1)),
    );
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      const order =
        kind(left[i][1]) - kind(right[i][1]) ||
        compare(left[i][0], right[i][0]) ||
        compare(left[i][1], right[i][1]);
      if (order) return order;
    }
    return left.length - right.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
};
const same = (a, b) => compare(a, b) == 0;

const int32 = (value) => Number.isInteger(value) && (value | 0) === value;
const direction = (way) => way === 1 || way === -1;
const plain = (value) =>
  value !== null && typeof value == "object" && !Array.isArray(value);
const bits = {
  and: (a, b) => a & b,
  or: (a, b) => a | b,
  xor: (a, b) => a ^ b,
};

// What may go beside `$each` when adding to a list, and what each takes.
const modifiers = {
  $push: ["$each", "$sort", "$slice", "$position"],
  $addToSet: ["$each"],
};
const takes = {
  $each: Array.isArray,
  $sort: (sort) =>
    direction(sort) ||
    (plain(sort) &&
      Object.keys(sort).length > 0 &&
      Object.values(sort).every(direction)),
  $slice: Number.isInteger,
  $position: Number.isInteger,
};
const adding = (operator) => (value) =>
  !isOperators(value) ||
  ("$each" in value &&
    Object.entries(value).every(
      ([modifier, given]) =>
        modifiers[operator].includes(modifier) && takes[modifier](given),
    ));

const logical = ["$and", "$or", "$nor"];

// Each operator: what it takes, which place it needs, and what it does
// there. `current` is what the place holds, or undefined.
const operators = {
  $set: { run: (current, value) => value },
  $setOnInsert: {},
  $unset: {},
  $rename: { takes: (value) => typeof value == "string" && value.length > 0 },
  $currentDate: {
    // A MongoDB timestamp is not a date, and JSON has no such thing.
    takes: (value) =>
      value === true ||
      (plain(value) && Object.keys(value).length == 1 && value.$type == "date"),
    run: (current, value, { now }) => now,
  },
  $inc: {
    takes: (value) => typeof value == "number",
    holds: (current) => typeof current == "number",
    message: "Only a number can be added to or multiplied.",
    run: (current = 0, value) => current + value,
  },
  $mul: {
    takes: (value) => typeof value == "number",
    holds: (current) => typeof current == "number",
    message: "Only a number can be added to or multiplied.",
    run: (current, value) => (current === undefined ? 0 : current * value),
  },
  $min: {
    run: (current, value) =>
      current === undefined || compare(value, current) < 0 ? value : current,
  },
  $max: {
    run: (current, value) =>
      current === undefined || compare(value, current) > 0 ? value : current,
  },
  $bit: {
    takes: (value) =>
      plain(value) &&
      Object.keys(value).length > 0 &&
      Object.entries(value).every(
        ([bit, by]) => Object.hasOwn(bits, bit) && int32(by),
      ),
    holds: int32,
    message: "Bits are set in a whole number of 32 bits.",
    run: (current = 0, value) =>
      Object.entries(value).reduce(
        (result, [bit, by]) => bits[bit](result, by),
        current,
      ),
  },
  $push: {
    takes: adding("$push"),
    list: true,
    run: (current = [], value) => {
      const {
        $each: each,
        $position: position = current.length,
        $sort: sort,
        $slice: slice,
      } = isOperators(value) ? value : { $each: [value] };
      const list = [...current];
      list.splice(
        position < 0
          ? Math.max(0, list.length + position)
          : Math.min(position, list.length),
        0,
        ...each,
      );
      if (sort !== undefined)
        list.sort((a, b) =>
          typeof sort == "number"
            ? sort * compare(a, b)
            : Object.entries(sort).reduce(
                (order, [field, way]) =>
                  order || way * compare(at(a, field), at(b, field)),
                0,
              ),
        );
      return slice === undefined
        ? list
        : slice < 0
          ? list.slice(slice)
          : list.slice(0, slice);
    },
  },
  $addToSet: {
    takes: adding("$addToSet"),
    list: true,
    run: (current = [], value) =>
      (isOperators(value) ? value.$each : [value]).reduce(
        (list, added) =>
          list.some((member) => same(member, added)) ? list : [...list, added],
        current,
      ),
  },
  $pop: {
    takes: direction,
    list: true,
    run: (current, value) =>
      current && (value == 1 ? current.slice(0, -1) : current.slice(1)),
  },
  $pull: {
    list: true,
    // A value a member is equal to, conditions on a member's own value
    // (`{ $gte: 2 }`), or a query each member that is an object is put to
    // as a document (`{ n: 1 }`, `{ $or: [...] }`).
    run: (current, value) =>
      current &&
      current.filter(
        (member) =>
          !(!plain(value)
            ? same(member, value)
            : isOperators(value) && !logical.some((key) => key in value)
              ? matches({ member: value }, { member })
              : plain(member) && matches(value, member)),
      ),
  },
  $pullAll: {
    takes: Array.isArray,
    list: true,
    run: (current, value) =>
      current &&
      current.filter((member) => !value.some((out) => same(member, out))),
  },
};
export const names = Object.keys(operators);

// An update whose operators exist and are given what they take.
export const supported = (update) => {
  for (const [operator, fields] of Object.entries(update)) {
    if (!Object.hasOwn(operators, operator))
      refuse("This update operator isn't supported.", { operator });
    for (const [path, value] of Object.entries(fields ?? {}))
      if (operators[operator].takes && !operators[operator].takes(value))
        refuse("This isn't what the update operator takes.", {
          operator,
          path,
        });
  }
};

// Whether a place can take an operator: a path that can be walked, and at
// its end what the operator works on, or nothing yet.
export const fits = (doc, operator, place) => {
  const segments = place.split(".");
  // A field is in an object, or at a position in a list. Only removing a
  // field is fine with a path that leads nowhere.
  if (operator != "$unset")
    segments.slice(0, -1).reduce((holder, segment, i) => {
      const next = step(holder, segment);
      if (
        next !== undefined &&
        (next === null ||
          typeof next != "object" ||
          (Array.isArray(next) && !/^\d+$/.test(segments[i + 1])))
      )
        refuse("This update can't be applied.", { path: place });
      return next;
    }, doc);
  const current = at(doc, place);
  const { list, holds, message } = operators[operator];
  if (list && current !== undefined && !Array.isArray(current))
    refuse("This is done to a list.", { path: place });
  if (holds && current !== undefined && !holds(current))
    refuse(message, { path: place });
};

const padding = 1024;

// Puts a value at a place, making the objects on the way that are not
// there, and filling a list up to a position past its end with nulls.
const put = (doc, place, value) => {
  const segments = place.split(".");
  const last = segments.pop();
  const into = (holder, segment, made) => {
    // Never a field every object has: setting one would reach other rows.
    if (!Array.isArray(holder) && segment in Object.prototype)
      refuse("This field's name can't be used.", { path: place });
    if (Array.isArray(holder)) {
      // A position past the end fills the list up to it. Only so far: the
      // row is one document, not room for any number of nulls.
      if (Number(segment) > holder.length + padding)
        refuse("This position is too far past the end of the list.", {
          path: place,
        });
      while (holder.length < Number(segment)) holder.push(null);
    }
    holder[segment] = made;
    return made;
  };
  const holder = segments.reduce(
    (holder, segment) => step(holder, segment) ?? into(holder, segment, {}),
    doc,
  );
  into(holder, last, value);
};

// Takes a field out of an object. A position in a list is left empty, so
// the members after it keep their positions.
const remove = (doc, place) => {
  const segments = place.split(".");
  const last = segments.pop();
  const holder = at(doc, segments.join("."));
  if (Array.isArray(holder)) {
    if (Object.hasOwn(holder, last)) holder[last] = null;
  } else if (holder !== null && typeof holder == "object")
    if (Object.hasOwn(holder, last)) delete holder[last];
};

// Applies an update of plain paths to the document, in place. Each place
// has been checked with `fits`, and no two overlap.
export const apply = (doc, update, { now }) => {
  for (const [operator, fields] of Object.entries(update))
    for (const [place, value] of Object.entries(fields)) {
      const current = at(doc, place);
      if (operator == "$unset") remove(doc, place);
      else if (operator == "$rename") {
        if (current === undefined) continue;
        remove(doc, place);
        put(doc, value, current);
      } else {
        const result = operators[operator].run(current, value, { now });
        // Nothing to take from is nothing to do.
        if (result !== undefined) put(doc, place, result);
      }
    }
};
