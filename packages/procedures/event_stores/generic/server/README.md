An event store server.

## Durable publication contract

Every non-local adapter must provide `publishPendingFn`. Server composition rejects
an absent or nonfunction hook before constructing routes or listening. The generic
POST and block handlers use this required hook after their transactions commit;
there is no direct-publication fallback. Explicit local mode skips publication.

The adapter must persist pending notifications in the same database transaction
as newly accepted events. Use `@blossm/event-store-create-publication` to prepare
the shared notification format. A failed transaction must leave neither events nor
notices. Remove pending work only after publication acknowledges it; failures must
leave notices available to subsequent event or recurring block requests.

A hook's presence cannot prove atomic storage. Each adapter must verify rollback,
duplicate retry recovery and acknowledgment-before-delete against its database.
Delivery is at least once, and applications must handle duplicate notifications.
Recurring recovery calls remain required; no background worker is added.

Custom adapters that previously supplied only `publishFn` must implement this
contract before adopting this framework version. Do not substitute a no-op hook
or wrap direct publication without transactional persistence.

At startup, the non-local server awaits one recovery batch before listening.
A failed attempt is logged and startup continues with notices retained for later
POST/block recovery. Startup does not drain until empty or add a retry timer.
The adapter must await/return server composition so its startup promise includes
this recovery attempt. Explicit local mode skips startup publication as before.

The server supplies the same best-effort recovery function to startup, POST and
block routes. Once an event/block transaction commits, a failed publication
attempt is logged and cannot change its successful response. Transaction
failures still propagate. An adapter may pass `createWriteTransactionFn` for
POST and step commits; without it they use `createTransactionFn`, as block
creation always does. Raw adapter dispatchers continue rejecting failures
so callers inspecting delivery directly can observe them. Published notices
include the stable event `hash` for subscriber deduplication across redelivery.

## Exact events and steps

An adapter that passes `steps: true` also serves:

- `GET /events/:hash` and `GET /events?root=&number=`: one event exactly as
  stored (`@blossm/event-store-get-event`).
- `POST /steps` and `GET /steps`: the events of a named step, written once
  (`@blossm/event-store-commit-step`).
- `returnEvents` on the event POST: `{ outcomes, events }`, each event as
  stored, the one already stored for a duplicate.

These let a command run because an event was saved, once however often it is
asked (`@blossm/command-event`). They rest on the adapter keeping an event's
idempotency key unique, writing a step's events and counts in one transaction,
and letting a writer that lost a race read the winner's events. Pass
`steps: true` only for an adapter with tests of exactly that against its
database. Without it the three routes answer 400. PostgreSQL passes it; MongoDB
does not.

## Transaction normalization contract

Adapters provide `normalizeTransactionFn(tx)`, returning the representation their
persistence layer will store and rejecting invalid metadata. It runs once per
append before counter reservations and hashing, including local execution.
Mongo reuses its event model schema for this operation. A noncasting adapter can
validate and return the same object; it must still preserve that representation
through readback. Server composition rejects a missing normalizer before serving.

## Payload normalization hook

Adapters may also provide `normalizePayloadFn(payload)`. It is optional; without
it the submitted payload is hashed and passed to `saveEventsFn` unchanged, which
is the Mongo adapter's existing behavior. When supplied, the server passes it
through POST to the append transaction, where each payload is normalized before
counters are reserved and before `headers.pHash` is computed. The adapter must
then persist exactly the payload it is given; it must not cast or rehash again.
The hook is called again on each transaction retry, so it must be deterministic
and free of external side effects. It receives its own copy of the JSON payload
per call; see the append transaction's README for the full contract.
