const rule = "answer.challenge.core";

// Signed tokens and the like would be made here, from the stored completion.
const thenFn = ({ completion }) => ({
  response: { completion: completion.hash },
});

export default async ({
  operation,
  payload,
  root,
  aggregateFn,
  logEventsFn,
}) => {
  // Run because an answer was saved. Everything written is taken from that
  // event, so running again writes the same.
  if (operation) {
    const { source } = operation;
    await logEventsFn(
      [
        {
          action: "note",
          root: `${source.headers.root}-note`,
          payload: { answer: operation.id },
        },
      ],
      { step: "note" },
    );
    return {
      events: [
        {
          action: "complete",
          root: source.headers.root,
          payload: { answer: operation.id },
        },
      ],
    };
  }

  // A repeated request finds its answer saved and carries on from it.
  const saved = await aggregateFn(root, { notFoundThrows: false });
  return saved
    ? { afterCommit: { rule, event: { root, number: 0 } }, thenFn }
    : {
        events: [{ action: "answer", root, payload, correctNumber: 0 }],
        afterCommit: { rule, event: 0 },
        thenFn,
      };
};
