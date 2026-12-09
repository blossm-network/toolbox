// How every task queue a deployment creates retries a task that fails, and
// how much of what it does is logged. One policy for every queue, so a new
// queue cannot be given a weaker one by omission.
//
// A failed task is sent again after 10 seconds, then 20, 40 and so on,
// doubling 8 times, and from then on once an hour. It is given 200 attempts
// however long they take, which comes to about 8 days, and is then deleted.
// The wait is long enough that a task which always fails is not a hot loop.
// Every attempt is logged.
export const policy = {
  maxAttempts: 200,
  // Zero puts no limit on a task's age: only its attempts end it.
  maxRetryDuration: "0s",
  minBackoff: "10s",
  maxBackoff: "3600s",
  maxDoublings: 8,
  logSamplingRatio: "1.0",
};

// Cloud Tasks counts a task's retries from zero in the
// `X-CloudTasks-TaskRetryCount` header, so this is what the last attempt
// carries. A task that fails with it is deleted.
export const terminalRetryCount = policy.maxAttempts - 1;

// The queue a job's tasks wait in. Its deployment creates the queue under
// this name, and the job's rpc and the CLI both address it by it.
export const jobQueueName = ({ name, domain, service }) =>
  `job${service ? `-${service}` : ""}${domain ? `-${domain}` : ""}-${name}`;
