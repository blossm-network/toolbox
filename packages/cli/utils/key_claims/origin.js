import fact from "@blossm/fact-rpc";
import { invalidCredentials, internalServer } from "@blossm/errors";

import state from "./state.js";

// Throws unless the key a session comes from is still good. A session
// started through a node's key for another network names that key as its
// `origin`, and outlives the key unless it is asked about here.
//
// On the core network the key's state is read directly, as it is for a token
// that holds a key. Any other network cannot read it, so it asks the core
// whether the key is valid, with the caller's own token and nothing else:
// the core reads the origin out of the token it has verified, so the key's
// root is in no address, and it answers only `{ valid }`.
//
// Nothing but `valid: true` lets a request through, and only `valid: false`
// says the key is bad. Any other answer, and a failure to ask, refuse the
// request without the caller's session being taken for a bad one.
export default async ({ origin, token: { internalFn, externalFn } }) => {
  if (
    !process.env.CORE_NETWORK ||
    process.env.CORE_NETWORK == process.env.NETWORK
  )
    return state({ root: origin.root, token: internalFn });

  const { statusCode, body } =
    (await fact({
      name: "valid",
      domain: "key",
      service: "system",
      network: process.env.CORE_NETWORK,
    })
      .set({ token: { externalFn } })
      .read()) || {};

  // The answer agreed with the core, and no other: a 200 whose body holds
  // `valid`, a boolean, and nothing else.
  const agreed =
    statusCode === 200 &&
    body !== null &&
    typeof body == "object" &&
    !Array.isArray(body) &&
    Object.keys(body).length == 1 &&
    typeof body.valid == "boolean";
  if (!agreed)
    throw internalServer.message("The key's validity could not be read.");
  if (!body.valid)
    throw invalidCredentials.message("This token's key is no longer valid.");
};
