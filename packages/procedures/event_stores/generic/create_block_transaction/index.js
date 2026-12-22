import deps from "./deps.js";

//TODO store the merkle proofs elsewhere for O(log(n)) verification. Not important now.
export default ({
  saveSnapshotFn,
  rootStreamFn,
  latestBlockFn,
  saveBlockFn,
  encryptFn,
  signFn,
  findOneSnapshotFn,
  eventStreamFn,
  handlers,
  upcasters,
  schemaVersion,
  clearPendingBlocksFn,
  blockPublisherPublicKeyFn,
  isPublic,
  blockLimit,
}) => async (transaction) => {
  const previousBlock = await latestBlockFn({
    ...(transaction && { transaction }),
  });

  const genesisPrevious = "~";

  if (!previousBlock) {
    const emptyMerkleRoot = await (await deps.merkleRoot([])).toString(
      "base64"
    );

    const emptyEncoding = Buffer.from(deps.encode([]));
    const emptyByteLength = Buffer.byteLength(emptyEncoding);

    const blockHeaders = {
      pHash: deps.hash(genesisPrevious).create(),
      created: deps.dateString(),
      number: 0,
      start: "2020-01-01T05:00:00.000Z",
      end: "2020-01-01T05:00:00.001Z",
      eCount: 0,
      sCount: 0,
      tCount: 0,
      eRoot: emptyMerkleRoot,
      sRoot: emptyMerkleRoot,
      tRoot: emptyMerkleRoot,
      eSize: emptyByteLength,
      sSize: emptyByteLength,
      tSize: emptyByteLength,
      network: process.env.NETWORK,
      service: process.env.SERVICE,
      domain: process.env.DOMAIN,
      key: Buffer.from(await blockPublisherPublicKeyFn()).toString("base64"),
    };

    const blockHeadersHash = deps.hash(blockHeaders).create();
    const signedBlockHeadersHash = await signFn(blockHeadersHash);

    const genesisBlock = {
      signature: signedBlockHeadersHash,
      hash: blockHeadersHash,
      headers: blockHeaders,
      events: emptyEncoding,
      snapshots: emptyEncoding,
      txs: emptyEncoding,
    };

    const savedGenesisBlock = await saveBlockFn({
      block: genesisBlock,
      ...(transaction && { transaction }),
    });

    return { block: savedGenesisBlock, full: false };
  }

  const snapshots = [];
  const allStringifiedEventPairs = [];
  const txs = {};

  const nextBlockNumber = previousBlock.headers.number + 1;

  const aggregateFn = deps.aggregate({
    findOneSnapshotFn,
    eventStreamFn,
    handlers,
    ...(upcasters && { upcasters }),
    ...(schemaVersion != null && { schemaVersion }),
  });

  // Snapshot lastEventNumber owns progress; timestamps are block metadata only.
  // ponytail: scan O(roots) metadata; use a durable pending-root queue if this dominates builds.
  const end = deps.dateString();

  let count = 0;
  let full = false;

  const increment = Math.round(blockLimit * 0.1);

  await rootStreamFn({
    unsnapshottedOnly: true,
    ...(transaction && { transaction }),
    reverse: true,
    fn: async ({ root }) => {
      if (count >= blockLimit - increment) {
        full = true;
        return;
      }

      const aggregate = await aggregateFn(root, {
        includeEvents: true,
        blockSnapshotsOnly: true,
        ...(transaction && { transaction }),
      });

      if (aggregate.events.length == 0) return;

      count++;

      const stringifiedEventPairs = [];
      await Promise.all(
        aggregate.events.map(async (e) => {
          stringifiedEventPairs.push([
            deps.hash(e.hash).create(),
            deps.cononicalString(
              isPublic
                ? e
                : {
                    ...e,
                    payload: await encryptFn(deps.cononicalString(e.payload)),
                  }
            ),
          ]);
          if (!txs[e.tx.id]) txs[e.tx.id] = [];
          txs[e.tx.id].push(e.hash);
        })
      );

      allStringifiedEventPairs.push(...stringifiedEventPairs);

      const eventsMerkleRoot = await deps.merkleRoot(stringifiedEventPairs);

      const contextHash = deps.hash(aggregate.context).create();
      const groupsHash = deps.hash(aggregate.groups).create();
      const stateHash = deps.hash(aggregate.state).create();

      const previousHash =
        aggregate.headers.snapshotHash || deps.hash(genesisPrevious).create();

      const encodedEvents = Buffer.from(deps.encode(stringifiedEventPairs));

      const nextSnapshotNumber = aggregate.headers.number == undefined
        ? 0
        : aggregate.headers.number + 1;

      const snapshotHeaders = {
        nonce: `${root}_${nextSnapshotNumber}`,
        block: nextBlockNumber,
        cHash: contextHash,
        gHash: groupsHash,
        sHash: stateHash,
        pHash: previousHash,
        created: deps.dateString(),
        number: nextSnapshotNumber,
        root,
        isPublic,
        domain: process.env.DOMAIN,
        service: process.env.SERVICE,
        network: process.env.NETWORK,
        lastEventNumber: aggregate.headers.lastEventNumber,
        eCount: stringifiedEventPairs.length,
        eRoot: eventsMerkleRoot.toString("base64"),
        eSize: Buffer.byteLength(encodedEvents),
        ...(schemaVersion != null && { schemaVersion }),
      };

      const snapshotHeadersHash = deps.hash(snapshotHeaders).create();

      const normalizedSnapshot = {
        hash: snapshotHeadersHash,
        headers: snapshotHeaders,
        context: aggregate.context,
        groups: aggregate.groups,
        state: aggregate.state,
        events: encodedEvents,
        txIds: aggregate.txIds,
      };

      const snapshot = await saveSnapshotFn({
        snapshot: normalizedSnapshot,
        ...(transaction && { transaction }),
      });

      snapshots.push({
        hash: snapshot.hash,
        headers: snapshot.headers,
        context: snapshot.context,
        state: snapshot.state,
      });
    },
    parallel: transaction ? 1 : increment,
  });

  const stringifiedSnapshotPairs = [];
  await Promise.all(
    snapshots.map(async (s) => {
      stringifiedSnapshotPairs.push([
        //The root is the key so that we can ask "does this block contain a state change for this root?".
        deps.hash(s.headers.root).create(),
        deps.cononicalString(
          isPublic
            ? s
            : {
                ...s,
                state: await encryptFn(deps.cononicalString(s.state)),
              }
        ),
      ]);
    })
  );

  const stringifiedTxPairs = [];
  for (const key in txs) {
    stringifiedTxPairs.push([
      deps.hash(key).create(),
      deps.cononicalString(txs[key]),
    ]);
  }

  const [
    snapshotsMerkleRoot,
    allEventsMerkleRoot,
    txsMerkleRoot,
  ] = await Promise.all([
    deps.merkleRoot(stringifiedSnapshotPairs),
    deps.merkleRoot(allStringifiedEventPairs),
    deps.merkleRoot(stringifiedTxPairs),
  ]);

  const encodedAllEvents = Buffer.from(deps.encode(allStringifiedEventPairs));
  const encodedSnapshots = Buffer.from(deps.encode(stringifiedSnapshotPairs));
  const encodedTxs = Buffer.from(deps.encode(stringifiedTxPairs));

  const sCount = stringifiedSnapshotPairs.length;

  const blockHeaders = {
    pHash: previousBlock.hash,
    created: deps.dateString(),
    number: previousBlock.headers.number + 1,
    start: previousBlock.headers.end,
    end,
    eCount: allStringifiedEventPairs.length,
    sCount,
    tCount: stringifiedTxPairs.length,
    eRoot: allEventsMerkleRoot.toString("base64"),
    sRoot: snapshotsMerkleRoot.toString("base64"),
    tRoot: txsMerkleRoot.toString("base64"),
    eSize: Buffer.byteLength(encodedAllEvents),
    sSize: Buffer.byteLength(encodedSnapshots),
    tSize: Buffer.byteLength(encodedTxs),
    network: process.env.NETWORK,
    service: process.env.SERVICE,
    domain: process.env.DOMAIN,
    key: Buffer.from(await blockPublisherPublicKeyFn()).toString("base64"),
  };

  const blockHeadersHash = deps.hash(blockHeaders).create();
  const signedBlockHeadersHash = await signFn(blockHeadersHash);

  const normalizedBlock = {
    signature: signedBlockHeadersHash,
    hash: blockHeadersHash,
    headers: blockHeaders,
    events: encodedAllEvents,
    snapshots: encodedSnapshots,
    txs: encodedTxs,
  };

  const block = await saveBlockFn({
    block: normalizedBlock,
    ...(transaction && { transaction }),
  });

  if (clearPendingBlocksFn && snapshots.length) {
    await clearPendingBlocksFn({
      sealed: snapshots.map((s) => ({
        root: s.headers.root,
        sealedCount: s.headers.lastEventNumber + 1,
      })),
      ...(transaction && { transaction }),
    });
  }

  return { block, full };
};

