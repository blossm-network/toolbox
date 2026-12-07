import deps from "./deps.js";

export default async ({
  saveEventsFn,
  normalizeTransactionFn,
  normalizePayloadFn,
  reserveRootCountsFn,
  publishPendingFn,
  rootStreamFn,
  createTransactionFn,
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
  isPublic,
  // Whether the adapter's exact-event and step routes are proven. Others refuse.
  steps,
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

  if (process.env.NODE_ENV != "local") await recoverPublications();

  const refuse = async () => {
    throw deps.badRequestError.message(
      "This event store does not serve exact events or steps.",
    );
  };

  deps
    .server()
    .get(
      deps.aggregateStream({
        rootStreamFn,
        findOneSnapshotFn,
        eventStreamFn,
        handlers,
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
        isPublic,
        publishPendingFn: recoverPublications,
      }),
      { path: "/create-block" },
    )
    .post(
      steps
        ? deps.commitStep({
            findEventsFn,
            createTransactionFn,
            saveEventsFn,
            reserveRootCountsFn,
            normalizeTransactionFn,
            ...(normalizePayloadFn && { normalizePayloadFn }),
            publishPendingFn: recoverPublications,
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
        createTransactionFn,
        idempotencyConflictCheckFn,
        ...(steps && { findEventsFn }),
        findOneSnapshotFn,
        eventStreamFn,
        handlers,
      }),
    )
    .listen();
};
