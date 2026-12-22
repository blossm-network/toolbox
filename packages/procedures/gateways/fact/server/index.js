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
  issuer,
  spec,
}) => {
  let server = deps.server({
    ...(spec && { spec }),
    prehook: (app) =>
      deps.corsMiddleware({
        app,
        allow,
        credentials: true,
        methods: spec ? ["GET", "POST"] : ["GET"],
      }),
  });

  for (const {
    name,
    path,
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
    delegatedCheck = false,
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
    const cookieKey = key == "access" || key == "updates" ? undefined : key;
    const preMiddleware = {
      ...(protection != "none" && {
        preMiddleware: [
          deps.authentication({
            verifyFn: verifyFn({ key }),
            audience,
            ...(issuer !== undefined && { issuer }),
            algorithm,
            protection,
            ...(cookieKey && { cookieKey }),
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
                  ...(delegatedCheck && { delegatedCheck }),
                  route: {
                    kind: "fact",
                    service: factService || service,
                    domain,
                    name,
                  },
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
    const resourceUri = spec?.mcp?.resources?.find(
      (r) => r.route == name,
    )?.uri;
    if (path) {
      server = server.get(get({ stream: false }), {
        path,
        ...(resourceUri && { mcp: { resource: resourceUri } }),
        ...preMiddleware,
      });
    } else {
      server = server
        .get(get({ stream: true }), {
          path: `/${name}/stream/:root?`,
          ...preMiddleware,
        })
        .get(get({ stream: false }), {
          path: `/${name}/:root?`,
          ...(resourceUri && { mcp: { resource: resourceUri } }),
          ...preMiddleware,
        });
    }
  }

  server.listen();
};
