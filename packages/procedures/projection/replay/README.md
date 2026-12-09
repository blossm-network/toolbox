A projection server POST handler for replaying.

One request is one replay. It asks `generationFn` once, before any root is read, and gives every play it queues that generation: `playFn({ root, domain, service, generation })`. If no generation is given, no root is read.

A replay's generation makes what it writes outdo what the same events wrote before, and two replays settle on the later one (see `@blossm/view-store-mutations`). Replay only on the projection's active revision, after a rollout has finished and the old revision's queued work has drained.
