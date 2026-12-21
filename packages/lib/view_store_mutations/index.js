import deps from "./deps.js";

const defaultFn = (update) => update;

//Returns the value, or values, of a given key in an object.
const getValue = (object, key) => {
  const keyParts = key.split(".");
  return keyParts.length > 1
    ? object[keyParts[0]] instanceof Array
      ? object[keyParts[0]].map((element) =>
          getValue(element, keyParts.slice(1).join(".")),
        )
      : getValue(object[keyParts[0]], keyParts.slice(1).join("."))
    : object[keyParts[0]];
};

const formatBody = (value) => {
  const formattedBody = {};

  for (const key in value) {
    if (key == "$rename" && typeof value[key] == "object") {
      // Both ends of a rename are fields of the body. Left as written, the
      // new name would be a field of the row itself.
      formattedBody[key] = {};
      for (const from in value[key])
        formattedBody[key][`body.${from}`] = `body.${value[key][from]}`;
    } else if (key.startsWith("$") && typeof value[key] == "object") {
      formattedBody[key] = formatBody(value[key]);
    } else {
      formattedBody[`body.${key}`] = value[key];
    }
  }

  return formattedBody;
};

export const formatView = ({ formatFn, updateKeys }, newView) => {
  //TODO this function is duplicated in /get. Refactor.
  const formattedTrace = [];
  for (const service in newView.trace) {
    for (const domain in newView.trace[service]) {
      for (const txId of newView.trace[service][domain])
        if (!formattedTrace.includes(txId)) formattedTrace.push(txId);
    }
  }

  const values =
    updateKeys && updateKeys.map((key) => getValue(newView.body, key));

  return {
    view: {
      body: formatFn({
        body: newView.body,
        id: newView.headers.id,
        created: newView.headers.created,
        modified: newView.headers.modified,
      }),
      headers: {
        id: newView.headers.id,
        context: newView.headers.context,
        ...(newView.headers.groups && { groups: newView.headers.groups }),
        trace: formattedTrace,
        created: newView.headers.created,
        modified: newView.headers.modified,
      },
    },
    ...(values && {
      // Fallback for .flat().
      keys: [].concat(...values),
    }),
  };
};

// A mark says what a mutation was worked out from: one root's events as far
// as `number`, by the play of `generation`. A play that an event's notice
// starts has generation 0. A replay asks the view store for one generation,
// higher than any it gave before, and every play it queues carries it.
//
// A store keeps, for each row and each root, the greatest mark it has
// taken, and keeps it after the row is removed. It takes a mutation only
// when `accepts` says so, and the mark and the mutation are kept together
// or not at all. Every write and every removal has a mark.
//
// The name a row keeps a root's mark under. It holds no character a
// field's name or a path can't.
export const markKey = ({ network, service, domain, root }) =>
  Buffer.from(JSON.stringify([network, service, domain, root])).toString(
    "base64url",
  );

// Whether a mutation with the mark `sent` is taken by a row that has
// `stored` from the same root: only when `sent` is greater, the number
// compared first and then the generation. The same mark is not taken again,
// so what one reading of a root wrote is not undone by another reading of
// the same events. A replay writes a row again by its higher generation,
// and a later event outdoes any replay of an earlier one.
export const accepts = (stored, sent) =>
  stored == null ||
  sent.number > stored.number ||
  (sent.number == stored.number && sent.generation > stored.generation);

// A whole number of zero or more, as a body or a query string carries it.
const whole = (value) =>
  typeof value == "number"
    ? Number.isSafeInteger(value) && value >= 0
      ? value
      : undefined
    : typeof value == "string" && /^\d+$/.test(value)
      ? whole(Number(value))
      : undefined;

// A generation as sent, or nothing where it is not one.
export const generation = whole;

// A mark as sent, to what a store keeps: the key, the number and the
// generation. A mutation without one is refused.
export const mark = (sent) => {
  const parsed = sent != null &&
    typeof sent == "object" && {
      number: whole(sent.number),
      generation: whole(sent.generation),
    };
  if (
    !parsed ||
    parsed.number == undefined ||
    parsed.generation == undefined ||
    !["network", "service", "domain", "root"].every(
      (part) => typeof sent[part] == "string" && sent[part].length,
    )
  )
    throw deps.badRequestError.message(
      "A mutation is marked with its root, the number of the root's last event and its generation.",
    );
  return { key: markKey(sent), ...parsed };
};