const conflictError = (cause) =>
  Object.assign(
    new Error("Another block creation committed concurrently."),
    { statusCode: 409, cause },
  );

// Three-phase block builder that keeps slow KMS encryption, Merkle hashing, and
// signing outside database transactions while preserving REPEATABLE READ
// consistency for both the snapshot read and the final optimistic commit.
export const buildBlock = ({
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
  upcasters,
  schemaVersion,
  clearPendingBlocksFn,
  blockPublisherPublicKeyFn,
  isPublic,
  blockLimit,
}) => async () => {
  const genesisPrevious = "~";

  // Phase 1: Read latest block and pending aggregates inside REPEATABLE READ.
  const { previousBlock, aggregates, end, full } = await createTransactionFn(
    async (transaction) => {
      const latest = await latestBlockFn({
        ...(transaction && { transaction }),
      });
      if (!latest)
        return { previousBlock: null, aggregates: [], end: null, full: false };

      const aggregateFn = deps.aggregate({
        findOneSnapshotFn,
        eventStreamFn,
        handlers,
        ...(upcasters && { upcasters }),
        ...(schemaVersion != null && { schemaVersion }),
      });

      const readEnd = deps.dateString();
      const increment = Math.round(blockLimit * 0.1);
      const pending = [];
      let reachedLimit = false;

      await rootStreamFn({
        unsnapshottedOnly: true,
        ...(transaction && { transaction }),
        reverse: true,
        fn: async ({ root }) => {
          if (pending.length >= blockLimit - increment) {
            reachedLimit = true;
            return;
          }
          const aggregate = await aggregateFn(root, {
            includeEvents: true,
            blockSnapshotsOnly: true,
            ...(transaction && { transaction }),
          });
          if (!aggregate || aggregate.events.length == 0) return;
          pending.push({ root, aggregate });
        },
        parallel: transaction ? 1 : increment,
      });

      return {
        previousBlock: latest,
        aggregates: pending,
        end: readEnd,
        full: reachedLimit,
      };
    },
  );

  // Phase 2: Perform KMS encryption, Merkle hashing, and signing outside DB tx.
  let preparedSnapshots = [];
  let preparedBlock;

  if (!previousBlock) {
    const emptyMerkleRoot = (await deps.merkleRoot([])).toString("base64");
    const emptyEncoding = Buffer.from(deps.encode([]));
    const emptyByteLength = Buffer.byteLength(emptyEncoding);

    const blockHeaders = {
      pHash: deps.hash(genesisPrevious).create(),
      created: deps.dateString(),
      number: 0,
      start: "2020-01-01T05:00:00.000Z",
      end: "2020-01-01T05:00:00.001Z",
      eCount: 0,
      sCount: 0,
      tCount: 0,
      eRoot: emptyMerkleRoot,
      sRoot: emptyMerkleRoot,
      tRoot: emptyMerkleRoot,
      eSize: emptyByteLength,
      sSize: emptyByteLength,
      tSize: emptyByteLength,
      network: process.env.NETWORK,
      service: process.env.SERVICE,
      domain: process.env.DOMAIN,
      key: Buffer.from(await blockPublisherPublicKeyFn()).toString("base64"),
    };

    const blockHeadersHash = deps.hash(blockHeaders).create();
    const signedBlockHeadersHash = await signFn(blockHeadersHash);

    preparedBlock = {
      signature: signedBlockHeadersHash,
      hash: blockHeadersHash,
      headers: blockHeaders,
      events: emptyEncoding,
      snapshots: emptyEncoding,
      txs: emptyEncoding,
    };
  } else {
    const nextBlockNumber = previousBlock.headers.number + 1;
    const allStringifiedEventPairs = [];
    const txs = {};
    const snapshotSummaries = [];

    for (const { root, aggregate } of aggregates) {
      const stringifiedEventPairs = [];
      await Promise.all(
        aggregate.events.map(async (e) => {
          stringifiedEventPairs.push([
            deps.hash(e.hash).create(),
            deps.cononicalString(
              isPublic
                ? e
                : {
                    ...e,
                    payload: await encryptFn(deps.cononicalString(e.payload)),
                  },
            ),
          ]);
          if (e.tx?.id) {
            if (!txs[e.tx.id]) txs[e.tx.id] = [];
            txs[e.tx.id].push(e.hash);
          }
        }),
      );

      allStringifiedEventPairs.push(...stringifiedEventPairs);
      const eventsMerkleRoot = await deps.merkleRoot(stringifiedEventPairs);
      const contextHash = deps.hash(aggregate.context).create();
      const groupsHash = deps.hash(aggregate.groups).create();
      const stateHash = deps.hash(aggregate.state).create();
      const previousHash =
        aggregate.headers.snapshotHash || deps.hash(genesisPrevious).create();
      const encodedEvents = Buffer.from(deps.encode(stringifiedEventPairs));
      const nextSnapshotNumber =
        aggregate.headers.number == undefined
          ? 0
          : aggregate.headers.number + 1;

      const snapshotHeaders = {
        nonce: `${root}_${nextSnapshotNumber}`,
        block: nextBlockNumber,
        cHash: contextHash,
        gHash: groupsHash,
        sHash: stateHash,
        pHash: previousHash,
        created: deps.dateString(),
        number: nextSnapshotNumber,
        root,
        isPublic,
        domain: process.env.DOMAIN,
        service: process.env.SERVICE,
        network: process.env.NETWORK,
        lastEventNumber: aggregate.headers.lastEventNumber,
        eCount: stringifiedEventPairs.length,
        eRoot: eventsMerkleRoot.toString("base64"),
        eSize: Buffer.byteLength(encodedEvents),
        ...(schemaVersion != null && { schemaVersion }),
      };

      const snapshotHeadersHash = deps.hash(snapshotHeaders).create();
      const normalizedSnapshot = {
        hash: snapshotHeadersHash,
        headers: snapshotHeaders,
        context: aggregate.context,
        groups: aggregate.groups,
        state: aggregate.state,
        events: encodedEvents,
        txIds: aggregate.txIds,
      };
      preparedSnapshots.push(normalizedSnapshot);
      snapshotSummaries.push({
        hash: normalizedSnapshot.hash,
        headers: normalizedSnapshot.headers,
        context: normalizedSnapshot.context,
        state: normalizedSnapshot.state,
      });
    }

    const stringifiedSnapshotPairs = [];
    await Promise.all(
      snapshotSummaries.map(async (s) => {
        stringifiedSnapshotPairs.push([
          deps.hash(s.headers.root).create(),
          deps.cononicalString(
            isPublic
              ? s
              : {
                  ...s,
                  state: await encryptFn(deps.cononicalString(s.state)),
                },
          ),
        ]);
      }),
    );

    const stringifiedTxPairs = [];
    for (const key in txs) {
      stringifiedTxPairs.push([
        deps.hash(key).create(),
        deps.cononicalString(txs[key]),
      ]);
    }

    const [snapshotsMerkleRoot, allEventsMerkleRoot, txsMerkleRoot] =
      await Promise.all([
        deps.merkleRoot(stringifiedSnapshotPairs),
        deps.merkleRoot(allStringifiedEventPairs),
        deps.merkleRoot(stringifiedTxPairs),
      ]);

    const encodedAllEvents = Buffer.from(deps.encode(allStringifiedEventPairs));
    const encodedSnapshots = Buffer.from(deps.encode(stringifiedSnapshotPairs));
    const encodedTxs = Buffer.from(deps.encode(stringifiedTxPairs));

    const blockHeaders = {
      pHash: previousBlock.hash,
      created: deps.dateString(),
      number: nextBlockNumber,
      start: previousBlock.headers.end,
      end,
      eCount: allStringifiedEventPairs.length,
      sCount: stringifiedSnapshotPairs.length,
      tCount: stringifiedTxPairs.length,
      eRoot: allEventsMerkleRoot.toString("base64"),
      sRoot: snapshotsMerkleRoot.toString("base64"),
      tRoot: txsMerkleRoot.toString("base64"),
      eSize: Buffer.byteLength(encodedAllEvents),
      sSize: Buffer.byteLength(encodedSnapshots),
      tSize: Buffer.byteLength(encodedTxs),
      network: process.env.NETWORK,
      service: process.env.SERVICE,
      domain: process.env.DOMAIN,
      key: Buffer.from(await blockPublisherPublicKeyFn()).toString("base64"),
    };

    const blockHeadersHash = deps.hash(blockHeaders).create();
    const signedBlockHeadersHash = await signFn(blockHeadersHash);

    preparedBlock = {
      signature: signedBlockHeadersHash,
      hash: blockHeadersHash,
      headers: blockHeaders,
      events: encodedAllEvents,
      snapshots: encodedSnapshots,
      txs: encodedTxs,
    };
  }

  // Phase 3: Re-verify chain tip and commit snapshots + block inside REPEATABLE READ.
  try {
    const savedBlock = await createTransactionFn(async (transaction) => {
      const current = await latestBlockFn({
        ...(transaction && { transaction }),
      });
      if ((current?.hash ?? null) !== (previousBlock?.hash ?? null))
        throw conflictError();

      for (const normalizedSnapshot of preparedSnapshots) {
        await saveSnapshotFn({
          snapshot: normalizedSnapshot,
          ...(transaction && { transaction }),
        });
      }

      const block = await saveBlockFn({
        block: preparedBlock,
        ...(transaction && { transaction }),
      });

      if (clearPendingBlocksFn && preparedSnapshots.length) {
        await clearPendingBlocksFn({
          sealed: preparedSnapshots.map((s) => ({
            root: s.headers.root,
            sealedCount: s.headers.lastEventNumber + 1,
          })),
          ...(transaction && { transaction }),
        });
      }

      return block;
    });

    return { block: savedBlock, full };
  } catch (error) {
    if (error?.code === "23505" || error?.code === 11000)
      throw conflictError(error);
    throw error;
  }
};

