Opens a connection to get a token to another node.

`connectionToken({ credentialsFn })` takes a function that, given
`{ network }`, returns `{ root, secretFn }` for the key this node holds for
that network, or nothing if it holds none. `root` names the key and is asked
for on every use; `secretFn` reads its secret and is called only when a token
has to be exchanged for.

A token is cached under `_cToken.` followed by the JSON array of this network
(`process.env.NETWORK`), the network it is for and the key's root, for a week
after its last use. A token got with a key that has since been replaced is
therefore never returned for the new key. The token's own signed expiration is
still enforced on every use.
