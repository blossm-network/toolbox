import deps from "./deps.js";

const isStrict = (protection) =>
  protection == "strict" || (typeof protection == "object" && protection !== null);

export default async ({
  facts,
  domain = process.env.DOMAIN,
  service = process.env.SERVICE,
  allow,
  permissionsLookupFn,
  terminatedSessionCheckFn,
  deletedSceneCheckFn,
  revokedKeyCheckFn,
  originKeyCheckFn,
  verifyFn,
  services,
  internalTokenFn,
  nodeExternalTokenFn,
  algorithm,
  audience,
}) => {
  let server = deps.server({
    prehook: (app) =>
      deps.corsMiddleware({
        app,
        allow,
        credentials: true,
        methods: ["GET"],
      }),
  });

  for (const {
    name,
    network,
    service: factService,
    key = "access",
    privileges,
    protection = "strict",
    context,
    subject,
    raw = false,
    root = false,
    local = false,
    checks,
  } of facts) {
    const get = ({ stream }) =>
      local && services && services[name]
        ? services[name]({ internalTokenFn })
        : deps.get({
            name,
            domain,
            service: factService || service,
            ...(network && { network }),
            internalTokenFn,
            nodeExternalTokenFn,
            key,
            stream,
            raw,
            root,
          });
    const preMiddleware = {
      ...(protection != "none" && {
        preMiddleware: [
          deps.authentication({
            verifyFn: verifyFn({ key }),
            audience,
            algorithm,
            protection,
            cookieKey: key,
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
                  ...(checks && { checks }),
                  // What the scene has to be of, where the route's fact is.
                  ...(subject && {
                    subject: {
                      domain: subject,
                      service: factService || service,
                      network: network || process.env.NETWORK,
                    },
                  }),
                  permissions:
                    privileges instanceof Array
                      ? privileges.map((privilege) => {
                          return {
                            service: factService || service,
                            domain,
                            privilege,
                          };
                        })
                      : privileges,
                }),
              ]
            : []),
        ],
      }),
    };
    server = server
      .get(get({ stream: true }), {
        path: `/${name}/stream/:root?`,
        ...preMiddleware,
      })
      .get(get({ stream: false }), {
        path: `/${name}/:root?`,
        ...preMiddleware,
      });
  }

  server.listen();
};
