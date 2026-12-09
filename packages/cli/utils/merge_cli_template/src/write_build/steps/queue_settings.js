import { policy } from "@blossm/task-queue";

// What a queue is created with, and what each deployment sets again on a
// queue that is already there: its own rate and concurrency, and the one
// retry and logging policy every queue shares.
export default ({ maxDispatchPerSecond, maxConcurrentDispatches }) => [
  `--max-dispatches-per-second=${maxDispatchPerSecond}`,
  `--max-concurrent-dispatches=${maxConcurrentDispatches}`,
  `--max-attempts=${policy.maxAttempts}`,
  `--max-retry-duration=${policy.maxRetryDuration}`,
  `--min-backoff=${policy.minBackoff}`,
  `--max-backoff=${policy.maxBackoff}`,
  `--max-doublings=${policy.maxDoublings}`,
  `--log-sampling-ratio=${policy.logSamplingRatio}`,
];
