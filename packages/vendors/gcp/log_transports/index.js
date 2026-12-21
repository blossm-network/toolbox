import { createLogger, transports, format } from "winston";

const SEVERITY = {
  error: "ERROR",
  warn: "WARNING",
  info: "INFO",
  http: "INFO",
  verbose: "DEBUG",
  debug: "DEBUG",
  silly: "DEBUG",
};

const CLOUD_ENVS = new Set(["development", "staging", "sandbox", "production"]);

const isCloudEnv = (env = process.env) =>
  CLOUD_ENVS.has(env.NODE_ENV) || Boolean(env.K_SERVICE);

const buildServiceContext = (env = process.env) => ({
  ...(env.NAME && { name: env.NAME }),
  ...(env.DOMAIN && { domain: env.DOMAIN }),
  ...(env.SERVICE && { service: env.SERVICE }),
  ...(env.CONTEXT && { context: env.CONTEXT }),
  ...(env.OPERATION_HASH && { operationHash: env.OPERATION_HASH }),
  ...(env.PROCEDURE && { procedure: env.PROCEDURE }),
  ...(env.NETWORK && { network: env.NETWORK }),
  version: "0",
});

const safeStringify = (value) => {
  const seen = new WeakSet();
  return JSON.stringify(value, (_key, item) => {
    if (item instanceof Error) {
      return {
        name: item.name,
        message: item.message,
        ...(item.code !== undefined && { code: item.code }),
        ...(item.stack && { stack: item.stack }),
      };
    }
    if (typeof item === "bigint") return item.toString();
    if (item && typeof item === "object") {
      if (seen.has(item)) return "[Circular]";
      seen.add(item);
    }
    return item;
  });
};

const cloudJsonFormat = (env = process.env) => {
  const serviceContext = buildServiceContext(env);
  return format.printf(({ level, message, timestamp, trace, ...meta }) => {
    const cleanMeta = {};
    for (const key of Object.keys(meta)) cleanMeta[key] = meta[key];
    return safeStringify({
      severity: SEVERITY[level] || "DEFAULT",
      message,
      timestamp,
      serviceContext,
      ...(trace && { "logging.googleapis.com/trace": trace }),
      ...cleanMeta,
    });
  });
};

export const createLogTransports = (env = process.env, stream) => {
  const cloud = isCloudEnv(env);
  const consoleTransport = stream
    ? new transports.Stream({
        stream,
        level: cloud ? "info" : "verbose",
        format: cloud
          ? format.combine(format.timestamp(), cloudJsonFormat(env))
          : format.combine(format.timestamp(), format.colorize(), format.simple()),
      })
    : new transports.Console({
        level: cloud ? "info" : "verbose",
        format: cloud
          ? format.combine(format.timestamp(), cloudJsonFormat(env))
          : format.combine(format.timestamp(), format.colorize(), format.simple()),
      });

  return createLogger({
    level: "debug",
    transports: [consoleTransport],
  });
};

const loggerTransports = createLogTransports();

export default loggerTransports;
