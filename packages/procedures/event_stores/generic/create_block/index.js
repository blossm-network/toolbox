import deps from "./deps.js";

const blockLimit = 100;

export const maybeWriteOperationalSnapshots = (...args) =>
  deps.maybeWriteOperationalSnapshots(...args);

export default ({
  saveSnapshotFn,
  rootStreamFn,
  latestBlockFn,
  saveBlockFn,
  createTransactionFn,
  encryptFn,
  signFn,
  blockPublisherPublicKeyFn,
  findOneSnapshotFn,
  eventStreamFn,
  handlers,
  upcasters,
  schemaVersion,
  clearPendingBlocksFn,
  createBlockFn,
  isPublic,
  publishPendingFn,
}) => async (_, res) => {
  const { block, full } = await deps.buildBlock({
    saveSnapshotFn,
    rootStreamFn,
    latestBlockFn,
    saveBlockFn,
    createTransactionFn,
    encryptFn,
    signFn,
    findOneSnapshotFn,
    eventStreamFn,
    handlers,
    ...(upcasters && { upcasters }),
    ...(schemaVersion != null && { schemaVersion }),
    ...(clearPendingBlocksFn && { clearPendingBlocksFn }),
    blockPublisherPublicKeyFn,
    isPublic,
    blockLimit,
  })();

  //Create another block if the one just created was full.
  if (full) await createBlockFn();

  if (process.env.NODE_ENV != "local") await publishPendingFn();

  res.send(block);
};
