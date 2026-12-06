import deps from "../deps.js";
import translate from "./query.js";

const refuse = (message, info) => {
  throw deps.badRequestError.message(message, { info });
};

const isOperators = (value) =>
  value !== null &&
  typeof value == "object" &&
  !Array.isArray(value) &&
  Object.keys(value).some((key) => key.startsWith("$"));

// JSON would silently write a number that isn't finite as null.
const finite = (_, value) => {
  if (typeof value == "number" && !Number.isFinite(value))
    refuse("This update leaves a number that isn't valid.");
  return value;
};

const at = (doc, path) =>
  path
    .split(".")
    .reduce(
      (value, segment) => (value == null ? undefined : value[segment]),
      doc,
    );

// Whether a member of a list meets every condition the query puts on the
// list: on the member itself (`field` is null) or on a field of it.
const meets = (element, conditions) =>
  conditions.every(([field, condition]) => {
    const test = (criteria, value) =>
      new deps.mingo.Query(criteria).test(value);
    const isObject =
      element !== null && typeof element == "object" && !Array.isArray(element);
    if (field != null) return isObject && test({ [field]: condition }, element);
    if (!isOperators(condition) || !("$elemMatch" in condition))
      return test({ value: condition }, { value: element });
    const { $elemMatch: inner, ...rest } = condition;
    return (
      (isOperators(inner)
        ? test({ value: inner }, { value: element })
        : isObject && test(inner, element)) &&
      (!Object.keys(rest).length || test({ value: rest }, { value: element }))
    );
  });

// The positional operator `$` stands for the first member of a list that
// meets the query's conditions on that list. It is resolved here, to that
// member's position, before the update is applied.
const positional = (doc, modifier, filter) =>
  Object.fromEntries(
    Object.entries(modifier).map(([operator, fields]) => [
      operator,
      Object.fromEntries(
        Object.entries(fields).map(([path, value]) => {
          const segments = path.split(".");
          const index = segments.indexOf("$");
          if (index < 0) return [path, value];
          if (segments.indexOf("$", index + 1) >= 0)
            refuse("A path takes the positional operator once.", { path });
          const list = segments.slice(0, index).join(".");
          const conditions = Object.entries(filter)
            .filter(([key]) => key == list || key.startsWith(`${list}.`))
            .map(([key, condition]) => [
              key == list ? null : key.slice(list.length + 1),
              condition,
            ]);
          const elements = at(doc, list);
          const found =
            Array.isArray(elements) && conditions.length
              ? elements.findIndex((element) => meets(element, conditions))
              : -1;
          if (found < 0)
            refuse(
              "The query finds no one member of the list for the positional operator.",
              { path },
            );
          segments[index] = String(found);
          return [segments.join("."), value];
        }),
      ),
    ]),
  );

// The operators applied to a row. Anything else is refused by name.
const operators = [
  "$set",
  "$unset",
  "$inc",
  "$mul",
  "$min",
  "$max",
  "$rename",
  "$currentDate",
  "$bit",
  "$push",
  "$addToSet",
  "$pull",
  "$pullAll",
  "$pop",
  "$setOnInsert",
];

// What may go beside `$each` when adding to a list.
const modifiers = {
  $push: ["$each", "$sort", "$slice", "$position"],
  $addToSet: ["$each"],
};

