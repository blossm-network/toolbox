import state from "./state.js";

// Throws if the key is revoked.
export default ({ key, token: { internalFn } }) =>
  state({ root: key.root, token: internalFn });
