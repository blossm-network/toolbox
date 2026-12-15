Redis cache interactions.

`writeObject(key, object, { seconds, use })` stores a JSON-serializable record
(never a list, a number, text or null) with its TTL in one command, `readObject(key, { use })` reads it, and
`touch(key, { seconds, use })` extends a live entry's TTL without creating or
reviving one.

`use` is required and says what the cache is being used for. It is one of two
fixed words, `connection-token` or `permissions`, written as a literal by the
caller and never made from a key or a request. The operations are counted
under it (see [Efficiency](#efficiency)).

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
- A `use` other than `connection-token` or `permissions`, or none, throws a
  `TypeError` to the caller, with or without Redis. Nothing is sent, cached or
  counted, and the message does not repeat the value given.
- The summary line never changes or fails a cache result: if it cannot be
  written, it is dropped.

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

## Efficiency

Redis is off unless both variables are set. This section says what the code
proves a cache hit skips, what Redis can add to that, what it costs, and what
only a deployed measurement can show.

### What a hit skips

**Connection token** (`connection-token`). Every use reads the key root and
the secret's name from the environment, hit or miss. A miss then reads the
node-key secret from Secret Manager and performs one `connection/open` command
exchange. A hit skips both.

- Without Redis, each process repeats that work after a cold start, when the
  entry is absent, when the key changes, and when the token's signed expiry
  has passed.
- With Redis, a successful entry can be shared by all six consumer kinds that
  have the same source network, target network, key root and Redis instance.
- Each lookup costs one `GET`. A hit also costs one `EXPIRE`. A miss followed
  by a successful exchange costs one `SET` with `EX`.

**Permissions** (`permissions`). A miss performs one listing of the roles
bucket, one object download for each roles file, one principal `roles` fact,
and one `permissions` fact for each role that is not a default role. A hit
skips all of them.

- Without Redis, the five-minute result is local to each gateway instance.
- With Redis, it can be shared across command, fact and view gateway instances
  for the same principal and context key.
- Each lookup costs one `GET`. A miss followed by a successful lookup costs
  one `SET` with `EX`.
- A fact call to another network may separately use the connection-token
  cache.

Sharing is therefore expected to reduce how often this work is repeated across
instances and cold starts. How much is not known until it is measured.

### Limits

- Lookups that miss at the same time may each do the work. Redis can share a
  result once it is stored; it does not make the work happen once.
- Entries written locally during an outage stay in that process and are not
  copied into Redis after it recovers.
- Redis does not make a permission change take effect sooner. A permissions
  result stays valid for 300 seconds and nothing invalidates it. Redis shares
  that result across instances; it does not refresh it, and a revoked
  permission can still be honoured for up to five minutes, exactly as without
  Redis.

### Cost

- **Redis off:** process-local memory only. No Redis command is sent, no
  client is created, and there is no standing Redis resource.
- **Redis on:** one TLS and AUTH connection for each instance, the commands
  listed above, a continuously billed Basic tier 1 GiB Redis instance, and two
  Secret Manager secret versions with their accesses. The instance has no
  persistence and no high availability.

Prices change, so none are given here. See the provider's current pricing for
[Memorystore for Redis](https://cloud.google.com/memorystore/docs/redis/pricing)
and [Secret Manager](https://cloud.google.com/secret-manager/pricing).

### The summary line

Each process counts its cache operations for each use and writes them as one
line of JSON on standard output, which is one structured log entry in every
deployed environment:

```text
{"severity":"INFO","message":"redis_cache_summary","mode":"local","cadenceSeconds":300,"uses":{"connection-token":{"hits":0,"misses":1,"writes":0,"touches":0,"fallbacks":0,"refusals":0},"permissions":{"hits":0,"misses":0,"writes":0,"touches":0,"fallbacks":0,"refusals":0}}}
```

- `mode` is `redis` when Redis is configured and `local` when it is not. It is
  what was selected, not whether a connection is ready just now.
- `hits` and `misses` are the results of cache reads.
- `writes` and `touches` are the write and touch operations attempted.
- `fallbacks` are operations answered by the local cache because configured
  Redis was unavailable. Selected local mode is never a fallback.
- `refusals` are key commands Redis rejected and cached values that were not
  valid. An operation Redis refuses is counted as attempted too.
- Both uses are always present. The line carries counts only: no key, value,
  token, endpoint, address, certificate, password, principal, context or
  network name.

A line is written after the first cache operation completed in a process, and
then by the first operation that completes at least five minutes after the
preceding line. Counts start again from zero after each line, so the first
line holds one operation. There is no timer and no shutdown hook: an idle
instance writes nothing, an instance frozen between requests writes on its
next request, and an instance that shuts down loses the counts since its last
line.

With Redis off the overhead is two small counter records in memory, integer
increments, one clock check for each cache operation, and at most one line for
each active instance every five minutes, plus the first-use line. There is no
timer, socket or network call.

**The counts are directional.** They are evidence, from one instance, that
work was skipped. They are not complete accounting:

- Counts since an instance's last line are lost when it is frozen for good or
  terminated, so lines do not add up to total request volume.
- A hit is counted where the cached value is read. A connection token read
  after its signed expiry is a hit here, and the caller still exchanges for a
  new one, which shows as a write without a miss.
- Lookups that miss at the same time each count a miss and each do the work,
  so the lines do not prove the work was done once across instances.
- The lines say nothing about latency or billing.

### What needs a deployed measurement

Latency improvement, hit rate, the reduction in provider calls under real
traffic, the savings across instances, and actual billing are not shown by the
code or its tests. Each needs a before and after measurement on a deployed
system. Any number published about them must say "measured" and name the
project, revision, traffic window, instance count and whether Redis was on.
The summary lines support that measurement and do not replace it.
