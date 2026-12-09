//TODO better documentation
// A handler works its view out from `state`, the root as it stands, and
// from nothing else. It is not told which event was played: every play that
// reads the same events is to work out the same view, removal included.
//
// - Name each view by its `id`. A `query` beside an id is a condition on
//   that view. A query with no id is refused.
// - One operation for each view. Two for one id in a play are refused: put
//   both changes in one update.
// - `readFactFn` and `replay` are there, and what they read is not put in
//   order: for a view that is always right, keep what it needs in this
//   root's own state, or let the other root write the fields it owns.
// - After changing a handler, let the new projection take over and the old
//   one's work drain, then replay.
export default {
  animals: {
    bird: ({ state, id }) => {
      console.log({ state, id });
      return {
        id,
        // query: {
        //   "some-domain": {
        //     service: "some-service",
        //     network: "some-network",
        //   },
        // },
        update: {
          latestSound:
            state.volume < 4 ? state.sound : `${state.sound.toUpperCase()}!`,
        },
      };
    },
  },
};
