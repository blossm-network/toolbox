A view store server PUT handler.

The body carries a `mark` (see `@blossm/view-store-mutations`). A write without a valid one is refused with 400 before the store is touched. A write whose mark the view does not take answers 204, as a write whose query no view met does.
