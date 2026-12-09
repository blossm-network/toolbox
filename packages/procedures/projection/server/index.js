import deps from "./deps.js";

export default async ({
  replayStores,
  mainFn,
  rootStreamFn,
  playFn,
  generationFn,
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
