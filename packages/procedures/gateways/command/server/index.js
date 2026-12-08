import { secretName } from "@blossm/caller-hmac";

import deps from "./deps.js";

export default async ({
  commands,
  domain = process.env.DOMAIN,
  service = process.env.SERVICE,
  internalTokenFn,
  nodeExternalTokenFn,
  algorithm,
  audience,
  allow,
  permissionsLookupFn,
  terminatedSessionCheckFn,
  deletedSceneCheckFn,
  revokedKeyCheckFn,
  verifyFn,
  keyClaimsFn,
  redirect,
  services,
  secretFn,
}) => {
  // Read once, before the first request. A gateway that can't name its
  // callers doesn't start: the counts kept against a caller rest on it.
  const callerHmac = deps.callerHmac({
    secret: await secretFn(secretName),
    hops: process.env.CLIENT_ADDRESS_HOPS,
  });
  // Names the caller before the route's handler is reached, whether the
  // gateway serves the route itself or passes it on, so neither is handed
  // the caller's address.
  const nameCaller = (req, _res, next) => {
    const hmac = callerHmac(req.headers["x-forwarded-for"]);
    if (hmac) req.callerHmac = hmac;
    next();
  };

  let server = deps.server({
    prehook: (app) =>
      deps.corsMiddleware({
        app,
        allow,
        credentials: true,
        methods: ["POST"],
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
  } of commands) {
    // The key behind a vouch is checked for revocation with a strict route's
    // other checks, so a vouched route has to be one.
    if (vouched && protection != "strict")
      throw new Error(
        `The vouched route "${name}" must be strictly protected.`,
      );

    server = server.post(
      local && services && services[name]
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
          }),
      {
        path: `/${name}`,
        preMiddleware: [
          nameCaller,
          deps.authentication({
            verifyFn: verifyFn({ key }),
            cookieKey: key,
            keyClaimsFn,
            audience,
            algorithm,
            protection,
            allowBasic: basic,
            ...(vouched && { vouched }),
          }),
          ...(protection == "strict"
            ? [
                deps.authorization({
                  permissionsLookupFn,
                  terminatedSessionCheckFn,
                  deletedSceneCheckFn,
                  revokedKeyCheckFn,
                  internalTokenFn,
                  context,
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
                          return { service, domain, privilege };
                        })
                      : privileges,
                }),
              ]
            : []),
          ...(multipart ? [deps.uploader(uploadLimits)] : []),
        ],
      },
    );
  }

  server.listen();
};
