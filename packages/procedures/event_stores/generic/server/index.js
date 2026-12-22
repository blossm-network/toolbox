import deps from "./deps.js";

export default async ({
  saveEventsFn,
  normalizeTransactionFn,
  normalizePayloadFn,
  reserveRootCountsFn,
  publishPendingFn,
  rootStreamFn,
  createTransactionFn,
  // The transaction that appends events, for an adapter whose appends need
  // another kind than its block creation. Block creation keeps the one above.
  createWriteTransactionFn = createTransactionFn,
  createReadTransactionFn,
  idempotencyConflictCheckFn,
  saveSnapshotFn,
  countFn,
  saveBlockFn,
  latestBlockFn,
  encryptFn,
  createBlockFn,
  signFn,
  blockPublisherPublicKeyFn,
  findSnapshotsFn,
  findEventsFn,
  findOneSnapshotFn,
  eventStreamFn,
  handlers,
  upcasters,
  schemaVersion,
  snapshotEvery = 0,
  clearPendingBlocksFn,
  isPublic,
  // Whether the adapter's exact-event and step routes are proven. Others refuse.
  steps,
  onShutdown,
} = {}) => {
  if (process.env.NODE_ENV != "local" && typeof publishPendingFn != "function")
    throw deps.internalServerError.message(
      "Event stores require durable publication.",
    );

  if (typeof normalizeTransactionFn != "function")
    throw deps.internalServerError.message(
      "Event stores require transaction normalization.",
    );

  const recoverPublications = async () => {
    try {
      await publishPendingFn();
    } catch (error) {
      deps.logger.error(
        "Publication recovery failed; pending work remains for retry.",
        {
          name: error?.name,
          code: error?.code,
        },
      );
    }
  };

  const onEventsCommittedFn =
    snapshotEvery > 0 && saveSnapshotFn
      ? deps.maybeWriteOperationalSnapshots({
          findOneSnapshotFn,
          eventStreamFn,
          saveSnapshotFn,
          handlers,
          ...(upcasters && { upcasters }),
          ...(schemaVersion != null && { schemaVersion }),
          snapshotEvery,
          isPublic,
          logger: deps.logger,
        })
      : undefined;

  if (process.env.NODE_ENV != "local") await recoverPublications();

  const refuse = async () => {
    throw deps.badRequestError.message(
      "This event store does not serve exact events or steps.",
    );
  };

  const serverOptions = {
    ...(onShutdown && { onShutdown }),
    ...(process.env.NODE_ENV != "local" && { checkIn: recoverPublications }),
  };

  deps
    .server(Object.keys(serverOptions).length ? serverOptions : undefined)
    .get(
      deps.aggregateStream({
        rootStreamFn,
        findOneSnapshotFn,
        eventStreamFn,
        handlers,
        ...(upcasters && { upcasters }),
        ...(schemaVersion != null && { schemaVersion }),
      }),
      {
        path: "/stream-aggregates",
      },
    )
    .get(deps.count({ countFn }), {
      path: "/count/:root",
    })
    .get(deps.rootStream({ rootStreamFn }), {
      path: "/roots",
    })
    .get(steps ? deps.getEvent({ findEventsFn }) : refuse, {
      path: "/events/:hash?",
    })
    .get(steps ? deps.readStep({ findEventsFn }) : refuse, { path: "/steps" })
    .get(
      deps.get({
        rootStreamFn,
        findSnapshotsFn,
        findOneSnapshotFn,
        eventStreamFn,
        handlers,
        ...(upcasters && { upcasters }),
        ...(schemaVersion != null && { schemaVersion }),
        ...(createReadTransactionFn && { createReadTransactionFn }),
      }),
      { path: "/:root?" },
    )
    .post(
      deps.createBlock({
        saveSnapshotFn,
        rootStreamFn,
        createTransactionFn,
        saveBlockFn,
        latestBlockFn,
        encryptFn,
        createBlockFn,
        signFn,
        blockPublisherPublicKeyFn,
        findOneSnapshotFn,
        eventStreamFn,
        handlers,
        ...(upcasters && { upcasters }),
        ...(schemaVersion != null && { schemaVersion }),
        ...(clearPendingBlocksFn && { clearPendingBlocksFn }),
        isPublic,
        publishPendingFn: recoverPublications,
      }),
      { path: "/create-block" },
    )
    .post(
      steps
        ? deps.commitStep({
            findEventsFn,
            createTransactionFn: createWriteTransactionFn,
            saveEventsFn,
            reserveRootCountsFn,
            normalizeTransactionFn,
            ...(normalizePayloadFn && { normalizePayloadFn }),
            publishPendingFn: recoverPublications,
            ...(onEventsCommittedFn && { onEventsCommittedFn }),
          })
        : refuse,
      { path: "/steps" },
    )
    .post(
      deps.post({
        normalizeTransactionFn,
        ...(normalizePayloadFn && { normalizePayloadFn }),
        saveEventsFn,
        reserveRootCountsFn,
        publishPendingFn: recoverPublications,
        createTransactionFn: createWriteTransactionFn,
        idempotencyConflictCheckFn,
        ...(steps && { findEventsFn }),
        ...(onEventsCommittedFn && { onEventsCommittedFn }),
        findOneSnapshotFn,
        eventStreamFn,
        handlers,
      }),
    )
    .listen();
};
