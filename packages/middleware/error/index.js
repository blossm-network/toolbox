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
  // What failed underneath, as each error's name and own code down its chain
  // of causes. Never the messages, for the reason above.
  const causes = [];
  for (let e = err; e instanceof Error && causes.length < 5; e = e.cause)
    causes.push(
      [e.name || e.constructor.name, e.code]
        .filter((part) => part !== undefined && part !== "")
        .join(" "),
    );
  log("A request failed.", {
    statusCode: error.statusCode,
    code: error.code,
    message: error.message,
    info: error.info,
    ...(err instanceof Error && { errorType: err.constructor.name }),
    ...(stack && { stack }),
    ...(error.statusCode >= 500 && causes.some(Boolean) && { causes }),
  });

  // If unauthorized, remove the token the route read, every part of it, and
  // no other: an expired challenge must not end the session. A browser
  // tells cookies apart by domain as well as name, so the token is only
  // removed when cleared with the domain it was set with: the network.
  if (error.statusCode === 401 && req.tokenCookie)
    deps.clearCookie(req, res, req.tokenCookie, {
      domain: process.env.NETWORK,
      httpOnly: true,
      secure: true,
      sameSite: req.tokenCookie == "refresh" ? "strict" : "lax",
    });

  res.status(error.statusCode).send(error);
  next();
};
