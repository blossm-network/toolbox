//TODO better documentation
// Work a row out from `state`, the root as it stands. Each write and removal
// is sent with the number of the root's last event, and the view store takes
// nothing older than it has from that root, so a play that arrives late
// changes no row and brings none back. What is worked out from anything but
// `state` is not put in order by that.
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
