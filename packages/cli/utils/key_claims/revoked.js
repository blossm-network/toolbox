import checkValid from "./valid.js";

// Throws if the key is revoked (locally via key.state on core, or via
// core's key.valid fact on a satellite network).
export default ({ key, token }) => checkValid({ root: key.root, token });
