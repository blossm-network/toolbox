The key of an event written by a named step of an event-driven operation.

```js
import stepKey from "@blossm/step-key";

stepKey({ consumer, rule, operation, step, ordinal: 0 });
```

`consumer` names the command doing the work, `rule` the declaration that made it
run, `operation` the hash of the event it runs for, and `step` the name the
command gave this piece of work. `ordinal` is the event's place within the step.
The same five values always give the same key, which an event store keeps unique,
so a step that is run again finds what it wrote the first time.

Without an `ordinal` the key names the step itself.
