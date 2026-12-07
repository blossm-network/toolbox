# Command work run because an event was saved

A command can do work because an event was stored: send the email for an issued
challenge, finish the sign-in for an accepted answer. That work is asked for more
than once. Pub/Sub delivers a saved event's notice at least once, and the request
that saved the event may run the same work itself so that it can answer with the
result. This package runs it so that asking twice, or twice at once, has one
effect.

It has two parts, both used by `@blossm/command`:

- `run({ mainFn, rules, readStepFn, commitStepFn, ... })` gives
  `runEvent({ rule, event })`, which answers the stored event that records the
  work's completion.
- The default export is the handler for `POST /_events/:rule`, the route a
  notice is pushed to. It reads the exact event the notice names from its event
  store and calls `runEvent`.

Declaring rules in `blossm.yaml`, and the subscription that delivers to the
route, are the generator's and arrive separately. The event stores must be
PostgreSQL.

## Writing a command that runs for an event

The command's `mainFn` is the one entry point. Called for an event it receives
`operation` and no `payload`:

```js
export default async ({ operation, payload, logEventsFn, commandFn }) => {
  if (!operation) return request(payload);

  // operation: { id, rule, source }. `source` is the whole stored event, and
  // `id` is its hash.
  const { source } = operation;

  await logEventsFn(
    [
      {
        action: "upgrade",
        domain: "session",
        root: source.payload.session,
        correctNumber: 3,
      },
    ],
    { step: "session-upgrade" },
  );
  await commandFn({
    name: "send",
    domain: "email",
    payload: {},
    step: "notify",
  });

  return {
    events: [{ action: "complete", root: source.headers.root, payload: {} }],
  };
};
```

The rules:

- **Every write is a named step.** `logEventsFn(events, { step })` writes its
  events to one event store in one transaction and answers them as stored. The
  store keeps a step once: run again with the same events it answers what it
  stored the first time, and with different events it refuses with 409.
- **A step's events are the same on every run.** Take roots, ids, times and
  payloads from `source`, or derive them from `operation.id`. Each event names
  its `root`; there is no `generateRootFn` here. A value that differs between
  runs turns a retry into a 409.
- **A step name is used once**, and `complete` is taken.
- **Another command is a step too:** `commandFn({ ..., step })`. It is sent
  directly, never queued, with an idempotency value made from the step, the same
  on every run. Whether a second send has a second effect is for that command to
  ensure.
- **Finish by returning one event in the command's own domain and service.** It
  is written as the step `complete`, and it is the record that the work is done.
  Put references in it, never tokens, codes, addresses or secrets. Anything else
  `mainFn` returns for an event (`response`, `tokens`, `thenFn`) is dropped.
- **Nothing here is ordered.** Events of one root can arrive in any order and
  more than once. If the work needs something else to have happened first, check
  for it and throw; the notice is sent again.
- **Every run makes the same plan.** Whenever `mainFn` is rerun for the same `operation.id`, it must reproduce the same named-step plan and destination for each step (`domain`/`service` for events and `name`/`domain`/`service` for child commands), deriving every retry-sensitive step name, destination, root, ID, timestamp, payload, and command input from `operation.source` or deterministically from `operation.id`.
  The runner cannot enforce this: a step under another name, or sent to another
  store, is a new step there and is written again. Test it with
  `@blossm/command-event/rerun.js`, which runs the work, forces `mainFn` to run
  again, and fails if any store holds more events than before.
- **Do not write an event that the command's own rule runs for.** It would start
  the work again for that event, without end. The runner refuses such an event,
  in a step or as the final one, before anything is written.

What the runner does around `mainFn`:

1. It reads the `complete` step. If it is stored, that event is the answer and
   `mainFn` is not called.
2. It calls `mainFn`. A run that stops partway leaves its finished steps stored;
   the next run finds them and carries on.
3. It writes the returned event as `complete`, reads it back, and answers it.
   Only a stored completion counts: a write that was queued, or that came back
   without its events, fails the run.

`context` and `claims` come from the source event (`source.context`,
`source.tx.claims`). There is no user token, whichever way the work was started,
so that both ways behave the same.

## What the route answers

| Answer     | When                                                                                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 204        | The completion is stored.                                                                                                                                                                                              |
| 400 or 409 | It can never succeed: not a notice, a rule that isn't declared, a notice that isn't for the rule, an event that isn't stored or isn't the one named, a 400 or 409 from the work, a step asked to write something else. |
| 503        | Anything else, including a stale event number (412). The notice is sent again.                                                                                                                                         |

Each failure is logged with `rule`, `eventHash`, `operationId` and `terminal`,
and with the error's type and codes, never its message.

## Running it from the request

A request that saves the event can run the work at once and answer with its
result; see "Work after a committed event" in `@blossm/command-post`. It calls
the same `runEvent`, so the request and the notice race safely and whichever is
second finds the work done.
