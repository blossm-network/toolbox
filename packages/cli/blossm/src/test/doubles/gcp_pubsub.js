// Stands in for @blossm/gcp-pubsub: topics that take anything and deliver
// nothing. A suite that needs a notice delivered posts it to the route
// itself, as Pub/Sub would push it.
export const __pubsub = {};

const nothing = async () => {};

export default {
  __pubsub,
  publish: nothing,
  subscribe: nothing,
  unsubscribe: nothing,
  create: nothing,
  del: nothing,
  exists: async () => false,
};
