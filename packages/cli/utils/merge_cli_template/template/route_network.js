// The full name of the network a gateway route names: `$core` is the core
// network as deployed, and any other is the same environment of that network.
// A local build has no prefix, so a name there is used as written.
export default (network) =>
  network == "$core"
    ? process.env.CORE_NETWORK
    : `${process.env.ENVIRONMENT_PREFIX ?? ""}${network}`;
