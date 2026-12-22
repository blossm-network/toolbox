import { createHash } from "node:crypto";

const DEFAULT_BATCH_SIZE = 500;
const MAX_BATCH_SIZE = 5000;
const PLAY_CONCURRENCY = 25;

const mapBounded = async (items, limit, fn) => {
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        await fn(items[index]);
      }
    },
  );
  await Promise.all(workers);
};

const continuationTaskName = ({ generation, storeIndex, cursor }) => {
  const digest = createHash("sha256")
    .update(cursor == null ? "start" : String(cursor))
    .digest("hex")
    .slice(0, 16);
  return `replay-g${generation}-s${storeIndex}-${digest}`;
};

// One replay has one generation, which the view store gives before any root
// is read, and every play the replay queues carries it. When `enqueueReplayFn`
// is provided, replay runs in bounded cursor-checkpointed chunks ordered by
// immutable root PK so arbitrarily large stores never hit the 120s HTTP timeout.
export default ({
    replayStores,
    playFn,
    rootStreamFn,
    generationFn,
    enqueueReplayFn,
    batchSize: defaultBatchSize = DEFAULT_BATCH_SIZE,
  }) =>
  async (req, res) => {
    const body = req?.body && typeof req.body == "object" ? req.body : {};
    const isContinuation = body.generation !== undefined;

    if (!enqueueReplayFn && !isContinuation) {
      const generation = await generationFn();
      await Promise.all(
        replayStores.map((store) =>
          rootStreamFn({
            domain: store.domain,
            service: store.service,
            fn: ({ root }) =>
              playFn({
                root,
                domain: store.domain,
                service: store.service,
                generation,
              }),
          }),
        ),
      );
      res.sendStatus(204);
      return;
    }

    if (!replayStores.length) {
      res.sendStatus(204);
      return;
    }

    const batchSize =
      body.batchSize !== undefined
        ? Math.min(
            MAX_BATCH_SIZE,
            Math.max(1, Number(body.batchSize) || defaultBatchSize),
          )
        : defaultBatchSize;

    const generation = isContinuation ? body.generation : await generationFn();
    const storeIndex = isContinuation ? body.storeIndex : 0;
    const cursor = isContinuation ? (body.cursor ?? null) : null;

    if (
      !Number.isSafeInteger(generation) ||
      generation < 1 ||
      !Number.isInteger(storeIndex) ||
      storeIndex < 0 ||
      storeIndex >= replayStores.length ||
      (cursor !== null && (typeof cursor != "string" || !cursor.length))
    ) {
      res.status(400).send({ message: "Invalid replay checkpoint." });
      return;
    }

    const store = replayStores[storeIndex];
    const roots = [];
    await rootStreamFn({
      domain: store.domain,
      service: store.service,
      ...(cursor !== null && { after: cursor }),
      limit: batchSize + 1,
      order: "root",
      fn: ({ root }) => {
        roots.push(root);
      },
    });

    const hasMore = roots.length > batchSize;
    const chunk = hasMore ? roots.slice(0, batchSize) : roots;

    await mapBounded(chunk, PLAY_CONCURRENCY, (root) =>
      playFn({
        root,
        domain: store.domain,
        service: store.service,
        generation,
      }),
    );

    // Enqueue the next chunk BEFORE returning 204 so the replay queue stays
    // non-empty while work remains (preserving dead_letters.mjs invariants).
    if (hasMore) {
      const nextCursor = chunk.at(-1);
      await enqueueReplayFn({
        generation,
        storeIndex,
        cursor: nextCursor,
        batchSize,
        taskName: continuationTaskName({
          generation,
          storeIndex,
          cursor: nextCursor,
        }),
      });
    } else if (storeIndex + 1 < replayStores.length) {
      const nextStoreIndex = storeIndex + 1;
      await enqueueReplayFn({
        generation,
        storeIndex: nextStoreIndex,
        cursor: null,
        batchSize,
        taskName: continuationTaskName({
          generation,
          storeIndex: nextStoreIndex,
          cursor: null,
        }),
      });
    }

    res.sendStatus(204);
  };
