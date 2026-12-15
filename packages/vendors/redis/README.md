Redis cache interactions.

`writeObject(key, object, { seconds })` stores a JSON-serializable object with
its TTL in one command, `readObject(key)` reads it, and
`touch(key, { seconds })` extends a live entry's TTL without creating or
reviving one.

## Configuration

Two environment variables, set together or not at all:

- `REDIS_CONNECTION`: JSON `{"host": "<address or host name>", "port": <integer>, "ca": ["<PEM certificate>", ...]}`. The host is an IP literal or a DNS name; each `ca` entry is one or more complete PEM certificates and nothing else.
- `REDIS_PASSWORD`: the AUTH string, not empty.

With both, the client authenticates over TLS and verifies the server against
exactly the listed authorities and the host it connected to. With neither, the
process-local cache is used. Exactly one, or a malformed value, stops the
process at startup with a message that names the field and never its value.
There is no plaintext or unauthenticated mode.

## Outages

While no connection is ready, the same API answers from a process-local cache
with the same TTLs. A connection is retired, never reused, when it fails, is
not ready (TCP, TLS and AUTH together) within five seconds, or leaves a reply
unanswered for a second, so nothing sent on it can run later. A new one is
tried after a wait that doubles from half a second up to thirty seconds, and
starts over only once a command has worked on a new connection. The
fallback is not shared between instances, and entries written during an outage
are not copied into Redis when it returns. Logs say only that Redis is ready,
unavailable or refused a command, with the error's code or class.

## Errors

- A Redis outage never throws: the local cache answers.
- An error reply about the server or the session (`NOAUTH`, `WRONGPASS`,
  `NOPERM`, `LOADING`, `READONLY`, `MASTERDOWN`, `CLUSTERDOWN`, `MISCONF`,
  `OOM`, `NOREPLICAS`)
  counts as the connection failing.
- Any other error reply from Redis, or a stored value this cache did not
  write, is about one key. The connection stays, a read is a miss, a write or touch is
  skipped, and nothing is cached locally for that key.
- A value that is not JSON-serializable, or a TTL that is not a positive
  integer, throws a `TypeError` to the caller, with or without Redis.

## Known limits

While a server refuses writes but answers reads, a successful read starts the
reconnect wait over, so the client may reconnect every half second for as long
as the condition lasts. That is load only: results stay correct through the
local cache.

A value cached locally because Redis was unavailable or refused the write is
not looked at once a connection is ready again: the read then returns what
Redis holds, which is a miss or the value stored before the failure. Callers
must therefore write only what they would accept losing to an older entry that
is still within its TTL, and put in the key whatever else decides whether a
value is still good. Both callers do. A permission lookup writes only after a
miss, so an older entry is at most five minutes old, the staleness the cache
already allows. A connection token's key names the node key it was got with,
so an older entry is a token for the same key: either still good, or past its
signed expiry, which the caller refuses and replaces with an extra exchange.
