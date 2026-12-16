// The start of a module, run with `node --input-type=module -e`, that
// refuses every outbound network call and counts each attempt.
export const denyNetwork = `
import assert from "node:assert/strict";
import net from "node:net";
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
let connections = 0;
const denyNetwork = () => {
  connections++;
  throw new Error("Runtime import fixtures must not access the network.");
};
net.Socket.prototype.connect = denyNetwork;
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
