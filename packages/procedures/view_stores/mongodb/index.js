import logger from "@blossm/logger";

import deps from "./deps.js";

let _viewStore;

const typeKey = "$type";

export function __resetStoresForTest() {
  _viewStore = undefined;
}

const viewStore = async ({ schema, indexes, secretFn }) => {
  if (_viewStore != undefined) {
    logger.info("Thank you existing database.");
    return _viewStore;
  }

  const formattedSchema = deps.formatSchema(schema, typeKey);

  _viewStore = await deps.db.store({
    name: "views",
    schema: deps.viewRow({
      body: formattedSchema,
      typeKey,
      uuid: deps.uuid,
      dateString: deps.dateString,
    }),
    indexes,
    typeKey,
    connection: {
      protocol: process.env.MONGODB_PROTOCOL,
      user: process.env.MONGODB_USER,
      password:
        process.env.NODE_ENV == "local"
          ? process.env.MONGODB_USER_PASSWORD
          : await secretFn("mongodb-view-store"),
      host: process.env.MONGODB_HOST,
      database: process.env.MONGODB_DATABASE,
      parameters: { authSource: "admin", retryWrites: true, w: "majority" },
      autoIndex: true,
    },
  });
  return _viewStore;
};

export default async ({
  schema,
  indexes,
  sorts,
  secretFn,
  queryFn,
  formatCsv,
  sortFn,
  updateFn,
  formatFn,
  emptyFn,
  groupsLookupFn,
  one,
  group,
  updateKeys,
} = {}) => {
  const { indexes: allIndexes, partial: partialWordTextIndexes } =
    deps.viewIndexes({ indexes, sorts, context: process.env.CONTEXT });

  const store = await viewStore({
    schema,
    indexes: allIndexes,
    secretFn,
  });

  const searchQuery = (query, text) => {
    const textIdUuid = deps.uuidValidator(text);
    const partialText = text && text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!text) return query;
    const search = {
      $or: [
        { $text: { $search: textIdUuid ? `"${text}"` : text } },
        ...(!textIdUuid
          ? partialWordTextIndexes.map((index) => ({
              [index]: { $regex: partialText, $options: "i" },
            }))
          : []),
      ],
    };
    // Beside the query's own $or, when it has one, not over it.
    return "$or" in query ? { $and: [query, search] } : { ...query, ...search };
  };

  const streamFn = async ({ query, text, sort, select, parallel, fn }) => {
    const cursor = text
      ? deps.db
          .aggregate({
            store,
            query: searchQuery(query, text),
            ...((select || text) && {
              select: {
                ...select,
                ...(select &&
                  partialWordTextIndexes.reduce((result, index) => {
                    result[index] = 1;
                    return result;
                  }, {})),
                ...(!select && {
                  body: 1,
                  headers: 1,
                  trace: 1,
                }),
                score: { $meta: "textScore" },
              },
            }),
            sort: {
              score: { $meta: "textScore" },
              ...sort,
            },
          })
          .cursor()
      : deps.db
          .find({
            store,
            query,
            ...(sort && { sort }),
            ...(select && { select }),
            options: {
              lean: true,
            },
          })
          .cursor();

    return await cursor.eachAsync(fn, { parallel });
  };

  const findFn = ({ query, text, limit, select, skip, sort }) => {
    return text
      ? deps.db.aggregate({
          store,
          query: searchQuery(query, text),
          select: {
            ...select,
            ...(select &&
              partialWordTextIndexes.reduce((result, index) => {
                result[index] = 1;
                return result;
              }, {})),
            ...(!select && {
              body: 1,
              headers: 1,
              trace: 1,
            }),
            score: { $meta: "textScore" },
          },
          sort: {
            score: { $meta: "textScore" },
            ...sort,
          },
          ...(limit && { limit }),
          ...(skip && { skip }),
        })
      : deps.db.find({
          store,
          query,
          ...(select && { select }),
          ...(limit && { limit }),
          ...(skip && { skip }),
          ...(sort && { sort }),
          options: {
            lean: true,
          },
        });
  };

  const countFn = async ({ query, text }) => {
    return await deps.db.count({
      store,
      query: searchQuery(query, text),
    });
  };

  const writeFn = async ({ query, data, arrayFilters }) => {
    const { update, upsert } = deps.writePlan({ query, data });

    return await deps.db.write({
      store,
      query,
      update,
      options: {
        lean: true,
        omitUndefined: true,
        upsert,
        returnDocument: "after",
        runValidators: true,
        setDefaultsOnInsert: true,
        ...(arrayFilters && { arrayFilters }),
      },
    });
  };

  const removeFn = (query) =>
    deps.db.remove({
      store,
      query,
    });

  deps.viewStore({
    streamFn,
    findFn,
    writeFn,
    removeFn,
    countFn,
    groupsLookupFn,
    ...(queryFn && { queryFn }),
    ...(formatCsv && { formatCsv }),
    ...(sortFn && { sortFn }),
    ...(updateFn && { updateFn }),
    ...(formatFn && { formatFn }),
    ...(emptyFn && { emptyFn }),
    ...(one && { one }),
    ...(group && { group }),
    ...(updateKeys && { updateKeys }),
  });
};
