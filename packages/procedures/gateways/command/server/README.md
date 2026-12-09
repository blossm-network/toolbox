A gateway server that manages command issuing access.

Before a route's handler runs, whether the gateway serves the route itself or
passes it on, the caller is named by `@blossm/caller-hmac` and the name is put
on the request as `req.callerHmac`. The caller's address is passed to neither
handler: once the name is made, `x-forwarded-for`, `forwarded` and `x-real-ip`
are taken off `req.headers` and their values emptied in `req.rawHeaders`. A
`tx.callerHmac` the caller wrote into the body is dropped after the body is
read, so `req.callerHmac` is the only name there is. The server reads the secret once, as `secretFn("caller-hmac-key")`,
when it starts, and reads `CLIENT_ADDRESS_HOPS` for how many addresses were
appended to `X-Forwarded-For`. It does not start without the secret, or when
`CLIENT_ADDRESS_HOPS` is set to anything but a positive whole number.

Multipart commands authenticate and authorize before uploads are parsed. Uploads
use memory storage with defaults of 10 MiB per file, 10 files, 100 text fields,
1 MiB per text field and 110 total parts. A command may override individual
limits with `uploadLimits`, for example `{ fileSize: 1024 * 1024, files: 1 }`.
Applications should choose limits appropriate for their service memory and
concurrency. Anonymous commands still enforce these upload limits.

## A route passed on to another network

A route is passed on when it names a `network` that is not the gateway's own
`NETWORK` and the gateway does not serve it itself (`local` with a service of
that name). On the core network, a route with `network: $core` names the
gateway's own network and is not passed on: nothing below applies there.

What is checked here before a passed-on route leaves depends on its `key` and
its `protection`:

| `key`                  | `protection`                                                   | Here                                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access` (the default) | any                                                            | As on any route. The access token is checked here before the request leaves.                                                                                           |
| another key            | `strict`, a `privileges` list, `vouched`, or a map of contexts | As on any route. The token is checked with this network's key of that name, and the route's authorization runs. A network without that key refuses every such request. |
| another key            | `none` or `context`                                            | Nothing is checked. The token is carried on as it came.                                                                                                                |

The last row is the stock `challenge.answer` of a network that is not its own
core. The core signs a challenge token with its own `jwt/challenge` key and
for itself alone, so this network has no key to check it with and is not its
audience. The gateway reads the bearer, or else the route's cookie, and sends
it on unchanged. It calls no verifier, takes no Basic credentials, and gives
the request no context and no claims: what the token says is known only to
the core's gateway, which checks it. A request with no token goes with the
node's own, as on any passed-on route. The gateway needs no `jwt/<key>` key
of its own for such a route, and no role on one.

Whatever is checked here, the request that leaves carries the caller's token
and, beside it, the node's own. A context or claims read here are never sent
to another network.
