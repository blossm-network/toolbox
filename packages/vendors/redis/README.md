Redis cache interactions.

`writeObject(key, object, { seconds })` stores a JSON-serializable object with
its TTL in one command, `readObject(key)` reads it, and
`touch(key, { seconds })` extends a live entry's TTL without creating or
reviving one.

## Configuration

Two environment variables, set together or not at all:

- `REDIS_CONNECTION`: JSON `{"host": "<address or host name>", "port": <integer>, "ca": ["<PEM certificate>", ...]}`.
- `REDIS_PASSWORD`: the AUTH string, not empty.

With both, the client authenticates over TLS and verifies the server against
exactly the listed authorities and the host it connected to. With neither, the
process-local cache is used. Exactly one, or a malformed value, stops the
process at startup with a message that names the field and never its value.
There is no plaintext or unauthenticated mode.

## Outages

While Redis is not ready, or a command fails or waits more than a second for
its reply, the same API answers from a process-local cache with the same TTLs.
A failed command pauses Redis use for five seconds. The fallback is not shared
between instances, and entries written during an outage are not copied into
Redis when it returns. Cache functions do not throw for a Redis failure. Logs
say only that Redis is ready or unavailable, with the error's code or class.
