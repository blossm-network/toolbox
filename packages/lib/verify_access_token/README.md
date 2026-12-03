Verifies a message signature with a public key fetched from a configured URL.

The returned function takes `{ message, signature, keyId, algorithm }`. It
requests the URL with `?version=<keyId>`, the key version the signature names,
and expects `{ "key": "<PEM public key>" }` with status 200, or status 404 for
a version that is absent or no longer enabled. It is false for a 404 and unless
the key is of `algorithm`, such as `"ML-DSA-65"`. Any other status throws, so
an outage is not mistaken for a bad signature.

Keys, and the absence of one, are cached per URL and version for five minutes
by default. `cacheMilliseconds` overrides that lifetime; zero fetches on every
verification. The shared cache retains at most 100 entries. An expired key is
refreshed before verification, and a failed refresh propagates its error
instead of accepting a stale key. Concurrent cold calls may fetch more than
once. Disabling a key version therefore revokes its tokens within the cache
lifetime.
