Establishes the claims from the key.

`@blossm/key-claims/revoked.js` is the gateway check that refuses a token holding a revoked key. Both read the key's `state` fact, which refuses a revoked key.

`@blossm/key-claims/origin.js` is the gateway check for the key a session comes from, named by a token's `context.origin`. On the core network it reads the same `state` fact. On any other network it asks `GET https://f.key.system.<CORE_NETWORK>/valid` with the caller's own token and lets the request through only on `{"valid": true}`. The contract is written out in the README of `@blossm/authorization-middleware`.
