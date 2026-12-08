Event store handlers that write and read the events of a named step.

A command that runs because an event was saved may be run more than once for that
event: Pub/Sub redelivers, and the request that saved the event may run the same
work itself. Each piece of that work is a step with a name. A step's events are
its own record that it ran.

`POST /steps` takes `{ consumer, rule, operation, step, eventData, tx }` and
answers `{ outcome, events }`:

- The store derives each event's key from `consumer`, `rule`, `operation`, `step`
  and the event's place in `eventData`, using `@blossm/step-key`. A key sent by the
  caller is replaced.
- The first call writes every event in one transaction and answers `committed`
  with the events as stored.
- A later call with the same events answers `duplicate` with those stored events,
  and writes nothing. So does a call that loses a race to another writer of the
  same step, or that reads the step while that writer is committing it: a step
  seen in part is read again before it is compared.
- A later call whose events differ answers 409, with the step's name as
  `info.step`, and writes nothing. Events are the
  same when their root, action, domain, service, network, version, payload,
  context, groups and any required number are the same. When they were made and
  the transaction that carried them are not compared.

`GET /steps?consumer=&rule=&operation=&step=` answers `{ events }` with what the
step wrote, in order, or an empty list.

A step writes at least one event, all to this store. Work that writes no event
cannot be a step.
