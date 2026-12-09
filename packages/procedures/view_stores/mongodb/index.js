import logger from "@blossm/logger";

import deps from "./deps.js";

let _viewStore;

const typeKey = "$type";

// What MongoDB says when a write would give two documents one id.
const duplicateKey = 11000;
// A marked mutation that an older reading made.
class Stale extends Error {}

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

  // What each row took last from each root that feeds it, kept apart from
  // the rows so that it outlasts a row's removal: an older reading that
  // arrives after a removal is known as older, and makes no row. Nothing
  // takes a document out of here.
  const marks = () => store.db.collection("view_marks");

  // A marked mutation and the taking of its mark, in one transaction: both
  // are kept or neither is. Answers `stale` where the row has a higher
  // number from the mark's root.
  const marked = async ({ id, mark, stale, fn }, tries = 5) => {
    const session = await store.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        // In one statement the number is kept where the row has none from
        // that root or one no higher (`accepts`, in
        // @blossm/view-store-mutations). Where it has a higher one the
        // statement finds no document to change, tries to make one, and is
        // refused by the id the two would share. The document stays locked
        // until the transaction ends, so marked mutations of one row are
        // one after another.
        try {
          await marks().updateOne(
            { _id: id, [`marks.${mark.key}`]: { $not: { $gt: mark.number } } },
            { $set: { [`marks.${mark.key}`]: mark.number } },
            { upsert: true, session },
          );
        } catch (error) {
          if (error.code != duplicateKey) throw error;
          throw new Stale();
        }
        result = await fn(session);
      });
      return result;
    } catch (error) {
      if (!(error instanceof Stale)) throw error;
    } finally {
      await session.endSession();
    }
    // Refused by the id: the row has a higher number, unless what refused
    // it was a document another mutation was making at that moment. What is
    // kept now says which, and then it is tried again.
    const kept = await marks().findOne({ _id: id });
    if (!deps.accepts(kept?.marks?.[mark.key], mark.number) || !tries)
      return stale;
    return marked({ id, mark, stale, fn }, tries - 1);
  };

  const writeFn = async ({ query, data, arrayFilters, mark }) => {
    const { update, upsert } = deps.writePlan({ query, data });

    const write = (session) =>
      deps.db.write({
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
          ...(session && { session }),
        },
      });

    // An older reading writes nothing, and is answered as a write whose
    // query no row met.
    return mark
      ? marked({ id: query["headers.id"], mark, stale: null, fn: write })
      : write();
  };

  // A marked removal is of the row it names, and is kept whether or not
  // the row is there: what an older reading writes afterwards makes no row.
  const removeFn = (query, { mark } = {}) =>
    mark
      ? marked({
          id: query["headers.id"],
          mark,
          stale: { deletedCount: 0 },
          fn: async (session) => {
            const { deletedCount } = await store.deleteOne(query, { session });
            return { deletedCount };
          },
        })
      : deps.db.remove({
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
