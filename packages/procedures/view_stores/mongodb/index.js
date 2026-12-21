import logger from "@blossm/logger";

import deps from "./deps.js";

let _viewStore;

const typeKey = "$type";

// What MongoDB says when a write would give two documents one id, and
// when a collection that is to be made is already there.
const duplicateKey = 11000;
const namespaceExists = 48;
// A mutation that an older reading made.
class Stale extends Error {}
// The document, among the marks, that counts the replays. A row's marks are
// under its id, a string, so no row's can be under this.
const replays = { replay: "generation" };

export function __resetStoresForTest() {
  _viewStore = undefined;
}

const viewStore = async ({ schema, indexes, secretFn }) => {
  if (_viewStore != undefined) {
    logger.info("Thank you existing database.");
    return _viewStore;
  }

  const formattedSchema = deps.formatSchema(schema, typeKey);

  const store = await deps.db.store({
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
  // The marks' collection is made here, before any route is served: a
  // transaction that spans shards can't make one, and a mutation's first
  // statement would otherwise have to. The store is kept only once it is
  // there, so a start that failed is tried whole again.
  try {
    await store.db.createCollection("view_marks", {
      writeConcern: { w: "majority" },
    });
  } catch (error) {
    // Another instance made it first.
    if (error.code != namespaceExists) throw error;
  }
  _viewStore = store;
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

  // The greatest mark each row took from each root that feeds it, as
  // `{ _id: id, marks: { key: { number, generation } } }`, kept apart from
  // the rows so that it outlasts a row's removal: an older reading that
  // arrives after a removal is known as older, and makes no row. Nothing
  // takes a document out of here.
  const marks = () => store.db.collection("view_marks");

  class Noop extends Error {}

  // A mutation and the taking of its mark, in one transaction: both are
  // kept or neither is. Answers `stale` where the row has, from the mark's
  // root, that mark or a greater one, or when a conditional write/removal
  // matches no row and aborts via Noop.
  const marked = async ({ id, mark, stale, fn }, tries = 5) => {
    const kept = `marks.${mark.key}`;
    const session = await store.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        try {
          await marks().updateOne(
            {
              _id: id,
              $or: [
                { [kept]: { $exists: false } },
                { [`${kept}.number`]: { $lt: mark.number } },
                {
                  [`${kept}.number`]: mark.number,
                  [`${kept}.generation`]: { $lt: mark.generation },
                },
              ],
            },
            {
              $set: {
                [kept]: { number: mark.number, generation: mark.generation },
              },
            },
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
      if (error instanceof Noop) return stale;
      if (!(error instanceof Stale)) throw error;
    } finally {
      await session.endSession();
    }
    // Refused by the id: the row has that mark or a greater one, unless
    // what refused it was a document another mutation was making at that
    // moment. What is kept now says which, and then it is tried again. Only
    // a mark that is kept says the mutation is older: where the tries run
    // out the mutation was not made, and its sender is to send it again.
    const found = await marks().findOne({ _id: id });
    if (!deps.accepts(found?.marks?.[mark.key], mark)) return stale;
    if (!tries) throw new Error("The row's mark could not be taken.");
    return marked({ id, mark, stale, fn }, tries - 1);
  };

  // An older reading writes nothing, and is answered as a write whose
  // query no row met.
  const writeFn = async ({ query, data, arrayFilters, mark }) => {
    const { update, upsert } = deps.writePlan({ query, data });

    return marked({
      id: query["headers.id"],
      mark,
      stale: null,
      fn: async (session) => {
        const written = await deps.db.write({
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
            session,
          },
        });
        if (!written && !upsert) throw new Noop();
        return written;
      },
    });
  };

  // The row a removal names, where it meets the removal's query. An
  // unconditional removal of an absent row keeps its tombstone mark; a
  // conditional removal (or cross-context mismatch) that matches no row rolls
  // back its mark so retries can apply once conditions hold.
  const removeFn = (query, { mark }) =>
    marked({
      id: query["headers.id"],
      mark,
      stale: { deletedCount: 0 },
      fn: async (session) => {
        const { deletedCount } = await store.deleteOne(query, { session });
        if (deletedCount === 0) {
          if (deps.conditions(query)) throw new Noop();
          if ("headers.context" in query) {
            const existing = await store.findOne(
              { "headers.id": query["headers.id"] },
              { _id: 1, session },
            );
            if (existing) throw new Noop();
          }
        }
        return { deletedCount };
      },
    });

  // A replay's generation: a whole number above zero, higher than any this
  // store gave before. One document among the marks counts them, added to
  // in one statement and kept by a majority before it is answered, so two
  // asked at once get two numbers and no clock is read.
  const generationFn = async (tries = 5) => {
    try {
      const counted = await marks().findOneAndUpdate(
        { _id: replays },
        { $inc: { generation: 1 } },
        {
          upsert: true,
          returnDocument: "after",
          writeConcern: { w: "majority" },
        },
      );
      return counted.generation;
    } catch (error) {
      // Two asked for the first one at once, and one made the document.
      if (error.code != duplicateKey || !tries) throw error;
      return generationFn(tries - 1);
    }
  };

  deps.viewStore({
    streamFn,
    findFn,
    writeFn,
    removeFn,
    generationFn: () => generationFn(),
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
