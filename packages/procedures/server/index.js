import "localenv";
import logger from "@blossm/logger";

import deps from "./deps.js";
import { mountSpecAndMcp } from "./src/mcp.js";

const SHUTDOWN_TIMEOUT_MS = 8_000;
const drainHooks = new Set();
const shutdownHooks = new Set();

export const onDrain = (fn) => {
  if (typeof fn !== "function") return () => {};
  drainHooks.add(fn);
  return () => drainHooks.delete(fn);
};

export const onShutdown = (fn) => {
  if (typeof fn !== "function") return () => {};
  shutdownHooks.add(fn);
  return () => shutdownHooks.delete(fn);
};

export default ({
  prehook,
  posthook,
  onDrain: serverDrain,
  onShutdown: serverShutdown,
  checkIn,
  spec,
} = {}) => {
  const mcpRoutes = new Map();
  const app = deps.express();
  app.disable?.("x-powered-by");
  app.use?.((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (
      process.env.NODE_ENV !== "local" ||
      req.secure ||
      req.headers?.["x-forwarded-proto"] === "https"
    ) {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    next();
  });
  if (prehook) prehook(app);
  deps.expressMiddleware(app);

  app.get(
    "/_check-in",
    deps.asyncHandler(async (req, res) => {
      if (checkIn) await checkIn(req);
      res.send("ok");
    }),
  );

  const listen = ({ port } = {}) => {
    port = port || process.env.PORT || 3000;
    if (spec) {
      mountSpecAndMcp({
        app,
        spec,
        routes: mcpRoutes,
        asyncHandler: deps.asyncHandler,
      });
    }
    if (posthook) posthook(app);
    app.use(deps.errorMiddleware);
    logger.info("Starting server.", { port });
    const httpServer = app.listen(port);
    logger.info("Thank you server.", { port });

    if (httpServer && typeof httpServer.close === "function") {
      let shuttingDown = false;
      const runShutdown = async (signal) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info("Shutting down server.", { signal });
        const timer = setTimeout(() => {
          httpServer.closeAllConnections?.();
          process.exit(1);
        }, SHUTDOWN_TIMEOUT_MS).unref();
        try {
          const drains = [
            ...(typeof serverDrain === "function" ? [serverDrain] : []),
            ...drainHooks,
          ];
          if (drains.length) {
            const drainResults = await Promise.allSettled(
              drains.map((hook) => hook(signal)),
            );
            for (const result of drainResults) {
              if (result.status === "rejected")
                logger.error("Drain hook failed.", { err: result.reason });
            }
          }
          await new Promise((resolve) => {
            httpServer.close(() => resolve());
            httpServer.closeIdleConnections?.();
          });
          const hooks = [
            ...(typeof serverShutdown === "function" ? [serverShutdown] : []),
            ...shutdownHooks,
          ];
          const results = await Promise.allSettled(
            hooks.map((hook) => hook(signal)),
          );
          for (const result of results) {
            if (result.status === "rejected")
              logger.error("Shutdown hook failed.", { err: result.reason });
          }
          clearTimeout(timer);
          process.exit(0);
        } catch (err) {
          clearTimeout(timer);
          logger.error("Server shutdown failed.", { err });
          process.exit(1);
        }
      };

      const onSigTerm = () => runShutdown("SIGTERM");
      const onSigInt = () => runShutdown("SIGINT");
      const cleanup = () => {
        process.off("SIGTERM", onSigTerm);
        process.off("SIGINT", onSigInt);
      };
      process.once("SIGTERM", onSigTerm);
      process.once("SIGINT", onSigInt);
      httpServer.once?.("close", cleanup);
    }

    return app;
  };

  const methods = {
    post: (
      fn,
      { path = "/", preMiddleware = [], postMiddleware = [], mcp } = {},
    ) => {
      if (mcp?.tool) {
        mcpRoutes.set(`tool:${mcp.tool}`, {
          method: "POST",
          path,
          preMiddleware,
          handler: fn,
        });
      }
      app.post(
        path,
        ...preMiddleware,
        deps.asyncHandler(fn),
        ...postMiddleware,
      );
      return { ...methods, listen };
    },
    put: (
      fn,
      { path = "/:id", preMiddleware = [], postMiddleware = [] } = {},
    ) => {
      app.put(path, ...preMiddleware, deps.asyncHandler(fn), ...postMiddleware);
      return { ...methods, listen };
    },
    get: (
      fn,
      { path = "/:id?", preMiddleware = [], postMiddleware = [], mcp } = {},
    ) => {
      if (mcp?.resource) {
        mcpRoutes.set(`resource:${mcp.resource}`, {
          method: "GET",
          path,
          preMiddleware,
          handler: fn,
        });
      }
      app.get(path, ...preMiddleware, deps.asyncHandler(fn), ...postMiddleware);
      return { ...methods, listen };
    },
    delete: (
      fn,
      { path = "/:id?", preMiddleware = [], postMiddleware = [] } = {},
    ) => {
      app.delete(
        path,
        ...preMiddleware,
        deps.asyncHandler(fn),
        ...postMiddleware,
      );
      return { ...methods, listen };
    },
  };

  return methods;
};

export { default as write } from "./src/write.js";
export { default as forwardHeaders } from "./src/forward_headers.js";
