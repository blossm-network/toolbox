Standard middleware for the network.

```js
import expressMiddleware from "@blossm/express-middleware";

expressMiddleware(app);
```

Parses JSON bodies and cookies, and logs the last attempt of a task that fails.

### A task's last attempt

Every task queue allows 200 attempts, as `@blossm/task-queue` states. Cloud
Tasks then deletes the task and keeps no dead letters. When a request carries
the Cloud Tasks headers with `X-CloudTasks-TaskRetryCount` at 199, the 200th
attempt, and is answered with anything outside the 200s, one error is logged
when the answer has been sent:

```
cloud_task_terminal_failure {
  queue, task, retryCount, executionCount, previousResponse, retryReason,
  statusCode, method, path, operationHash, serviceName
}
```

It is logged once whether the error middleware answered or the route did. A
successful last attempt, an earlier attempt and a count that Cloud Tasks would
not have written log nothing. No body, query string, token, claims or whole
header is ever part of it.

The line means the task is gone. It makes the loss visible so that it can be
counted and alerted on; it does not make the work recoverable. An attempt
that never reaches the service, such as one that times out, appears only in
Cloud Tasks' own logs, which every queue writes in full.

The headers are trusted only because of who can call. A private service takes
no request without an invoker's identity, so only the platform's own services
could write them. A public service, which is one deployed with
`CLIENT_ADDRESS_HOPS`, takes requests from anyone and never reads them.
