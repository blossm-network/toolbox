# View-store mutations

Internal view write and removal operations shared by HTTP and transaction adapters. Callers own authentication, authorization and input validation. Writes retain the existing behavior of mapping a supplied context without requiring one; removal requires the configured context and an ID or nonempty query.

`write({ writeFn, formatFn, updateFn, updateKeys })({ id, body })` maps the update, raw body conditions, context, groups and trace into persistence arguments. `writeFn({ query, data, arrayFilters })` returns the persisted view or no result. The operation returns `{ view, keys? }`, or `undefined` when nothing matched. `formatFn` receives `{ body, id, created, modified }`; optional `updateFn` transforms the submitted update before mapping.

`remove({ removeFn })({ id, query, context })` calls `removeFn(query)` with the mapped selector and returns `{ deletedCount }` from persistence.

Mongo connection, transaction/session, index and conditional upsert policy stay in the persistence adapter. This library does not send HTTP responses: PUT maps no result to 204 and a result to 200, while DELETE sends its count with 200. Persistence and application callback errors propagate unchanged.

`formatView({ formatFn, updateKeys }, persistedView)` returns the same `{ view, keys? }` shape used by `write`, without performing persistence. Transaction notifications can reload a current view and use this shared mutation-result formatter.

## Marks

A mutation can say what it was worked out from: `mark: { network, service, domain, root, number }`, one root's events as far as the event numbered `number`. A projection sends one with every write and removal, for the aggregate it played.

A store keeps, for each row, the highest number it has taken from each root, and keeps it after the row is removed. `accepts(stored, number)` is the rule every store follows: a mutation is taken when the row has no number from that root, or one no higher. So:

- **A lower number changes nothing.** It is an older reading of the root that arrived late: a slow play, or a write a replay queued. A write is answered as one whose query no row met (`undefined`, HTTP 204), a removal with `deletedCount: 0`.
- **The same number is taken again.** What is worked out from the same events is the same, a replay has to be able to write a row again, and one play may write one row more than once.
- **A removal is kept whether or not the row is there,** so a write worked out before the removal makes no row when it arrives after it. A write with a higher number makes the row again, as a new row.
- **The number is taken with the mutation or not at all.** A write that is refused keeps no number. A write whose query no row met does: the root was read as far as that number.
- **Each root is ordered by its own numbers.** A row fed by several roots is not put in one order across them.

`write` hands `writeFn` the mark as `{ key, number }`, where `key` is `markKey` of the root, and `remove` calls `removeFn(query, { mark })`. A marked removal names its row by id. A mark that is not one is refused with 400.

**Limits.** A mutation with no mark is not ordered and changes no kept number. A projection handler has to go by the root's state for this to order its writes: what it works out from the action it is given, from a fact it reads, or from another root it replays into the write is not covered by the played root's number. What a store keeps of a removed row is never taken away, so it grows by one small record for each row ever written or removed.

