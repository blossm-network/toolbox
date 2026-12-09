A view store server DELETE handler.

Deletion requires an ID or a nonempty body query. Contextual stores additionally
require their configured context and include it in the persistence selector.
The Mongo adapter deletes at most one matching view, not a whole collection.

A removal names its view in the path and carries a `mark` in the query (see `@blossm/view-store-mutations`). Without an id, or without a valid mark, it is refused with 400 before the store is touched: removal by query alone is not supported, and a `query` beside the id is a condition on that view. A removal whose mark the view does not take answers `{ deletedCount: 0 }`.
