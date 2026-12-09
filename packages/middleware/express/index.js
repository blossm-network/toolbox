import deps from "./deps.js";
import terminalTask from "./terminal_task.js";

export default (app) => {
  // First, so that a request refused by anything after it is seen too.
  app.use(terminalTask);
  app.use(deps.jsonBodyParser());
  app.use(deps.cookieParser());
};
