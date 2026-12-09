A view store server POST handler that gives a replay its generation.

`POST /replay-generation` answers `{ generation }`: a whole number above zero, higher than any this view store gave before. A projection's replay asks once, before it reads any root, and marks every write and removal of that replay with the answer (see `@blossm/view-store-mutations`). The store's `generationFn` allocates it in the database, so two replays started at once, from anywhere, get different numbers and no clock is read.

The route is for the view store's own projection. It is not to be reachable from outside: whoever holds a generation can write over what the same events wrote before.
