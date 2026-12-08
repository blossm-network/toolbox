# Command POST handler

Runs a command's `mainFn`, submits its events, awaits an optional `thenFn`, and
then assembles the HTTP response. Event submission can mean queue acceptance;
numbered events use the existing synchronous persistence path.

`thenFn` can return response contributions explicitly:

```js
return {
  events,
  response: { receipt },
  thenFn: async () => {
    const { body } = await commandFn({
      domain: "session",
      name: "upgrade",
      payload: upgrade,
    });

    return {
      response: { context: body.context },
      tokens: body._tokens,
    };
  },
};
```

| Callback field | Behavior                                                                 |
| -------------- | ------------------------------------------------------------------------ |
| `response`     | Shallow-merge keys with the main response; callback keys win collisions. |
| `headers`      | Shallow-merge keys with the main headers; callback keys win collisions.  |
| `tokens`       | Append to the main token array, preserving order and duplicates.         |
| `revoke`       | Append to the main revocation array, preserving order and duplicates.    |
| `statusCode`   | Override the main status when supplied, including status-only replies.   |

Nested response objects are replaced as complete values, not recursively merged.
Omitted or null fields leave the main values intact. Returning undefined or null
from the callback preserves the existing behavior, including an empty 204 reply.
Callbacks that already mutate the response object or token arrays still work.
When adopting returned arrays, stop appending those same values through mutation
or they will be included twice.

Other returned fields, including `events` and `thenFn`, are ignored. Submit any
additional events explicitly through the existing `logEventsFn` path. A callback
failure propagates before the success response is sent; it cannot undo events
already submitted.

The runtime still assembles `_tokens`, `_revoke`, `_id` and `_tx` under their
existing conditions after merging the application response. At the command
gateway, token cookies are set before revocations, so revocation retains priority
when both target the same cookie.

An explicit status without a response now reaches `sendStatus(statusCode)` rather
than being replaced by 204. Express supplies its usual reason text for those
statuses; 204 still has no body.

## Work after a committed event

A command that also runs for an event (see `@blossm/command-event`) can run that
work inside the request that saves the event, and answer with its result:

```js
return {
  events: [{ action: "answer", root, payload: plan, correctNumber }],
  afterCommit: { rule: "answer.challenge.core", event: 0 },
  thenFn: async ({ completion }) => ({
    response: { context: completion.payload.context },
    tokens: [await sign(completion)],
  }),
};
```

`afterCommit.rule` is the id of one of the command's rules. Nobody writes an
id: the build makes one for each action of the `events` in the command's
`blossm.yaml`, as `<action>.<domain>.<service>`.

`afterCommit.event` says which stored event to continue from:

- A number is the index of one of the returned `events`. Its store is written
  directly even when the event has no `correctNumber`, and the store answers the
  event as stored. A duplicate answers the event already stored.
- `{ hash }` or `{ root, number }` names an event already in the command's own
  store, for a request that finds the event was saved earlier and returns no new
  one. Add `domain` or `service` for another store.

The runtime then runs the declared rule for that event with the same runner its
saved notice reaches, and waits for the completion. `thenFn` receives it as
`completion`: the stored final event, the same one whoever finished the work.
Sign tokens and build the response there. Nothing `thenFn` returns is stored, so
a repeated request signs again from the same completion.

If the work fails, the request fails and the event stays saved; its notice
brings the work back until it finishes, and a repeated request picks up the
result. A command without declared rules that returns `afterCommit` fails.

`mainFn` also receives `idempotency`, the request's idempotency value when it
has one, so that a command can derive a root from it and find its own earlier
work on a retry.

## Release and adoption

Release `@blossm/command-post`, update `@blossm/command` to depend on that release,
and release the command server before rebuilding generated commands that use
returned callback fields. The current `^0.0.308` dependency does not accept
`0.0.309`; publishing only the POST package will not update existing servers.
Existing deployed binaries must be rebuilt or redeployed to gain the contract.

## Event write outcomes

`thenFn` receives `{ outcomes }`, with one `{ event, status }` per event returned
by `mainFn`, in the original input order, even across stores. `event` is the
original application descriptor, not the persisted record; a root generated by
the framework is not added to it. `logEventsFn(events)` returns the same outcome
list for that explicit submission.

```js
import { COMMITTED } from "@blossm/event-outcome-consts";

return {
  events: [answerEvent],
  thenFn: async ({ outcomes }) => {
    if (outcomes[0].status !== COMMITTED) return;
    return upgradeSession();
  },
};
```

| Status      | Meaning                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| `committed` | This submission appended the event and its store transaction completed.                              |
| `duplicate` | The store skipped this event because its key was already present, or appeared earlier in this batch. |
| `queued`    | The queue accepted this submission; persistence has not been confirmed.                              |
| `unknown`   | An older store, RPC, or custom adapter supplied no per-event outcome.                                |

The runtime requests outcomes from `addFn` with `returnOutcomes: true`. The
updated generated adapter forwards that option to event-store RPC. HTTP success
alone never becomes `committed`; callbacks requiring a fresh append must check
that status explicitly. Empty submissions yield an empty list. Existing
zero-argument callbacks continue to work and still run after duplicate success.
Returning early skips only the callback's work: it does not remove response
values, tokens or effects already produced by `mainFn`.

Duplicate retries retain successful no-op behavior, including numbered events
already found by deduplication. Concurrent requests with the same event keys that
both miss the duplicate lookup are settled by the store: one commits and the
other reports `duplicate`. A number conflict with a different write still
propagates and does not invoke `thenFn`. A failure in one store cannot undo a sibling store's
commit. Publication can also fail after a commit and before its outcome reaches
the caller. A committed outcome does not mean projections have caught up.

Outcomes do not make callbacks durable. A crash after commitment can prevent the
callback from running, and a successful duplicate retry will report `duplicate`.
Essential follow-up work needs a persisted action written in the same transaction,
a retrying worker and receiver-side idempotency. The existing
[notification outbox proposal](https://github.com/blossm-network/toolbox/pull/133)
is the owner to reuse for that separate design; it does not currently persist
arbitrary `thenFn` callbacks or recover their HTTP/token response.

Consumers import status constants from `@blossm/event-outcome-consts`; RPC delivery
constants live in `@blossm/rpc-delivery-consts`, both under `packages/consts/`.

### Outcome rollout

Publish the new `@blossm/event-outcome-consts` and
`@blossm/rpc-delivery-consts` packages first. Release the generic POST handler and rebuild the event-store servers with that
version. Release generic RPC and event-store RPC with updated dependency ranges,
and release command POST plus its command-server dependency range. Release and
rebuild the CLI-generated adapter with those clients/runtimes before adopting
outcome-sensitive callbacks. Existing package versions are unchanged in this proposal. The new constants
packages start at `0.0.1` and are not yet published.
Older stores/adapters remain usable but produce `unknown`. Keep Dia's `answerId`
until the complete path is released, deployed and its callback checks commitment.
