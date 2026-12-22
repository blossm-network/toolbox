import deps from "./deps.js";

const defaultQueryFn = (query) => query;
const defaultSortFn = (sort) => sort;
const defaultLimit = 50;
const maxLimit = 10000;

const paginationValue = (value, fallback, minimum, maximum, name) => {
  if (value === undefined) return fallback;
  const number =
    typeof value == "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum)
    throw deps.badRequestError.message(`Invalid ${name}.`, {
      info: { minimum, maximum },
    });
  return number;
};

//Returns at most one value of a given key in an object.
const getValue = (object, key) => {
  const keyParts = key.split(".");
  return keyParts.length > 1
    ? object[keyParts[0]] instanceof Array
      ? object[keyParts[0]].map((element) =>
          getValue(element, keyParts.slice(1).join(".")),
        )[0]
      : getValue(object[keyParts[0]], keyParts.slice(1).join("."))
    : object[keyParts[0]];
};

const parseSpecialValues = (value) => {
  // The whole of it has to be a number that can be held exactly: "#1oops"
  // is not 1.
  if (typeof value == "string" && value.charAt(0) == "#") {
    const number = /^#-?\d+$/.test(value) ? Number(value.substring(1)) : NaN;
    if (!Number.isSafeInteger(number))
      throw deps.badRequestError.message("This number isn't valid.", {
        info: { value: value.slice(0, 64) },
      });
    return number;
  }
  if (typeof value == "string" && value.charAt(0) == "@")
    return new Date(value.substring(1));
  if (value === null || typeof value != "object") return value;
  if (Array.isArray(value)) return value.map(parseSpecialValues);

  const keys = Object.keys(value);
  const entries = keys.map((key) => [key, parseSpecialValues(value[key])]);
  return keys.length > 0 && keys.every((key, index) => key === String(index))
    ? entries.map((entry) => entry[1])
    : Object.fromEntries(entries);
};

