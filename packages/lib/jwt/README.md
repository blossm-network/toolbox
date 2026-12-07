Creates, decodes and verifies Blossm tokens. `decode` returns `{ headers, claims }`
and does not establish authenticity. `validate` verifies the signature, configured
algorithm, audience and time bounds before returning claims. Tokens must have
exactly three nonempty, canonical base64url segments; malformed encoding is
rejected before calling the verifier.

The existing wire format uses ISO date strings for exp, nbf and iat, with
`expiresIn` and `activeIn` expressed in milliseconds. Validation requires a
parseable string exp, accepts an optional parseable string nbf, and rejects at
the exact expiration instant. Missing or malformed expiry is rejected. Numeric
JWT dates are not accepted as legacy dates. Audience arrays are currently encoded
as a comma-separated string. This is a Blossm format rather than complete JOSE
interoperability. `create` takes either `expiresIn` or `expiresAt`, never
both. `expiresAt` is an ISO date string written to exp unchanged, with no clock
read, so a token made from another, with `expiresAt: claims.exp`, cannot
outlive it however long signing takes. Any change to standard JWT representation must update
issuance, authentication, cache readers and cookie expiry together.

Tokens are signed with ML-DSA-65, the NIST post-quantum signature (FIPS 204);
`src/algorithm.js` is the one place that names it. The header carries `alg`
and `kid`, the version of the key that signed. `create` takes that version as
`keyId` beside `signFn`. `validate` reads `alg` and `kid` from the header
before anything is verified, rejects any other algorithm, then calls
`verifyFn({ message, signature, keyId, algorithm })`, which must be false
unless the signature verifies against that key version and the key is of that
algorithm. A signature is about 3.3 KB, so a token is larger than one browser
cookie can hold.
