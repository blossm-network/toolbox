import deps from "./deps.js";

export default ({ snapshotStore }) =>
  ({ snapshot, transaction, onConflictDoNothing = false }) =>
    deps.db.save({
      store: snapshotStore,
      data: snapshot,
      transaction,
      ...(onConflictDoNothing && { onConflictDoNothing: true }),
    });
