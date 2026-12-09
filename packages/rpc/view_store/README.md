Interact with a view store.

- `read`, `idStream`: reads.
- `update({ id, update, query, groups, trace, arrayFilters, mark })` and `delete(id, { query, mark })`: every write and removal carries a `mark`, `{ network, service, domain, root, number, generation }`, and a removal names its view by id. The view store refuses either without one. See `@blossm/view-store-mutations`.
- `replayGeneration()`: asks the view store for a replay's generation and answers `{ body: { generation } }`. A replay asks once, before it reads any root. It is never queued.
