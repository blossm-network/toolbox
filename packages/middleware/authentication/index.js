import asyncHandler from "express-async-handler";

import deps from "./deps.js";

export default ({
  verifyFn,
  keyClaimsFn,
  protection = "strict",
  audience,
  algorithm,
  cookieKey,
  allowBasic = false,
}) =>
  asyncHandler(async (req, _, next) => {
    const tokens = deps.tokensFromReq(req, { cookieKey });
    const jwt = tokens.bearer || tokens.cookie;

    if (jwt) req.token = jwt;
    // The cookie this route reads its token from, for the error middleware
    // to remove if the request turns out to be unauthorized.
    if (cookieKey) req.tokenCookie = cookieKey;

    const shouldThrow = protection == "strict" || typeof protection == "object";
    try {
      const claims = await deps.authenticate({
        ...(jwt && { jwt }),
        ...(!jwt && allowBasic && { basic: tokens.basic }),
        verifyFn,
        keyClaimsFn,
        audience,
        algorithm,
      });

      if (typeof protection == "object") {
        for (const key in protection) {
          if (claims.context[key] == undefined)
            throw deps.unauthorizedError.message("This route is protected.");
          if (
            !protection[key].some(
              (value) =>
                value.root == claims.context[key].root &&
                value.service == claims.context[key].service &&
                value.network == claims.context[key].network,
            )
          )
            throw deps.unauthorizedError.message("This route is protected.");
        }
      }

      req.context = claims.context;
      req.claims = {
        iss: claims.iss,
        aud: claims.aud,
        sub: claims.sub,
        exp: claims.exp,
        iat: claims.iat,
        jti: claims.jti,
      };
    } catch (err) {
      if (shouldThrow) throw err;
    }

    next();
  });
