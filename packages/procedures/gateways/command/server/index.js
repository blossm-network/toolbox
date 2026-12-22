import { secretName } from "@blossm/caller-hmac";

import deps from "./deps.js";

const isStrict = (protection) =>
  protection == "strict" || (typeof protection == "object" && protection !== null);

export default async ({
  commands,
  domain = process.env.DOMAIN,
  service = process.env.SERVICE,
  internalTokenFn,
  nodeExternalTokenFn,
  algorithm,
  audience,
  issuer,
  allow,
  permissionsLookupFn,
  terminatedSessionCheckFn,
  deletedSceneCheckFn,
  revokedKeyCheckFn,
  originKeyCheckFn,
  verifyFn,
  keyClaimsFn,
  redirect,
  services,
  secretFn,
  spec,
}) => {
  // Read once, before the first request. A gateway that can't name its
  // callers doesn't start: the counts kept against a caller rest on it.
  const callerHmac = deps.callerHmac({
    secret: await secretFn(secretName),
    hops: process.env.CLIENT_ADDRESS_HOPS,
  });
  // Names the caller before anything else on a route, whether the gateway
  // serves the route itself or passes it on, and then takes the caller's
  // address off the request, so nothing after this, neither a later
  // middleware nor a route the gateway serves itself, can read, log or pass
  // it on. Express's own `req.ip` and `req.ips` are read from these headers
  // or from the connection, which is Google's.
  const addressHeaders = ["x-forwarded-for", "forwarded", "x-real-ip"];
  const nameCaller = (req, _res, next) => {
    const hmac = callerHmac(req.headers["x-forwarded-for"]);
    for (const header of addressHeaders) delete req.headers[header];
    // Names and values in turn, as they arrived. node counts through this
    // list by its first length, so a value is emptied where it is.
    const raw = req.rawHeaders || [];
    for (let i = 0; i < raw.length; i += 2)
      if (addressHeaders.includes(raw[i].toLowerCase())) raw[i + 1] = "";
    if (hmac) req.callerHmac = hmac;
    next();
  };
  // The only name a caller has is the one made above. One the caller wrote
  // into the body is dropped once the body is whole, so a route the gateway
  // serves itself, which is handed that body, can't take it for the caller's.
  const dropClaimedName = (req, _res, next) => {
    if (req.body?.tx) delete req.body.tx.callerHmac;
    next();
  };

  let server = deps.server({
    ...(spec && { spec }),
    prehook: (app) =>
      deps.corsMiddleware({
        app,
        allow,
        credentials: true,
        methods: spec ? ["POST", "GET"] : ["POST"],
      }),
  });

  for (const {
    name,
    network,
    service: commandService,
    key = "access",
    privileges,
    protection = "strict",
    basic = false,
    context,
    subject,
    node = false,
    vouched = false,
    multipart = false,
    uploadLimits,
    local = false,
    streaming,
    timeout,
  } of commands) {
    // The key behind a vouch is checked for revocation with a strict route's
    // other checks, so a vouched route has to be one.
    if (vouched && !isStrict(protection))
      throw new Error(
        `The vouched route "${name}" must be strictly protected.`,
      );

    const served = local && services && services[name];
    // A route with another network's name on it is only passed on to that
    // network's gateway: the test the command rpc makes. The token of such
    // a route, when a key other than the access key keeps it, is signed by
    // a key only that network has and for that network alone, so it can't
    // be checked here and isn't: it is carried on as it came, and that
    // network checks it. An access token is checked here whatever the
    // route, and a route that must know its caller is never passed on
    // unchecked.
    const carried =
      protection == "opaque" ||
      (!served &&
        network &&
        network != process.env.NETWORK &&
        key != "access" &&
        (protection == "none" || protection == "context"));
    const cookieKey = key == "access" || key == "updates" ? undefined : key;

    const toolName = spec?.mcp?.tools?.find((t) => t.route == name)?.name;
    server = server.post(
      served
        ? services[name]({ internalTokenFn })
        : deps.post({
            name,
            domain,
            service: commandService || service,
            ...(network && { network }),
            internalTokenFn,
            nodeExternalTokenFn,
            key,
            ...(redirect && { redirect }),
            ...(streaming && { streaming }),
            ...(timeout !== undefined && { timeout }),
          }),
      {
        path: `/${name}`,
        ...(toolName && { mcp: { tool: toolName } }),
        preMiddleware: [
          nameCaller,
          carried
            ? deps.carryToken({ cookieKey: key })
            : deps.authentication({
                verifyFn: verifyFn({ key }),
                ...(cookieKey && { cookieKey }),
                keyClaimsFn,
                audience,
                ...(issuer !== undefined && { issuer }),
                algorithm,
                protection,
                allowBasic: basic,
                ...(vouched && { vouched }),
              }),
          ...(isStrict(protection)
            ? [
                deps.authorization({
                  permissionsLookupFn,
                  terminatedSessionCheckFn,
                  deletedSceneCheckFn,
                  revokedKeyCheckFn,
                  originKeyCheckFn,
                  internalTokenFn,
                  context,
                  route: {
                    kind: "command",
                    service: commandService || service,
                    domain,
                    name,
                  },
                  // What the scene has to be of, where the route's command is.
                  ...(subject && {
                    subject: {
                      domain: subject,
                      service: commandService || service,
                      network: network || process.env.NETWORK,
                    },
                  }),
                  node,
                  permissions:
                    privileges instanceof Array
                      ? privileges.map((privilege) => {
                          return {
                            service: commandService || service,
                            domain,
                            privilege,
                          };
                        })
                      : privileges,
                }),
              ]
            : []),
          ...(multipart ? [deps.uploader(uploadLimits)] : []),
          dropClaimedName,
        ],
      },
    );
  }

  server.listen();
};
