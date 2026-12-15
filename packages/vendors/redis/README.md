Redis cache interactions.

`writeObject(key, object, { seconds })` stores an object with its TTL,
`readObject(key)` reads it, and `touch(key, { seconds })` extends a live
entry's TTL without creating or reviving one. Remote values must use
Redis-compatible string/number/Buffer field representations; serialize dates
explicitly.

Without a ready Redis client, the same API uses a process-local cache with TTL
checks on access. The fallback is not shared between instances, and entries
written during an outage are not copied into Redis when it becomes ready.
A remote write is a hash write followed by its expiry, so a process stopping
between them can leave an unexpired hash.