export default ({
    findFn,
    countFn,
    findAndCountFn,
    one = false,
    group,
    formatFn,
    emptyFn,
    queryFn = defaultQueryFn,
    sortFn = defaultSortFn,
    formatCsv,
    groupsLookupFn,
    updateKeys,
  }) =>
  async (req, res) => {
    if (
      process.env.CONTEXT &&
      (!req.query.context || !req.query.context[process.env.CONTEXT])
    )
      throw deps.forbiddenError.message("This context is forbidden.", {
        info: {
          context: req.query.context,
        },
      });

    if (
      req.query.bootstrap &&
      (!process.env.BOOTSTRAP_CONTEXT ||
        !req.query.context[process.env.BOOTSTRAP_CONTEXT])
    )
      throw deps.forbiddenError.message("There isn't a context to bootstrap.");

    const bootstrap = req.query.bootstrap && process.env.BOOTSTRAP_CONTEXT;

    if (
      group &&
      (!req.query.context || !req.query.context.principal) &&
      !bootstrap
    )
      throw deps.forbiddenError.message("This request is missing a context.");

    // Checked after the view's own hook, so an adapter is only ever handed
    // the shared grammar, whoever wrote the query.
    const queryBody = deps.viewQuery.query(
      queryFn(req.query.query ? parseSpecialValues(req.query.query) : {}),
    );
    const text = deps.viewQuery.text(req.query.text);
    const vector = deps.viewQuery.vector(req.query.vector);
    const vectorField = deps.viewQuery.vectorField(req.query.vectorField);
    const cursor = deps.viewQuery.cursor(req.query.cursor);
    const includeCount = deps.viewQuery.includeCount(req.query.includeCount);
    const formattedQueryBody = deps.viewQuery.under("body", queryBody);

    const principalGroups =
      group &&
      !bootstrap &&
      // Whose groups, and the token they came with: the fact is asked as
      // the caller, whichever network answers it.
      (await groupsLookupFn({
        token: deps.forwardedToken(req),
        context: req.query.context,
      }));

    const query = {
      ...(!bootstrap && { ...formattedQueryBody }),
      ...(req.params.id && { "headers.id": req.params.id }),
      ...(bootstrap && {
        "headers.id": req.query.context[process.env.BOOTSTRAP_CONTEXT].root,
      }),
      ...(process.env.CONTEXT && {
        "headers.context": {
          root: req.query.context[process.env.CONTEXT].root,
          domain: process.env.CONTEXT,
          service: req.query.context[process.env.CONTEXT].service,
          network: req.query.context[process.env.CONTEXT].network,
        },
      }),
      ...(principalGroups && {
        "headers.groups": {
          $elemMatch: {
            $in: principalGroups,
          },
        },
      }),
    };

    const sortBody = deps.viewQuery.sort(sortFn(req.query.sort));
    let formattedSort;
    if (!bootstrap) {
      if (sortBody) formattedSort = deps.viewQuery.under("body", sortBody);
    }

    const limit =
      one || bootstrap
        ? 1
        : paginationValue(req.query.limit, defaultLimit, 1, maxLimit, "limit");
    const skip =
      one || bootstrap
        ? 0
        : paginationValue(
            req.query.skip,
            0,
            0,
            Number.MAX_SAFE_INTEGER,
            "skip",
          );

    const isCsv = req.query.download == "csv" && Boolean(formatCsv);
    if (cursor && skip > 0)
      throw deps.badRequestError.message(
        "cursor and skip cannot be used together.",
      );
    if (cursor && (text || vector))
      throw deps.badRequestError.message(
        "cursor pagination is not supported with text or vector search.",
      );
    if (cursor && cursor.s !== deps.viewQuery.sortSignature(formattedSort))
      throw deps.badRequestError.message(
        "This cursor doesn't match the current sort.",
      );

    const listRead = !one && !bootstrap && !isCsv;
    const findLimit = listRead ? limit + 1 : limit;
    const findArgs = {
      query,
      limit: findLimit,
      skip,
      ...(text && { text }),
      ...(vector && { vector }),
      ...(vectorField && { vectorField }),
      ...(cursor && { cursor }),
      ...(formattedSort && { sort: formattedSort }),
    };
    let rawResults;
    let count;
    if (!listRead || !includeCount) {
      rawResults = await findFn(findArgs);
    } else if (findAndCountFn) {
      [rawResults, count] = await findAndCountFn(findArgs);
    } else {
      rawResults = await findFn(findArgs);
      count = await countFn({
        query,
        ...(text && { text }),
        ...(vector && { vector }),
        ...(vectorField && { vectorField }),
      });
    }
    const hasMore = listRead && rawResults.length > limit;
    const results = hasMore ? rawResults.slice(0, limit) : rawResults;

    if (req.query.download == "csv" && formatCsv) {
      const fields = [
        ...(formatCsv.fieldsFn
          ? formatCsv.fieldsFn(results.map((result) => result.body))
          : formatCsv.fields),
        "id",
      ];
      const data = results.map((result) => ({
        id: result.headers.id,
        ...formatCsv.fn(result.body),
      }));

      const csv = deps.jsonToCsv({ data, fields });

      res.writeHead(200, {
        "Content-Type": "text/csv",
        "Content-Disposition": "attachment",
      });
      res.end(csv);
      return;
    }

    const updateKey =
      updateKeys &&
      req.query.query &&
      Object.keys(req.query.query).find((key) => updateKeys.includes(key));

    const updates = `https://f.updates.system.${process.env.CORE_NETWORK}/channel?name=${
      process.env.NAME
    }${process.env.CONTEXT ? `&context=${process.env.CONTEXT}` : ""}&network=${
      process.env.NETWORK
    }${
      //TODO write better tests for this.
      //If there's only one result, use it's updateKey value.
      //If there's more than one result, use the first element's value if the updateKey was queried for.
      updateKey &&
      ((results.length > 1 &&
        (req.query.query || {})[updateKey] != undefined) ||
        results.length == 1)
        ? `&key=${getValue(results[0].body, updateKey)}`
        : ""
    }${
      !process.env.CONTEXT && req.query.context && req.query.context.principal
        ? `&principal=${req.query.context.principal.root}`
        : ""
    }`;

    const formattedResults = results.map((r) => {
      const formattedTrace = [];
      for (const service in r.trace) {
        for (const domain in r.trace[service]) {
          for (const txId of r.trace[service][domain])
            if (!formattedTrace.includes(txId)) formattedTrace.push(txId);
        }
      }

      return {
        body: formatFn({
          body: r.body,
          id: r.headers.id,
          created: r.headers.created,
          modified: r.headers.modified,
        }),
        headers: {
          trace: formattedTrace,
          id: r.headers.id,
          context: r.headers.context,
          ...(r.headers.groups && { groups: r.headers.groups }),
        },
      };
    });

    if (!one && !bootstrap) {
      const url = `https://v${
        process.env.CONTEXT ? `.${process.env.CONTEXT}` : ``
      }.${process.env.NETWORK}/${process.env.NAME}`;
      const canKeyset = !text && !vector;
      const lastRaw = hasMore ? results.at(-1) : undefined;
      const nextCursor =
        hasMore && canKeyset && lastRaw
          ? deps.viewQuery.encodeCursor({
              sort: formattedSort,
              values: Object.keys(formattedSort || {}).map((path) => {
                const val = path
                  .split(".")
                  .reduce((obj, seg) => (obj == null ? undefined : obj[seg]), lastRaw);
                return val === undefined ? null : val;
              }),
              id: lastRaw.headers.id,
            })
          : undefined;
      const next = hasMore
        ? deps.urlEncodeQueryData(url, {
            ...(req.query.query && {
              query: req.query.query,
            }),
            ...(req.query.sort && {
              sort: req.query.sort,
            }),
            ...(req.query.text && { text: req.query.text }),
            ...(nextCursor ? { cursor: nextCursor } : { skip: skip + limit }),
            limit,
            ...(includeCount && { includeCount: true }),
          })
        : null;

      res.send({
        content:
          formattedResults.length == 0 && emptyFn
            ? emptyFn(queryBody)
            : formattedResults,
        updates,
        ...(next && { next }),
        ...(nextCursor && { nextCursor }),
        ...(includeCount && { count }),
      });
    } else if (formattedResults.length > 0) {
      res.send({
        content: formattedResults[0],
        updates,
      });
    } else {
      throw deps.resourceNotFoundError.message("This view wasn't found.");
    }
  };
