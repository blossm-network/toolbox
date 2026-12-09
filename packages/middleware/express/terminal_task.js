import { terminalRetryCount } from "@blossm/task-queue";

// Cloud Tasks deletes a task once its last attempt fails, and keeps no dead
// letters. That attempt is the one whose retry count is the last the queue
// policy allows, and any answer outside the 200s fails it. This logs that
// deletion, once, when the answer has been sent. It makes the loss visible;
// it does not make the work recoverable.
//
// The record is a hint, never proof. Cloud Tasks' headers are informational:
// whoever may call the service can write them. A private service takes no
// request without an invoker's identity, so only a holder of
// `roles/run.invoker` on it can, which keeps the internet out and nobody
// else. A public service takes requests from anyone, so there the headers are
// not read at all: CLIENT_ADDRESS_HOPS is set by the deployment on public
// services alone. Nothing should redrive or acknowledge work on this record
// alone. Check it against Cloud Tasks' own log of the attempt.
//
// Only what names the task and the route it was sent to is logged: never a
// body, a query string, a token, claims, a header whole, or the address it
// was sent to, whose segments may be data.

// What is logged in place of a route when none can be named.
export const noRoute = "(no route)";

// The pattern of the route that took the request, such as `/:id`, never the
// address. Only a route registered on the app itself is named. A request no
// route took, or one refused before routing, has none. Neither is one inside
// a mounted router named: its pattern lacks the prefix it is mounted at,
// which Express keeps only as the address it matched.
const route = (req) =>
  typeof req.route?.path == "string" &&
  req.app._router.stack.some((layer) => layer.route === req.route)
    ? req.route.path
    : noRoute;

export default (req, res, next) => {
  const header = (name) => {
    const value = req.get(`x-cloudtasks-${name}`);
    return typeof value == "string" && value != "" ? value : undefined;
  };
  const queue = header("queuename");
  const task = header("taskname");
  if (
    process.env.CLIENT_ADDRESS_HOPS === undefined &&
    queue &&
    task &&
    // Exactly as Cloud Tasks writes it. Anything else is not its count.
    header("taskretrycount") === `${terminalRetryCount}`
  )
    res.once("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 300) return;
      // One line of JSON on standard output is one structured entry in
      // Cloud Logging, in every environment a service is deployed to. The
      // shared logger is not used: it writes text to the console everywhere
      // and a second, structured entry in some environments only.
      process.stdout.write(
        `${JSON.stringify({
          severity: "ERROR",
          message: "cloud_task_terminal_failure",
          queue,
          task,
          retryCount: terminalRetryCount,
          executionCount: header("taskexecutioncount"),
          previousResponse: header("taskpreviousresponse"),
          retryReason: header("taskretryreason"),
          statusCode: res.statusCode,
          method: req.method,
          route: route(req),
          // Which deployed operation failed it. Neither is a secret: both
          // are already in the service's name and labels.
          operationHash: process.env.OPERATION_HASH,
          serviceName: process.env.SERVICE_NAME,
        })}\n`,
      );
    });
  next();
};
