Authorization middleware for the network.

On every `protection: strict` route, whatever its `privileges` (including `none`), it also refuses with a 401:

- a token whose session is terminated,
- a token whose scene is deleted,
- a token that holds a revoked key, such as a connection token opened by that key.

Each is asked on every request and nothing is cached, so a revoke takes effect on the next request. Routes with `protection: context` or `none` skip this middleware, so they skip all three checks.

## Known limits

- The key check reads the key's `state` fact inside the gateway's own deployment. A gateway whose core network is another network cannot make that read, so there a request carrying a key fails. The Basic key lookup has the same limit.
