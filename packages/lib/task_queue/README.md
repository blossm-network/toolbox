The retry policy and names of the task queues a deployment creates.

```js
import { policy, terminalRetryCount, jobQueueName } from "@blossm/task-queue";
```

`policy` is the one retry and logging policy of every Cloud Tasks queue the
framework creates: `maxAttempts` 200, `maxRetryDuration` `0s`, `minBackoff`
`10s`, `maxBackoff` `3600s`, `maxDoublings` 8 and `logSamplingRatio` `1.0`. A
deployment writes it on each queue it creates and sets it again on each queue
that is already there.

`terminalRetryCount` is what Cloud Tasks sends as `X-CloudTasks-TaskRetryCount`
with a task's last attempt: one less than `maxAttempts`, since it counts from
zero. A service that fails that attempt writes a `cloud_task_terminal_failure`
log entry.

`jobQueueName({ name, domain, service })` is the name of a job's queue, for
the deployment that creates it and for whatever adds a task to it.