// What the executor does differently from MongoDB without saying so, found
// in the update itself.
const supported = (update) => {
  for (const [operator, fields] of Object.entries(update)) {
    if (!operators.includes(operator))
      refuse("This update operator isn't supported.", { operator });
    for (const [path, value] of Object.entries(fields ?? {})) {
      // A MongoDB timestamp is not a date, and JSON has no such thing.
      if (operator == "$currentDate" && value?.$type == "timestamp")
        refuse("The current date is set as a date.", { path });
      // What goes with `$each`, which the executor does not check. It
      // sorts by the first field alone, so one field is what a sort takes.
      if (operator in modifiers && isOperators(value)) {
        const direction = (way) => way === 1 || way === -1;
        const whole = Number.isInteger;
        const takes = {
          $each: Array.isArray,
          $sort: (sort) =>
            direction(sort) ||
            (sort !== null &&
              typeof sort == "object" &&
              !Array.isArray(sort) &&
              Object.keys(sort).length == 1 &&
              Object.values(sort).every(direction)),
          $slice: whole,
          $position: whole,
        };
        for (const [modifier, given] of Object.entries(value))
          if (
            !modifiers[operator].includes(modifier) ||
            !takes[modifier](given) ||
            !("$each" in value)
          )
            refuse("This isn't a way to add to a list.", { path, modifier });
      }
      if (operator == "$bit" && !Object.values(value ?? {}).every(int32))
        refuse("Bits are set in a whole number of 32 bits.", { path });
    }
  }
  // What a new row takes can't also be what every write sets.
  const overlap = (a, b) => a == b || a.startsWith(`${b}.`);
  const others = Object.entries(update)
    .filter(([operator]) => operator != "$setOnInsert")
    .flatMap(([operator, fields]) => [
      ...Object.keys(fields ?? {}),
      // A rename writes where it goes to as well.
      ...(operator == "$rename" ? Object.values(fields ?? {}) : []),
    ]);
  for (const path of Object.keys(update.$setOnInsert ?? {}))
    if (others.some((other) => overlap(path, other) || overlap(other, path)))
      refuse("A field is set one way in an update.", { path });
};

const int32 = (value) => Number.isInteger(value) && (value | 0) === value;

// Operators the executor applies to anything, where MongoDB takes only a
// kind of number: what they changed is checked.
const phases = [
  {
    operators: ["$inc", "$mul"],
    was: (value) => typeof value == "number",
    message: "Only a number can be added to or multiplied.",
  },
  {
    operators: ["$bit"],
    was: int32,
    message: "Bits are set in a whole number of 32 bits.",
  },
];

// Whether everything a phase changed was the kind of number it takes, or
// absent, and is a number now.
const numeric = (before, after, was) => {
  const nested = (value) => value !== null && typeof value == "object";
  // A number can be made where nothing was, objects on the way included.
  if (nested(after) && (nested(before) || before === undefined))
    return Object.keys({ ...before, ...after }).every((key) =>
      numeric(before?.[key], after[key], was),
    );
  return (
    Object.is(before, after) ||
    (typeof after == "number" && (before === undefined || was(before)))
  );
};

// Each name an update uses as `$[name]` has one array filter, a document
// of conditions on that name alone, and each filter is used. The executor
// would join two filters for a name, and skip a clause with no name in it.
const named = (update, arrayFilters = []) => {
  const used = new Set(
    Object.values(update)
      .flatMap((fields) => Object.keys(fields ?? {}))
      .flatMap((path) => [...path.matchAll(/\$\[([^\]]+)\]/g)])
      .map(([, name]) => name),
  );
  const filtered = arrayFilters.map((filter) => {
    const names = new Set(Object.keys(filter).map((key) => key.split(".")[0]));
    const [name] = names;
    if (names.size != 1 || name.startsWith("$"))
      refuse("An array filter is conditions on one name.");
    return name;
  });
  if (
    new Set(filtered).size != filtered.length ||
    filtered.length != used.size ||
    !filtered.every((name) => used.has(name))
  )
    refuse("Each name in an update has one array filter, and each is used.");
};

// Every place a path names in the row: `$[]` is each member of a list and
// `$[name]` each member the array filters of that name pick.
const places = (doc, path, arrayFilters) => {
  const walk = (value, [segment, ...rest], prefix) => {
    if (segment === undefined) return [prefix.join(".")];
    const placeholder = /^\$\[(.*)\]$/.exec(segment);
    if (!placeholder) return walk(value?.[segment], rest, [...prefix, segment]);
    if (!Array.isArray(value))
      refuse("This update can't be applied.", { path });
    const name = placeholder[1];
    const picks = arrayFilters.filter((filter) =>
      Object.keys(filter).some(
        (key) => key == name || key.startsWith(`${name}.`),
      ),
    );
    return value.flatMap((member, i) =>
      !name ||
      picks.every((filter) =>
        new deps.mingo.Query(filter).test({ [name]: member }),
      )
        ? walk(member, rest, [...prefix, String(i)])
        : [],
    );
  };
  return walk(doc, path.split("."), []);
};

