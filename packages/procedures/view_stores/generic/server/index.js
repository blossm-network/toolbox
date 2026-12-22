import deps from "./deps.js";

const defaultFormatFn = (content) => content.body;

export default async ({
  streamFn,
  findFn,
  writeFn,
  removeFn,
  generationFn,
  queryFn,
  sortFn,
  updateFn,
  formatFn = defaultFormatFn,
  formatCsv,
  emptyFn,
  countFn,
  findAndCountFn,
  groupsLookupFn,
  one,
  group,
  updateKeys,
  checkIn,
  onShutdown,
} = {}) => {
  const serverOptions = {
    ...(onShutdown && { onShutdown }),
    ...(checkIn && { checkIn }),
  };
  deps
    .server(Object.keys(serverOptions).length ? serverOptions : undefined)
    .get(deps.idStream({ streamFn, ...(queryFn && { queryFn }) }), {
      path: "/stream-ids",
    })
    .get(
      deps.get({
        findFn,
        countFn,
        ...(findAndCountFn && { findAndCountFn }),
        groupsLookupFn,
        ...(queryFn && { queryFn }),
        ...(formatCsv && { formatCsv }),
        ...(sortFn && { sortFn }),
        ...(formatFn && { formatFn }),
        ...(emptyFn && { emptyFn }),
        ...(one && { one }),
        ...(group && { group }),
        ...(updateKeys && { updateKeys }),
      }),
      {
        path: "/:id?",
      },
    )
    .put(
      deps.put(
        {
          writeFn,
          ...(updateFn && { updateFn }),
          ...(formatFn && { formatFn }),
          ...(updateKeys && { updateKeys }),
        },
        {
          path: "/:id",
        },
      ),
    )
    .delete(
      deps.del(
        { removeFn, groupsLookupFn, ...(group && { group }) },
        {
          path: "/:id?",
        },
      ),
    )
    // For the store's own projection, before a replay.
    .post(deps.replayGeneration({ generationFn }), {
      path: "/replay-generation",
    })
    .listen();
};
