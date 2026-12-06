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

// Whether a value meets conditions, by the matcher in the process. A
// pattern it cannot compile is the asker's mistake.
const matches = (criteria, value) => {
  try {
    return new deps.mingo.Query(criteria).test(value);
  } catch (cause) {
    return refuse("These conditions can't be tested.", {
      reason: cause.message,
      cause,
    });
  }
};

// A value as text that is the same for objects with the same keys and
// values, whatever order the keys are in.
const canonical = (value) =>
  JSON.stringify(value, (_, inner) =>
    inner !== null && typeof inner == "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : inner,
  );

// A step into an object or a list. Text has positions too, and they are
// not places in a row.
const step = (value, segment) =>
  value !== null && typeof value == "object" ? value[segment] : undefined;
const at = (doc, path) => path.split(".").reduce(step, doc);

// Whether a member of a list meets every condition the query puts on the
// list: on the member itself (`field` is null) or on a field of it.
const meets = (element, conditions) =>
  conditions.every(([field, condition]) => {
    const test = matches;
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
  // No two paths in an update are the same, or one inside the other, as
  // they are written: whatever a list holds, and whether or not the row is
  // new. A rename writes where it goes to as well.
  const paths = Object.entries(update).flatMap(([operator, fields]) => [
    ...Object.keys(fields ?? {}),
    ...(operator == "$rename" ? Object.values(fields ?? {}) : []),
  ]);
  for (const [i, path] of paths.entries())
    if (
      paths.some(
        (other, j) => i != j && (path == other || path.startsWith(`${other}.`)),
      )
    )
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
// of conditions on that name alone, and each filter is used. Checked before
// anything else reads the filters.
const named = (update, arrayFilters = []) => {
  const used = new Set(
    Object.entries(update)
      .flatMap(([key, fields]) =>
        key.startsWith("$") ? Object.keys(fields ?? {}) : [key],
      )
      .flatMap((path) => [...path.matchAll(/\$\[([^\]]+)\]/g)])
      .map(([, name]) => name),
  );
  const filtered = arrayFilters.map((filter) => {
    const names = new Set(Object.keys(filter).map((key) => key.split(".")[0]));
    const [name] = names;
    if (names.size != 1) refuse("An array filter is conditions on one name.");
    return name;
  });
  if (![...used, ...filtered].every((name) => /^[a-z][a-zA-Z0-9]*$/.test(name)))
    refuse(
      "A name for members of a list is letters and digits, lowercase first.",
    );
  if (
    new Set(filtered).size != filtered.length ||
    filtered.length != used.size ||
    !filtered.every((name) => used.has(name))
  )
    refuse("Each name in an update has one array filter, and each is used.");
};

// Every place a path names in the row: `$[]` is each member of a list and
// `$[name]` each member the array filter of that name picks. They are
// resolved here, so the executor is only ever given plain paths.
const places = (doc, path, arrayFilters) => {
  const walk = (value, [segment, ...rest], prefix) => {
    if (segment === undefined) return [prefix.join(".")];
    const placeholder = /^\$\[(.*)\]$/.exec(segment);
    if (!placeholder)
      return walk(step(value, segment), rest, [...prefix, segment]);
    if (!Array.isArray(value))
      refuse("This update can't be applied.", { path });
    const name = placeholder[1];
    const filter = arrayFilters.find((filter) =>
      Object.keys(filter).some((key) => key.split(".")[0] == name),
    );
    return value.flatMap((member, i) =>
      !name || matches(filter, { [name]: member })
        ? walk(member, rest, [...prefix, String(i)])
        : [],
    );
  };
  return walk(doc, path.split("."), []);
};

// What each operator needs of the place it writes, which the executor does
// not check: it leaves the row as it is where MongoDB refuses.
const lists = ["$push", "$addToSet", "$pop", "$pull", "$pullAll"];
const fits = (doc, operator, place) => {
  const segments = place.split(".");
  // A field is in an object, or at a position in a list. Only removing a
  // field is fine with a path that leads nowhere.
  if (operator != "$unset")
    segments.slice(0, -1).reduce((holder, segment, i) => {
      const next = step(holder, segment);
      const within = segments[i + 1];
      if (
        next !== undefined &&
        (next === null ||
          typeof next != "object" ||
          (Array.isArray(next) && !/^\d+$/.test(within)))
      )
        refuse("This update can't be applied.", { path: place });
      return next;
    }, doc);
  const value = at(doc, place);
  if (lists.includes(operator) && value !== undefined && !Array.isArray(value))
    refuse("This is done to a list.", { path: place });
  const phase = phases.find(({ operators }) => operators.includes(operator));
  if (phase && value !== undefined && !phase.was(value))
    refuse(phase.message, { path: place });
};

// Applies the update to the row's document, in place.
const change = (doc, modifier, arrayFilters = []) => {
  const apply = (target, operators) => {
    try {
      return deps.mingo.update(target, operators);
    } catch (cause) {
      return refuse("This update can't be applied.", {
        reason: cause.message,
        cause,
      });
    }
  };
  // The update with every path a plain one, each place checked.
  const plain = {};
  for (const [operator, fields] of Object.entries(modifier)) {
    plain[operator] = {};
    for (const [path, value] of Object.entries(fields)) {
      if (operator == "$rename") {
        if (`${path}.${value}`.includes("$["))
          refuse("A rename is from one field to another.", { path });
        // Where it goes to must be able to hold it, or the executor
        // removes the field and writes it nowhere.
        fits(doc, "$set", value);
      }
      for (const place of places(doc, path, arrayFilters)) {
        if (place in plain[operator])
          refuse("This update can't be applied.", { path });
        fits(doc, operator, place);
        // Done here: the executor also takes out a list that holds one of
        // the values.
        if (operator == "$pullAll") {
          const out = value.map(canonical);
          const list = at(doc, place);
          if (list)
            list.splice(
              0,
              list.length,
              ...list.filter((member) => !out.includes(canonical(member))),
            );
          continue;
        }
        plain[operator][place] = value;
        // The executor adds to a list that is not there yet without
        // sorting or cutting what it adds.
        if (
          operator == "$push" &&
          isOperators(value) &&
          at(doc, place) === undefined
        )
          apply(doc, { $set: { [place]: [] } });
      }
    }
  }
  // All of it at once, on a copy: two operators on one path are refused.
  apply(structuredClone(doc), plain);
  const pick = (keep) =>
    Object.fromEntries(
      Object.entries(plain).filter(
        ([operator, fields]) => keep(operator) && Object.keys(fields).length,
      ),
    );
  for (const { operators, was, message } of phases) {
    const own = pick((operator) => operators.includes(operator));
    if (!Object.keys(own).length) continue;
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
  named(update, arrayFilters);
  const typed = await store.schema.castUpdate({
    query,
    update,
    upsert,
    arrayFilters,
  });
  supported(typed.update);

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
