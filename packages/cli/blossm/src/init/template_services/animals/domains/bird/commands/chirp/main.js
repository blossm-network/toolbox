/**
 
Specifies the command logic.

The docs at the bottom give in-depth info of the tools you have at your disposal.

**/

//import deps from "./deps.js";

export default async ({
  payload,
  // uncomment the stuff you need.
  root,
  // context,
  // aggregateFn,
  // commandFn,
  // queryAggregatesFn,
  // readFactFn,
  // streamFactFn,
  // countFn,
  // logEventsFn,
  generateRootFn,
}) => {
  // ** Perform a routine if needed. **

  return {
    events: [
      {
        action: "chirp",
        payload,
        // If a root was passed it, associate this event with the root.
        // Otherwise make a new one.
        root: root || generateRootFn(),
      },
    ],
  };
};

/**

The function is passed destructured arguments:

  • the `payload` param from the request (req.body.payload).

  • the `root` that is being commanded if it was passed in from the request (req.body.root).

  • the `context` and `claims` that the command is being issued with.

  • the `options` that may have been passed in if the command was being called
    internally from another command.

  • the request's `idempotency` key and `callerHmac`, if it has them.

  • an async `aggregateFn`
    that takes positional arguments:
      1. the root to aggregate.
      2. an optional object with:
        • an optional `domain` of the root being aggregated. Defaults to the current domain.
        • an optional `service` of the root being aggregated. Defaults to the current service.
        • an optional `notFoundThrows` boolean that determines whether the function throws or
          returns null if the root isn't found. Defaults to true.
    and returns:
      If found, an object with:
        • the `state` of the aggregate.
        • the `lastEventNumber` that the aggregate included.
        • the `root` of the aggregate, which will be the same as what was inputed.
        • the `service` and `network` of the aggregate.
        • the `groups` the aggregate is associated with.
      Else, a 404 or null depending of the value of the `notFoundThrows` input.

  • an async `commandFn`
    that takes destructured arguments:
      • the `name` of the command to issue.
      • the `domain` the command being issued is in.
      • an optional `service` the command being issued is in.
        Defaults to the current service.
      • an optional `network` the command being issued is in.
        Defaults to the current network.
      • the `payload` to issue the command with.
      • an optional `root` to issue the command on.
      • an optional `options` object that can be sent if the command being issued
        is within this network.
      • an optional `context` that the request should be made in.
        Defaults to the same context this command is being made in.
      • an optional `async` boolean. If true, the command is added to a task queue
        and run later, and commandFn returns once it is queued, without its answer.
        A local build (NODE_ENV local) has no queue: it runs the command and waits,
        and a failure is thrown, but the answer is still not returned.
        Otherwise commandFn waits for the command to run. Defaults to false.
      • an optional `wait` time in seconds that must pass at a minimum before
        the command is run, used only with `async: true`. Defaults to 0.
      • an optional `principal` value that's only relevant if making
        a request to a different network. If "issuer" or "user", the request carries
        the token of whoever issued this command. Any other value, such as "network",
        sends it as if it were initiated by your network. Defaults to "issuer".
    and returns:
      • Unless `async` is true, an object with the command's answer:
        its `body`, `headers` and `statusCode`.

  • an async `queryAggregatesFn`
    that takes destructured arguments:
      • the `domain` to query in.
      • an optional `service` of the domain being queried in.
        Defaults to the current service.
        The store queried is always in this network.
      • `queryPairs`, an array of { key, value } objects matched against
        the aggregate's state. Each `key` is a dotted path, and each `value`
        a string, number, boolean or null. Every pair must match.
      • an optional `context` that the request should be made in.
        Defaults to the same context this command is being made in.
    and returns:
      An array with the `root`, `service`, `network` and `state` of each
      matching aggregate, or an empty array if none match.

  • an async `countFn`
    that takes destructured arguments:
      • the `root` to get the event count of.
      • the `domain` of the root.
      • the `service` of the root.
    and returns the number of events that have been logged for inputed root.

  • an async `readFactFn`
    that takes destructured arguments:
      • the `name` of the fact being read.
      • the `domain` of the fact being read.
      • the `service` of the fact being read.
      • the `network` of the fact being read.
      • an optional `query` to be passed along to the fact.
      • an optional `root` to passed along to the fact.
      • an optional `context` that the request should be made in.
        Defaults to the same context this command is being made in.
      • an optional `principal`, as for `commandFn`. Defaults to "issuer".
    and returns:
      • An object with the fact's answer: its `body`, `headers` and `statusCode`.

  • an async `streamFactFn`
    that takes destructured arguments:
      • an async `fn` that gets called with an object as it becomes
        available through the stream.
      • the `name` of the fact being read.
      • the `domain` of the fact being read.
      • the `service` of the fact being read.
      • the `network` of the fact being read.
      • an optional `query` to be passed along to the fact.
      • an optional `root` to passed along to the fact.
      • an optional `context` that the request should be made in.
        Defaults to the same context this command is being made in.
      • an optional `principal` value that's only relevant if making
        a request to a different network. If "user", the request carries the
        token of whoever issued this command. Any other value, "issuer" among them,
        sends it as if it were initiated by your network. Defaults to "user".
    and resolves once the stream has ended.

  • an async `logEventsFn`
    that takes positional arguments:
      1. an array of events to submit now, each formatted exactly like the events
        returned by the function.
    and returns one { event, status } outcome per event, in order. A store's events
    are written before it returns when any of them has a `correctNumber`; otherwise
    they may only be queued, with the status "queued".

  • a `generateRootFn`
    that takes no arguments,
    and returns a new root to for you to associate with events.

and returns an object with:
  • an optional `events` array, submitted once the function returns. A store's events
    are written before the request is answered when any of them has a `correctNumber`
    or is `afterCommit`'s event; otherwise they may only be queued. Objects with:
     • the `action` of event being logged.
     • the `payload` being logged with the event.
     • an optional `root` the event is for. A new root is made if none is given.
     • an optional `correctNumber` to ensure the order the event is logged in.
     • an optional `domain` of the root that the event is being logged for.
       Defaults to the current domain.
     • an optional `service` of the root that the event is being logged for.
       Defaults to the current service.
  • an optional `response` object to return to the issuer, sent with an optional
    `statusCode` and `headers`.
  • optional `tokens` and `revoke` arrays, returned to the issuer as `_tokens` and `_revoke`.
  • an optional `thenFn`, run once the events are submitted, which can be before a
    queued event is written. Work that needs an event written goes in `afterCommit`.
    The README of @blossm/command-post says how both are written.

*/
