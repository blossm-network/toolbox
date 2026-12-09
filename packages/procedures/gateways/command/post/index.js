import deps from "./deps.js";

export default ({
    name,
    domain,
    service,
    network,
    internalTokenFn,
    nodeExternalTokenFn,
    key,
    redirect,
  } = {}) =>
  async (req, res) => {
    // The node's own token, for a request that came with no user's. A node
    // with no key for the other network must not call it under no identity,
    // so the request fails here, before anything is sent. A local build has
    // no keys, and what it reaches is a stand-in.
    const nodeToken = async (network) => {
      const token = await nodeExternalTokenFn({ network });
      if (token) return token;
      if (process.env.NODE_ENV == "local") return {};
      throw deps.internalServerError.message(
        `Missing node key configuration for network "${network}".`,
      );
    };

    await deps.validate(req.body);
    const { payload, headers, root } = req.body;

    try {
      let {
        body: response,
        headers: responseHeaders,
        statusCode,
      } = await deps
        .command({
          name,
          domain,
          ...(service && { service }),
          ...(network && { network }),
        })
        .set({
          token: {
            internalFn: internalTokenFn,
            externalFn: ({ network } = {}) =>
              req.token
                ? { token: req.token, type: "Bearer" }
                : nodeToken(network),
            // A route here that passes a user's command on to another
            // network sends this network's own token beside the user's.
            vouchFn: ({ network } = {}) =>
              req.token ? nodeExternalTokenFn({ network }) : null,
          },
          ...(req.token && { currentToken: req.token }),
          ...(req.context && { context: req.context }),
          ...(req.claims && { claims: req.claims }),
        })
        .issue(payload, {
          ...(root && { root }),
          ...(headers.idempotency && {
            headers: { idempotency: headers.idempotency },
          }),
          tx: {
            // The gateway's server named the caller before this handler.
            ...(req.callerHmac && { callerHmac: req.callerHmac }),
            path: [
              {
                timestamp: deps.dateString(),
                issued: headers.issued,
                procedure: process.env.PROCEDURE,
                hash: process.env.OPERATION_HASH,
                domain: process.env.DOMAIN,
                service: process.env.SERVICE,
                network: process.env.NETWORK,
                host: process.env.HOST,
              },
            ],
          },
        });

      // If the response has tokens, send them as cookies, each in as many
      // parts as its size needs.
      if (response) {
        if (response._tokens) {
          for (const token of response._tokens) {
            if (!token.network || !token.type || !token.value) continue;
            const { claims } = deps.decode(token.value);
            deps.writeCookie(req, res, token.type, token.value, {
              domain: token.network,
              httpOnly: true,
              secure: true,
              // Never sent on a request another site makes.
              sameSite: "lax",
              expires: new Date(claims.exp),
            });
          }
          delete response._tokens;
        }
        if (response._revoke) {
          for (const token of response._revoke)
            deps.clearCookie(req, res, token.type, {
              domain: token.network,
              httpOnly: true,
              secure: true,
              // Never sent on a request another site makes.
              sameSite: "lax",
            });
          delete response._revoke;
        }
      }

      if (responseHeaders && responseHeaders["set-cookie"])
        res.set("set-cookie", responseHeaders["set-cookie"]);

      res.status(statusCode).send(response);
    } catch (err) {
      throw err.statusCode == 403
        ? deps.forbiddenError.message(err.message, {
            info: { redirect },
          })
        : err;
    }
  };