const isSyntheticRoot = (root) =>
  typeof root == "string" &&
  (root.startsWith("_step:") || root.startsWith("_wait:"));

// Writes fast intraday operational snapshots whenever a root crosses a
// `snapshotEvery` boundary, keeping reads O(snapshotEvery) without waiting for
// daily block sealing. Best-effort: never fails a committed event write.
export const maybeWriteOperationalSnapshots = ({
  findOneSnapshotFn,
  eventStreamFn,
  saveSnapshotFn,
  handlers,
  upcasters,
  schemaVersion = 1,
  snapshotEvery = 0,
  isPublic = false,
  logger,
}) => {
  if (!snapshotEvery || snapshotEvery <= 0 || !saveSnapshotFn) return;
  const aggregateFn = deps.aggregate({
    findOneSnapshotFn,
    eventStreamFn,
    handlers,
    ...(upcasters && { upcasters }),
    schemaVersion,
  });

  return async (savedEvents) => {
    if (!Array.isArray(savedEvents) || !savedEvents.length) return;
    const ranges = new Map();
    for (const event of savedEvents) {
      const root = event?.headers?.root;
      const num = event?.headers?.number;
      if (!root || isSyntheticRoot(root) || typeof num != "number") continue;
      const existing = ranges.get(root);
      if (!existing) ranges.set(root, { min: num, max: num });
      else {
        if (num < existing.min) existing.min = num;
        if (num > existing.max) existing.max = num;
      }
    }

    for (const [root, { min, max }] of ranges.entries()) {
      if (
        Math.floor((max + 1) / snapshotEvery) <= Math.floor(min / snapshotEvery)
      )
        continue;
      try {
        const aggregate = await aggregateFn(root);
        if (!aggregate || aggregate.headers.lastEventNumber == undefined)
          continue;
        const lastEventNumber = aggregate.headers.lastEventNumber;
        const snapshotHeaders = {
          nonce: `${root}_op_${lastEventNumber}`,
          kind: "operational",
          number: lastEventNumber,
          lastEventNumber,
          schemaVersion,
          created: deps.dateString(),
          root,
          isPublic,
          domain: process.env.DOMAIN,
          service: process.env.SERVICE,
          network: process.env.NETWORK,
        };
        const snapshot = {
          hash: deps.hash(snapshotHeaders).create(),
          headers: snapshotHeaders,
          context: aggregate.context,
          groups: aggregate.groups,
          state: aggregate.state,
          events: Buffer.alloc(0),
          txIds: aggregate.txIds,
        };
        await saveSnapshotFn({ snapshot, onConflictDoNothing: true });
      } catch (error) {
        logger?.error?.("Operational snapshot write failed.", {
          root,
          name: error?.name,
          code: error?.code,
        });
      }
    }
  };
};
