import fact from "@blossm/fact-rpc";
import { invalidCredentials, internalServer } from "@blossm/errors";

import state from "./state.js";

// Shared core-vs-satellite key validity check. On the core network, read the
// key's state directly inside the deployment. On a satellite network, ask the
// core's `key.valid` fact with the caller's (or vouching network's) token.
export default async ({ root, token: { internalFn, externalFn } }) => {
  if (
    !process.env.CORE_NETWORK ||
    process.env.CORE_NETWORK == process.env.NETWORK
  )
    return state({ root, token: internalFn });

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
