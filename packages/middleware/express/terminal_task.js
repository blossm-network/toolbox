import { terminalRetryCount } from "@blossm/task-queue";

import deps from "./deps.js";

// Cloud Tasks deletes a task once its last attempt fails, and keeps no dead
// letters. That attempt is the one whose retry count is the last the queue
// policy allows, and any answer outside the 200s fails it. This logs that
// deletion, once, when the answer has been sent. It makes the loss visible;
// it does not make the work recoverable.
//
// Only what names the task and where it went is logged: never a body, a
// query string, a token, claims or any header whole.
//
// The headers are Cloud Tasks' only when the caller is known. A private
// service takes no request without an invoker's identity, so nothing but the
// platform's own services can write them. A public service takes requests
// from anyone, so there they prove nothing and are not read:
// CLIENT_ADDRESS_HOPS is set by the deployment on public services alone.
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
  ) {
    const { method, path } = req;
    res.once("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 300) return;
      deps.logger.error("cloud_task_terminal_failure", {
        queue,
        task,
        retryCount: terminalRetryCount,
        executionCount: header("taskexecutioncount"),
        previousResponse: header("taskpreviousresponse"),
        retryReason: header("taskretryreason"),
        statusCode: res.statusCode,
        method,
        path,
        // Which deployed operation failed it. Neither is a secret.
        operationHash: process.env.OPERATION_HASH,
        serviceName: process.env.SERVICE_NAME,
      });
    });
  }
  next();
};
