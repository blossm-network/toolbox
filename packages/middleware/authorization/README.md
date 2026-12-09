Authorization middleware for the network.

On every `protection: strict` route, whatever its `privileges` (including `none`), it also refuses with a 401:

- a token whose session is terminated,
- a token whose scene is deleted,
- a token that holds a revoked key, such as a connection token opened by that key,
- a token whose session comes from a key that is no longer good: a session started through a node's key for another network names that key as `context.origin`.

Each is asked on every request and nothing is cached, so a revoke takes effect on the next request. Routes with `protection: context` or `none` skip this middleware, so they skip all four checks. A token without `origin` is asked nothing more than before.

## The key a session comes from

`originKeyCheckFn`, which the generated gateways set to `@blossm/key-claims/origin.js`, is given `context.origin` and asks in the one way its network can.

On the core network, where `NETWORK` is `CORE_NETWORK` or no core is named, it reads the key's `state` fact inside the deployment, exactly as the key check does. Any refusal or failure refuses the request.

On any other network it asks the core, once per strict request, with this contract:

```
GET https://f.key.system.<CORE_NETWORK>/valid
Authorization: Bearer <the token the request itself came with>
```

- No root, no query and no body. The core reads `context.origin` out of the token it has verified, so the key's root is in no address.
- The core's route takes the caller's token as an access token (`protection: context` or stricter). The token's audience already holds the core, as it does for the session and scene checks.
- A core that cannot check the token answers with an error, never `valid: false`. The authentication middleware sees to this for a `protection: context` route: only refused credentials go on as no caller.
- `200 {"valid": true}` lets the request through, and nothing else does.
- `200 {"valid": false}` is the one answer for a key that is revoked, unknown or otherwise no longer good. The request is refused with a 401.
- The answer is taken only as agreed: status 200 exactly, and a body that holds `valid`, a boolean, and no other key. Any other successful answer, such as a 201 or a body with more in it, is refused with a 500, and any error status or failure to reach the core is refused with that error. Neither is a 401, so a fault in between does not end the caller's session.

A gateway outside the core never reads `key.state` for an origin: it has no way to.

## Known limits

- The key check reads the key's `state` fact inside the gateway's own deployment. A gateway whose core network is another network cannot make that read, so there a request carrying a key fails. The Basic key lookup has the same limit.
