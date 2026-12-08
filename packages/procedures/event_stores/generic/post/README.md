An event store server POST handler.

Set `returnOutcomes: true` in the POST body to receive HTTP 200 with
`{ outcomes: ["committed", "duplicate", ...] }`, one status per input entry in
input order. `committed` is returned only after the store transaction and the
existing publication step succeed; `duplicate` means the entry was filtered by
the existing durable/in-batch idempotency checks. A skipped entry does not check
its supplied event number. Without the option, successful requests retain
HTTP 204.

Two requests with the same events can both miss the idempotency check; one
writes and the other's transaction fails with 412. The handler then repeats the
check. If every submitted event's key is now stored, the request is answered as
a duplicate, with the stored events when `returnEvents` is set. If any is not
stored (a different write took the number, or only part of the batch is stored),
the 412 is passed on and nothing is written. The 412 for a wrong event number
carries `info.expected`, the number the request required, and `info.actual`, the
number the event would have been given.

Outcomes describe this submission, not historical callback execution or a saved
command response. Commit can precede a publication/HTTP failure; ordinary
outcomes do not close that recovery window or provide cross-store atomicity.

Import the shared outcome values from `@blossm/event-outcome-consts` rather than
spelling their wire values in application code.
