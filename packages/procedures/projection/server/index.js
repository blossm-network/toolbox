import deps from "./deps.js";

export default async ({
  replayStores,
  mainFn,
  rootStreamFn,
  playFn,
  generationFn,
  enqueueReplayFn,
  batchSize,
  aggregateFn,
  readFactFn,
  mutedEvents,
} = {}) => {
  deps
    .server()
    .post(
      deps.replay({
        replayStores,
        playFn,
        rootStreamFn,
        generationFn,
        ...(enqueueReplayFn && { enqueueReplayFn }),
        ...(batchSize != undefined && { batchSize }),
      }),
      { path: "/replay" },
    )
    .post(
      deps.play({
        mainFn,
        aggregateFn,
        readFactFn,
        mutedEvents,
      }),
    )
    .listen();
};
