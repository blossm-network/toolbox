import deps from "./deps.js";

const isAllowedRemoteCookie = (cookie, localNetwork) => {
  if (!localNetwork) return false;
  const parts = cookie.split(";").slice(1);
  let hasHttpOnly = false;
  let hasSecure = false;
  let domain;
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      const flag = trimmed.toLowerCase();
      if (flag === "httponly") hasHttpOnly = true;
      else if (flag === "secure") hasSecure = true;
    } else {
      const attr = trimmed.slice(0, eq).trim().toLowerCase();
      if (attr === "domain") {
        domain = trimmed
          .slice(eq + 1)
          .trim()
          .replace(/^\./, "")
          .toLowerCase();
      }
    }
  }
  return (
    hasHttpOnly &&
    hasSecure &&
    Boolean(domain) &&
    domain === localNetwork.toLowerCase()
  );
};

const parseTimeoutMs = (value) => {
  if (value == undefined) return undefined;
  if (typeof value == "number" && Number.isFinite(value) && value > 0)
    return value;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const parts = /^(?=.)(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!parts) return undefined;
  const [, h = 0, m = 0, s = 0] = parts;
  return (h * 3600 + m * 60 + Number(s)) * 1000;
};

export default ({
    name,
    domain,
    service,
    network,
    internalTokenFn,
    nodeExternalTokenFn,
    key,
    redirect,
    streaming,
    timeout,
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
      const timeoutMs = parseTimeoutMs(timeout);
      const rpcClient = deps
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
        });

      const callOptions = {
        ...(root && { root }),
        ...(req.tokenSource && { options: { tokenSource: req.tokenSource } }),
        ...(headers.idempotency && {
          headers: { idempotency: headers.idempotency },
        }),
        ...(timeoutMs !== undefined && { timeout: timeoutMs }),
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
      };

      if (streaming === "sse") {
        const controller = new AbortController();
        const onClose = () => controller.abort();
        res.once?.("close", onClose);
        let started = false;
        try {
          await rpcClient.stream(
            async (chunk) => {
              await deps.writeChunk(res, chunk);
            },
            payload,
            {
              ...callOptions,
              raw: true,
              signal: controller.signal,
              onResponseFn: ({ statusCode, headers: upstreamHeaders }) => {
                started = true;
                res.writeHead(
                  statusCode,
                  deps.forwardHeaders(upstreamHeaders),
                );
                res.flushHeaders?.();
              },
            },
          );
          if (started && !res.writableEnded) res.end();
        } catch (streamErr) {
          if (started) {
            if (!res.writableEnded) res.end();
            return;
          }
          throw streamErr;
        } finally {
          res.off?.("close", onClose);
        }
        return;
      }

      let {
        body: response,
        headers: responseHeaders,
        statusCode,
      } = await rpcClient.issue(payload, callOptions);

      // If the response has tokens, send them as cookies, each in as many
      // parts as its size needs. Opaque tokens (like refresh) provide explicit
      // `expires`; JWT cookies derive expiry from RFC 7519 NumericDate `exp`.
      if (response) {
        if (response._tokens) {
          for (const token of response._tokens) {
            if (!token.network || !token.type || !token.value) continue;
            const expires =
              token.expires !== undefined
                ? new Date(
                    typeof token.expires == "number" &&
                      token.expires < 1e12
                      ? token.expires * 1000
                      : token.expires,
                  )
                : (() => {
                    const { claims } = deps.decode(token.value);
                    return new Date(claims.exp * 1000);
                  })();
            deps.writeCookie(req, res, token.type, token.value, {
              domain: token.network,
              httpOnly: true,
              secure: true,
              sameSite:
                token.sameSite || (token.type == "refresh" ? "strict" : "lax"),
              expires,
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
              sameSite:
                token.sameSite || (token.type == "refresh" ? "strict" : "lax"),
            });
          delete response._revoke;
        }
      }

      if (responseHeaders && responseHeaders["set-cookie"]) {
        const raw = responseHeaders["set-cookie"];
        const cookies = Array.isArray(raw) ? raw : [raw];
        const isRemote = Boolean(network && network != process.env.NETWORK);
        for (const cookie of cookies) {
          if (typeof cookie !== "string" || !cookie.trim()) continue;
          if (isRemote && !isAllowedRemoteCookie(cookie, process.env.NETWORK))
            continue;
          res.append("set-cookie", cookie);
        }
      }

      res.status(statusCode).send(response);
    } catch (err) {
      throw err.statusCode == 403
        ? deps.forbiddenError.message(err.message, {
            info: { redirect },
          })
        : err;
    }
  };
