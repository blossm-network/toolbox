Standard middleware for the network.

```js
import expressMiddleware from "@blossm/express-middleware";

expressMiddleware(app);
```

Parses JSON bodies and cookies, and writes a line for the last attempt of a task
that fails.

### A task's last attempt

Every task queue allows 200 attempts, as `@blossm/task-queue` states. Cloud
Tasks then deletes the task and keeps no dead letters. When a request carries
the Cloud Tasks headers with `X-CloudTasks-TaskRetryCount` at 199, the 200th
attempt, and is answered with anything outside the 200s, one line of JSON is
written to standard output when the answer has been sent:

```json
{
  "severity": "ERROR",
  "message": "cloud_task_terminal_failure",
  "queue": "view-store-team-read",
  "task": "1234",
  "retryCount": 199,
  "executionCount": "57",
  "previousResponse": "503",
  "retryReason": "HTTP response 503",
  "statusCode": 500,
  "method": "PUT",
  "route": "/:id",
  "operationHash": "hash",
  "serviceName": "us-east1-read-hash"
}
```

Cloud Run reads such a line as one structured entry, with these fields under
`jsonPayload`, in every environment a service is deployed to. It is written
directly and not through `@blossm/logger`, which writes text to the console
everywhere and a structured entry in some environments only.

It is written once whether the error middleware answered or the route did. A
successful last attempt, an earlier attempt and a count that Cloud Tasks would
not have written write nothing. A count the task did not carry is left out.

`route` is the pattern of the route that took the request, such as `/:id`,
and never the address, whose segments may be data. It is `(no route)` when
the request was refused before routing, was taken by no route, or was taken
inside a mounted router, whose prefix Express keeps only as an address. No
body, query string, token, claims or whole header is ever part of the line.

The line means a task was probably deleted. It makes the loss visible so that
it can be counted and alerted on; it does not make the work recoverable. An
attempt that never reaches the service, such as one that times out, appears
only in Cloud Tasks' own logs, which every queue writes in full.

The line is a hint and never proof. Cloud Tasks' headers are informational:
whoever may call the service can write them. A private service takes no
request without an invoker's identity, so only a holder of
`roles/run.invoker` on it can, and a public service, which is one deployed
with `CLIENT_ADDRESS_HOPS`, never reads them. Check a line against Cloud
Tasks' own `AttemptResponse` log for the same queue and task before acting on
it, and do not redrive or acknowledge anything on the line alone.
