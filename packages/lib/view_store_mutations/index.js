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

// Internal callers own authorization; writes map a supplied context without requiring one.
export const write =
  ({ writeFn, formatFn, updateFn = defaultFn, updateKeys }) =>
  async ({ id, body }) => {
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
    });

    if (!newView) return;

    return formatView({ formatFn, updateKeys }, newView);
  };

export const remove =
  ({ removeFn }) =>
  async ({ id, query, context: requestContext }) => {
    if (!id && Object.keys(query || {}).length === 0)
      throw deps.badRequestError.message("Missing query.");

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

    const { deletedCount } = await removeFn({
      ...formattedQueryBody,
      ...(id && { "headers.id": id }),
      ...(context && {
        "headers.context": {
          root: context.root,
          domain: process.env.CONTEXT,
          service: context.service,
          network: context.network,
        },
      }),
    });

    return { deletedCount };
  };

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

  // A condition on the body, at the top of the query or inside and/or/nor.
  // With one, a write changes a row that matches and never makes a row.
  const conditions = (query) =>
    Object.entries(query).some(([key, value]) =>
      key.startsWith("$")
        ? Array.isArray(value) && value.some(conditions)
        : key.startsWith("body."),
    );

  return { update, upsert: !containsMatcher && !conditions(query) };
};
