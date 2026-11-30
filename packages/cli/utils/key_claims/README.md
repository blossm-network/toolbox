Establishes the claims from the key.

`@blossm/key-claims/revoked.js` is the gateway check that refuses a token holding a revoked key. Both read the key's `state` fact, which refuses a revoked key.