// Internal callers own authorization; writes map a supplied context without requiring one.
export const write =
  ({ writeFn, formatFn, updateFn = defaultFn, updateKeys }) =>
  async ({ id, body }) => {
    const taken = mark(body.mark);
    const customUpdate = updateFn(body.update);

    const context = body.context &&
      process.env.CONTEXT &&
      body.context[process.env.CONTEXT] && {
        root: body.context[process.env.CONTEXT].root,
        domain: process.env.CONTEXT,
        service: body.context[process.env.CONTEXT].service,
        network: body.context[process.env.CONTEXT].network,
      };

    const groups =
      body.groups &&
      body.groups.map((group) => ({
        root: group.root,
        service: group.service,
        network: group.network,
      }));

    const formattedBody = formatBody(customUpdate);

    // One reading of the clock: a row is known as new by its created and
    // modified dates being the same.
    const now = deps.dateString();
    const data = {
      "headers.id": id,
      "headers.modified": now,
      ...formattedBody,
      ...(body.trace && {
        [`trace.${body.trace.service}.${body.trace.domain}`]: body.trace.txIds,
      }),
      ...(context && { "headers.context": context }),
      ...(groups && { "headers.groups": groups }),
      // Kept from the write that makes the row. The schema's own default
      // is not taken: the row is named by `headers.id`, and Mongoose sets no
      // default beside a field the query names.
      $setOnInsert: {
        ...formattedBody.$setOnInsert,
        "headers.created": now,
      },
    };

    let formattedQuery;

    if (body.query) {
      formattedQuery = deps.viewQuery.under(
        "body",
        deps.viewQuery.query(body.query),
      );
    }

    const newView = await writeFn({
      query: {
        "headers.id": id,
        ...formattedQuery,
      },
      data,
      ...(body.arrayFilters && {
        arrayFilters: deps.viewQuery.arrayFilters(body.arrayFilters),
      }),
      mark: taken,
    });

    if (!newView) return;

    return formatView({ formatFn, updateKeys }, newView);
  };

export const remove =
  ({ removeFn }) =>
  async ({ id, query, context: requestContext, mark: sent }) => {
    // A mark is kept for a row, so a removal names its row. A query beside
    // the id is a condition on that row.
    if (!id) throw deps.badRequestError.message("A removal names a row.");
    const taken = mark(sent);

    const context =
      process.env.CONTEXT &&
      requestContext &&
      requestContext[process.env.CONTEXT];
    if (process.env.CONTEXT && !context)
      throw deps.forbiddenError.message("This context is forbidden.");

    const formattedQueryBody = deps.viewQuery.under(
      "body",
      deps.viewQuery.query(query),
    );

    const { deletedCount } = await removeFn(
      {
        ...formattedQueryBody,
        "headers.id": id,
        ...(context && {
          "headers.context": {
            root: context.root,
            domain: process.env.CONTEXT,
            service: context.service,
            network: context.network,
          },
        }),
      },
      { mark: taken },
    );

    return { deletedCount };
  };

// A condition on the body, at the top of the query or inside and/or/nor.
// With one, a write changes a row that matches and never makes a row, and a
// no-op conditional write/removal does not advance the row's mark.
export const conditions = (query) =>
  Boolean(query && typeof query === "object") &&
  Object.entries(query).some(([key, value]) =>
    key.startsWith("$")
      ? Array.isArray(value) && value.some(conditions)
      : key.startsWith("body."),
  );

// What a store does with a write: the update as operators, and whether it
// may make the row when none matches.
export const plan = ({ query, data }) => {
  // A field given without an operator is set.
  const update = {};
  for (const key of Object.keys(data)) {
    if (key.charAt(0) == "$") {
      update[key] = {
        ...update[key],
        ...data[key],
      };
    } else {
      update.$set = {
        ...update.$set,
        [key]: data[key],
      };
    }
  }

  // A positional update needs an element that is already there.
  const containsMatcher = Object.values(update).some((fields) =>
    Object.keys(fields).some((key) => key.includes(".$")),
  );

  return { update, upsert: !containsMatcher && !conditions(query) };
};
