import stub from "./stub.js";

// Stands in for @blossm/gcp-secret: the run's stub server holds the secrets.
export default {
  get: async (name) => (await stub("/secret/get", { name })).value,
  create: async (name, value) => {
    await stub("/secret/create", { name, value });
  },
};
