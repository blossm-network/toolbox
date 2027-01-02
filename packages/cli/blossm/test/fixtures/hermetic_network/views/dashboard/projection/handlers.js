export default {
  animals: {
    bird: ({ state, id }) => ({ id, update: { latestSound: state.sound } }),
  },
};
