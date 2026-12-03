import deps from "./deps.js";

export default (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const error = deps.publicError(err);
  const log = error.statusCode >= 500 ? deps.logger.error : deps.logger.info;
  // Native messages can echo credentials. Keep their call sites, not the
  // complete message prefix (which may itself span multiple lines).
  const label = err.message ? `${err.name}: ${err.message}` : err.name;
  const stack =
    typeof err.stack == "string" && err.stack.startsWith(`${label}\n`)
      ? err.stack
          .slice(label.length + 1)
          .split("\n")
          .filter((line) => line.startsWith("    at "))
          .join("\n")
      : undefined;
  log("A request failed.", {
    statusCode: error.statusCode,
    code: error.code,
    message: error.message,
    info: error.info,
    ...(err instanceof Error && { errorType: err.constructor.name }),
    ...(stack && { stack }),
  });

  // If unauthorized, remove the access token, every part of it. A browser
  // tells cookies apart by domain as well as name, so the token is only
  // removed when cleared with the domain it was set with: the network.
  if (error.statusCode === 401)
    deps.clearCookie(req, res, "access", {
      domain: process.env.NETWORK,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });

  res.status(error.statusCode).send(error);
  next();
};