// Applies the update to the row's document, in place.
const change = (doc, modifier, arrayFilters = []) => {
  const apply = (target, operators) => {
    try {
      return deps.mingo.update(target, operators, arrayFilters);
    } catch (cause) {
      return refuse("This update can't be applied.", {
        reason: cause.message,
        cause,
      });
    }
  };
  // All of it at once, on a copy: two operators on one path are refused.
  apply(structuredClone(doc), modifier);
  const pick = (keep) =>
    Object.fromEntries(
      Object.entries(modifier).filter(([operator]) => keep(operator)),
    );
  for (const { operators, was, message } of phases) {
    const own = pick((operator) => operators.includes(operator));
    if (!Object.keys(own).length) continue;
    // The executor leaves some values as they are, silently, so every
    // place the paths name is looked at first.
    for (const path of Object.values(own).flatMap(Object.keys))
      for (const place of places(doc, path, arrayFilters)) {
        const value = at(doc, place);
        if (value !== undefined && !was(value)) refuse(message, { path });
      }
    const before = structuredClone(doc);
    apply(doc, own);
    if (!numeric(before, doc, was)) refuse(message);
  }
  const phased = phases.flatMap(({ operators }) => operators);
  const rest = pick((operator) => !phased.includes(operator));
  if (Object.keys(rest).length) apply(doc, rest);
};

// One row, named by its id, read and written under a lock on that id. A row
// lock cannot cover a row that is not there yet, and a snapshot taken before
// waiting for the lock would miss what its holder wrote, so the transaction
// reads what is committed at each statement.
export default async ({ store, query, data, arrayFilters }) => {
  const id = query["headers.id"];
  if (typeof id != "string" || !id.length)
    refuse("A write names the row by its id.");
  for (const key of Object.keys(data))
    if (key.startsWith("$") && !operators.includes(key))
      refuse("This update operator isn't supported.", { operator: key });
  const { update, upsert } = deps.writePlan({ query, data });
  const typed = await store.schema.castUpdate({
    query,
    update,
    upsert,
    arrayFilters,
  });
  supported(typed.update);
  named(typed.update, typed.arrayFilters);

  return deps.db.createTransaction({
    database: store.database,
    isolation: "READ COMMITTED",
    fn: async () => {
      const run = (text, values) =>
        deps.db.query({ database: store.database, text, values });
      await run("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        `${store.table}:${id}`,
      ]);
      // By the query as the update cast it, and held: a removal does not
      // take the lock on the id, and waits for the row instead.
      const { where, values } = translate(store);
      const {
        rows: [row],
      } = await run(
        `SELECT doc FROM ${store.table} WHERE ${where(typed.filter, { typed: true })} FOR UPDATE`,
        values,
      );
      // No row meets the query: one is made only where the write allows it.
      if (!row && !upsert) return null;
      const doc = row ? row.doc : { headers: { id } };

      // Defaults are for a row being made, never for one already there.
      const { $setOnInsert: defaults, ...modifier } = typed.update;
      if (!row && defaults) modifier.$set = { ...defaults, ...modifier.$set };
      change(doc, positional(doc, modifier, typed.filter), typed.arrayFilters);

      const next = JSON.parse(JSON.stringify(doc, finite));
      if (next.headers?.id !== id) refuse("A write keeps the row's id.");
      const { rowCount } = await run(
        row
          ? `UPDATE ${store.table} SET doc = $2 WHERE id = $1`
          : `INSERT INTO ${store.table} (id, doc) VALUES ($1, $2)`,
        [id, JSON.stringify(next)],
      );
      if (rowCount != 1)
        throw deps.internalServerError.message("The row was not written.", {
          info: { id },
        });
      return next;
    },
  });
};
