A projection server POST handler for playing a root.

- A Pub/Sub notice of an event (`body.message`) is played at generation `0`, whatever the notice holds.
- A play without a notice is a replay's. Its body carries the replay's `generation`, a whole number above zero, or the play is refused with 400 before the root is read.

`mainFn` is given `{ aggregate, generation, push, aggregateFn, readFactFn }`, and `action` where there was a notice. The action is for the projection's own use (whether to push an update): a handler works a view out from the aggregate's state and is not to be given it.
