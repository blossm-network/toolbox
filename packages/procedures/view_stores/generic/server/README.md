A view store server.

Routes, all for callers inside the network:

- `GET /stream-ids` and `GET /:id?` read.
- `PUT /:id` writes a view. The body carries a `mark`, or the write is refused with 400.
- `DELETE /:id` removes a view. The query carries a `mark`, and the path its id, or the removal is refused with 400. A `query` is a condition on that view.
- `POST /replay-generation` gives a replay its generation, from the store's `generationFn`.

What a mark is, how a store orders mutations by it, and what a projection has to hold to are in `@blossm/view-store-mutations`.
