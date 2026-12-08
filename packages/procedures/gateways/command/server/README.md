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
