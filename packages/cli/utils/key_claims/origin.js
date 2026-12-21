import checkValid from "./valid.js";

// Throws unless the key a session comes from is still good.
export default ({ origin, token }) => checkValid({ root: origin.root, token });
