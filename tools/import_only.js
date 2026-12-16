// The start of a module, run with `node --input-type=module -e`, that
// refuses every outbound network call, name lookups included, and counts
// each attempt. Each refusal is an error of its own, kept in `refusals`, so
// an error can be told apart from it.
export const denyNetwork = `
import assert from "node:assert/strict";
import net from "node:net";
import dgram from "node:dgram";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
let connections = 0;
const refusals = new WeakSet();
const denyNetwork = () => {
  connections++;
  const refusal = new Error("Runtime import fixtures must not access the network.");
  refusals.add(refusal);
  throw refusal;
};
net.Socket.prototype.connect = denyNetwork;
// Name lookups too, by callback, promise or a resolver of their own.
for (const api of [
  dns,
  dns.promises,
  dns.Resolver.prototype,
  dns.promises.Resolver.prototype,
])
  for (const name of Object.getOwnPropertyNames(api))
    if (/^(lookup|resolve|reverse)/.test(name) && typeof api[name] == "function")
      api[name] = denyNetwork;
dgram.Socket.prototype.send = denyNetwork;
http.request = https.request = denyNetwork;
globalThis.fetch = denyNetwork;
syncBuiltinESMExports();
`;

// Imports the file URL given as its argument, and fails unless the module
// exports something and nothing tried to connect.
export const importOnly = `${denyNetwork}
const entry = await import(process.argv[1]);
await new Promise(setImmediate);
assert(Object.keys(entry).length > 0, "The actual package entrypoint must export its API.");
assert.equal(connections, 0, "Importing the package must not initiate network activity.");
`;
