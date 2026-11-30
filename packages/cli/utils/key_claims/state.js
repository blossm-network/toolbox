import fact from "@blossm/fact-rpc";

// Reads a key's state. The fact refuses a revoked key.
export default ({ root, query, token }) =>
  fact({
    name: "state",
    domain: "key",
    service: "system",
    ...(process.env.CORE_NETWORK && { network: process.env.CORE_NETWORK }),
  })
    .set({ token: { internalFn: token } })
    .read({ root, ...(query && { query }) });
