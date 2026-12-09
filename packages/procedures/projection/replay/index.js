// One replay has one generation, which the view store gives before any root
// is read, and every play the replay queues carries it. What a replay
// writes outdoes what the same events wrote before, and is outdone by any
// later event and any later replay.
export default ({ replayStores, playFn, rootStreamFn, generationFn }) =>
  async (_, res) => {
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
  };
