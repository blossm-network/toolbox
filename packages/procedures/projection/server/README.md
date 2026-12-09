A projection server.

`POST /` plays a root (`@blossm/projection-play`) and `POST /replay` starts a replay (`@blossm/projection-replay`). `generationFn` is how a replay gets its generation from the projection's view store.

What a projection's handlers have to hold to, so that the view store can put their writes in order, is in `@blossm/view-store-mutations`: one root's state alone, an id for every operation, one operation for each id in a play, no order for facts and other roots, and rollout before replay.
