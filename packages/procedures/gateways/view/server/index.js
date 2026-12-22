import deps from "./deps.js";

const isStrict = (protection) =>
  protection == "strict" || (typeof protection == "object" && protection !== null);

export default async ({
  views,
  context = process.env.CONTEXT,
  allow,
  permissionsLookupFn,
  terminatedSessionCheckFn,
  deletedSceneCheckFn,
  revokedKeyCheckFn,
  originKeyCheckFn,
  verifyFn,
  internalTokenFn,
  nodeExternalTokenFn,
  algorithm,
  audience,
  issuer,
  redirect,
  spec,
}) => {
  let server = deps
    .server({
      ...(spec && { spec }),
      prehook: (app) =>
        deps.corsMiddleware({
          app,
          allow,
          credentials: true,
          methods: spec ? ["GET", "POST"] : ["GET"],
        }),
    })
    .get(deps.channel, {
      path: "/",
      preMiddleware: [
        (req, res, next) => {
          const view = views.find((v) => v.name == req.query.name);
          if (!view) return res.status(404).send("This view isn't found.");

          const protection = view.protection ?? "strict";
          const key = view.key ?? "access";
          const permissions = view.permissions ?? "none";

          const runAuthz = (err) => {
            if (err) return next(err);
            if (!isStrict(protection)) return next();
            return deps.authorization({
              permissionsLookupFn,
              terminatedSessionCheckFn,
              deletedSceneCheckFn,
              revokedKeyCheckFn,
              originKeyCheckFn,
              internalTokenFn,
              context,
              route: {
                kind: "view",
                context,
                name: view.name,
              },
              permissions:
                permissions instanceof Array
                  ? permissions.map((permission) => {
                      const [service, domain, privilege] =
                        permission.split(":");
                      return {
                        service,
                        domain,
                        privilege,
                      };
                    })
                  : permissions,
            })(req, res, next);
          };

          const updatesVerifyFn = verifyFn({ key: "updates" });
          const viewVerifyFn =
            key == "updates" ? updatesVerifyFn : verifyFn({ key });
          const channelVerifyFn =
            key == "updates"
              ? updatesVerifyFn
              : async (params) =>
                  (await updatesVerifyFn(params)) ||
                  (await viewVerifyFn(params));

          return deps.authentication({
            verifyFn: channelVerifyFn,
            audience,
            ...(issuer !== undefined && { issuer }),
            algorithm,
            protection,
          })(req, res, runAuthz);
        },
      ],
    });

  for (const {
    name,
    network,
    procedure,
    key = "access",
    permissions = "none",
    protection = "strict",
  } of views) {
    const cookieKey = key == "access" || key == "updates" ? undefined : key;
    const resourceUri = spec?.mcp?.resources?.find(
      (r) => r.route == name,
    )?.uri;
    server = server.get(
      deps.get({
        procedure,
        redirect,
        name,
        ...(network && { network }),
        internalTokenFn,
        nodeExternalTokenFn,
        key,
      }),
      {
        path: `/${name}/:id?`,
        ...(resourceUri && { mcp: { resource: resourceUri } }),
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
                  //Authenticate based on this procedures context.
                  context,
                  route: {
                    kind: "view",
                    context,
                    name,
                  },
                  permissions:
                    permissions instanceof Array
                      ? permissions.map((permission) => {
                          const [service, domain, privilege] =
                            permission.split(":");
                          return {
                            service,
                            domain,
                            privilege,
                          };
                        })
                      : permissions,
                }),
              ]
            : []),
        ],
      },
    );
  }

  server.listen();
};
