import asyncHandler from "express-async-handler";

import deps from "./deps.js";

// A network sees only the parts of a token's context that are its own or the
// base network's. A scene's subject is written into the token under its
// domain's name, and anyone may register a scene for a subject on their own
// network: an entry from elsewhere means nothing here, and is dropped so
// nothing downstream can read it as if it did.
const atHome = (context) =>
  context && typeof context == "object"
    ? Object.fromEntries(
        Object.entries(context).filter(
          ([, entry]) =>
            !entry ||
            typeof entry.network != "string" ||
            entry.network == process.env.NETWORK ||
            entry.network == process.env.CORE_NETWORK,
        ),
      )
    : context;

// Whether an error says the credentials themselves are no good. Every such
// refusal is thrown as a 401: no token, a malformed, forged or expired one,
// one for another audience, one signed by a key version that is not there,
// or a Basic key or secret that is not right. Anything else, such as a
// public key that could not be fetched, is a failure to check.
const credentialsRefused = (err) => err?.statusCode == 401;

// The token a request carries, kept on the request as it came, before
// anything is known of it: the bearer, or else the cookie the route reads.
const carried = (req, { cookieKey }) => {
  const tokens = deps.tokensFromReq(req, { cookieKey });
  const jwt = tokens.bearer || tokens.cookie;

  if (jwt) {
    req.token = jwt;
    req.tokenSource = tokens.bearer ? "bearer" : "cookie";
  }
  // The cookie this route reads its token from, for the error middleware
  // to remove if the request turns out to be unauthorized.
  if (cookieKey) req.tokenCookie = cookieKey;

  return { jwt, basic: tokens.basic };
};

// For a route a gateway only passes on to another network, kept by a key
// only that network has: the token is carried on as it came. Nothing here
// checks it, and nothing here is told what it says, so the request has no
// context and no claims. The network the route leaves for is the one that
// checks the token.
export const carry =
  ({ cookieKey } = {}) =>
  (req, _, next) => {
    carried(req, { cookieKey });
    next();
  };

export default ({
  verifyFn,
  keyClaimsFn,
  protection = "strict",
  audience,
  issuer,
  algorithm,
  cookieKey,
  allowBasic = false,
  vouched = false,
}) =>
  asyncHandler(async (req, _, next) => {
    const { jwt, basic } = carried(req, { cookieKey });

    const isObjectProtection =
      typeof protection == "object" && protection !== null;
    const shouldThrow = protection == "strict" || isObjectProtection;
    try {
      const claims = await deps.authenticate({
        ...(jwt && { jwt }),
        ...(!jwt && allowBasic && { basic }),
        verifyFn,
        keyClaimsFn,
        audience,
        ...(issuer !== undefined && { issuer }),
        algorithm,
      });

      if (isObjectProtection) {
        for (const key in protection) {
          // A token with no context has none of what the route asks for.
          if (claims.context?.[key] == undefined)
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

      // A vouched route is only for a request that a network makes for its
      // user: beside the user's token it needs a token this network issued
      // to that network's node, and the two must name the same network.
      if (vouched) {
        const refused = deps.forbiddenError.message(
          "This route needs the caller's network to vouch for the request.",
        );
        const networkToken = req.headers && req.headers[deps.networkHeader];
        if (!networkToken) throw refused;
        const { context: by } = await deps.authenticate({
          jwt: networkToken,
          verifyFn,
          audience,
          ...(issuer !== undefined && { issuer }),
          algorithm,
        });
        // The vouch must name a network, and the user's token the same one:
        // two tokens that name none do not agree.
        if (
          !by?.connection ||
          !by.key ||
          typeof by.network != "string" ||
          !by.network ||
          by.network != claims.context?.network
        )
          throw refused;
        // For the authorization middleware to check the key is still good.
        req.vouchedBy = by;
        req.vouchedToken = networkToken;
      }

      req.context = atHome(claims.context);
      req.claims = {
        iss: claims.iss,
        aud: claims.aud,
        sub: claims.sub,
        exp: claims.exp,
        iat: claims.iat,
        ...(claims.nbf !== undefined && { nbf: claims.nbf }),
        jti: claims.jti,
        ...(req.context?.principal && { principal: req.context.principal }),
        ...(claims.act !== undefined && { act: claims.act }),
        ...(claims.scopes !== undefined && { scopes: claims.scopes }),
        ...(claims.allowedRoots !== undefined && {
          allowedRoots: claims.allowedRoots,
        }),
        ...(claims.maxCost !== undefined && { maxCost: claims.maxCost }),
      };
    } catch (err) {
      // A vouched route never runs without its checks. A route that takes
      // a caller or none goes on without one only when the credentials were
      // refused, and not when they could not be checked: an outage read as
      // "no caller" would be answered downstream as if the caller had none.
      if (shouldThrow || vouched || !credentialsRefused(err)) throw err;
    }

    next();
  });
