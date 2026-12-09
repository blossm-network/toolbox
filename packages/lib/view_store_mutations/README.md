# View-store mutations

Internal view write and removal operations shared by HTTP and transaction adapters. Callers own authentication, authorization and input validation. Writes retain the existing behavior of mapping a supplied context without requiring one; removal requires the configured context and the row's ID. Every write and removal requires a mark, below.

`write({ writeFn, formatFn, updateFn, updateKeys })({ id, body })` maps the update, raw body conditions, context, groups and trace into persistence arguments. `writeFn({ query, data, arrayFilters, mark })` returns the persisted view or no result. The operation returns `{ view, keys? }`, or `undefined` when nothing matched. `formatFn` receives `{ body, id, created, modified }`; optional `updateFn` transforms the submitted update before mapping.

`remove({ removeFn })({ id, query, context, mark })` calls `removeFn(query, { mark })` with the mapped selector and returns `{ deletedCount }` from persistence. A removal names its row: `id` is required, and a `query` beside it is a condition on that row. Removal by query alone is refused with 400.

Mongo connection, transaction/session, index and conditional upsert policy stay in the persistence adapter. This library does not send HTTP responses: PUT maps no result to 204 and a result to 200, while DELETE sends its count with 200. Persistence and application callback errors propagate unchanged.

`formatView({ formatFn, updateKeys }, persistedView)` returns the same `{ view, keys? }` shape used by `write`, without performing persistence. Transaction notifications can reload a current view and use this shared mutation-result formatter.

## Marks

Every write and every removal says what it was worked out from: `mark: { network, service, domain, root, number, generation }`.

- `network`, `service`, `domain` and `root` name the **source**: the one root whose aggregate was played.
- `number` is that aggregate's `lastEventNumber` when it was read.
- `generation` is `0` for a play that an event's notice started. A replay asks the target view store for one generation before it reads any root (`POST /replay-generation`), a whole number above zero and higher than any that store gave before, and every play the replay queues carries it. No clock is read.

A mutation without a valid mark is refused with 400 before the store is touched. No store has an unmarked path.

### The rule

For each row id and each source, a store keeps the greatest mark it has taken. `accepts(stored, sent)` is the one rule every store follows: a mutation is taken when the row has no mark from that source, or

```
sent.number > stored.number ||
(sent.number == stored.number && sent.generation > stored.generation)
```

Strictly greater, the number first. The mark and the mutation are kept together or not at all. The mark stays when the row is removed, and nothing removes a mark in normal operation.

What that settles:

- **An earlier event changes nothing.** It is an older reading of the root that arrived late: a slow play, or a write a replay queued. A write is answered as one whose query no row met (`undefined`, HTTP 204), a removal with `deletedCount: 0`.
- **The same mark is not taken twice.** A notice delivered twice writes once. A write and a removal worked out from the same events by two different revisions of a handler can't undo each other: the first one taken stays.
- **A replay outdoes what the same events wrote before,** by its generation, so it can put back a row that is missing or replace what an older handler wrote. An old revision's write that was already queued at that event can't undo the replay.
- **Two replays settle on the later one,** whichever's tasks arrive first, and whatever the clocks of the machines that started them say.
- **A later event outdoes any replay of an earlier one,** also when the replay's task arrives last.
- **A removal is kept whether or not the row is there,** so a write worked out before the removal makes no row when it arrives after it. A later mark makes the row again, as a new row.
- **A mutation whose query the row did not meet still takes its mark:** the root was read as far as that event. A mutation that is refused (a cast, a unique index) takes none.
- **Each source is ordered by itself.** A row fed by several roots has no order across them.

`write` hands `writeFn` the mark as `{ key, number, generation }`, where `key` is `markKey` of the source, and `remove` hands it to `removeFn` as `{ mark }`.

### What a projection has to hold to

- **One root, and its state alone.** For each source and each row id, the whole mutation, removal included, is to be a function of the source root's state and of handler code that does not change under it. Notices may arrive in any order: each play reads the whole aggregate. Two plays that read the same events have to work out the same mutation, because only one of them is taken. A handler that goes by the action it was played for cannot hold to this, and generated handlers are not given the action.
- **An id for every operation, and one operation for each id in a play.** An operation named by a query alone is refused: which rows a query finds depends on what the store holds when it is asked, and a row a later play no longer finds gets no later mark. Two operations for one id in one play carry one mark, so one would be dropped: they are refused, and are not merged.
- **Facts and other roots are not ordered.** A mutation carries the played root's mark and no other. Where a handler reads a fact, or replays another root into its result, two results at the same mark of the played root may differ, and whichever is taken first stays until a replay with a later generation works it out again. For a row that is always right, copy what it depends on into the owning root's state, or let the other root write the fields it owns under its own mark. Roots may each write fields of their own on one row, as long as none removes and remakes the row: there is still no order across them and no one composed row is promised.
- **Roll out, drain, then replay.** The number is compared before the generation. An old revision of a handler that is still running, sees the root move on and writes at the next event outdoes a new revision's replay of the event before: it is newer state, by older code. An old revision that starts a replay after the new one gets the later generation. So after a handler changes, let the new revision take all traffic and the old one's queued work drain, and only then replay, on the active revision.
- **Bringing marks to stores that run without them.** Publish every package. Deploy the new projections against the stores as they are, which take a marked write as any other, and do not replay. Let every old projection revision stop and the unmarked writes it queued drain. Deploy the stores that require a mark, and let them start. Then replay, on the active revision only. Stores deployed before the projections refuse the old revisions' writes with 400 until those are gone.

### Operating on what is kept

- **Rows lost, marks kept:** start a replay. Its generation is later than every mark, so each row is written again.
- **Event streams reset to lower numbers:** stop and drain everything that writes to the view store, and drop the marks with the rows (the whole view schema in PostgreSQL, both collections in MongoDB). With the marks left in place the reset history is refused, as it is meant to be: its numbers are lower.
- **Marks dropped while old tasks are still queued:** those tasks write again. Drain first.
- **Growth:** one small record for each row id ever written or removed, holding one mark for each source that fed it. A removed row's record stays.
