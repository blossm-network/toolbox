import asyncHandler from "express-async-handler";

import deps from "./deps.js";

export default ({
  permissionsLookupFn,
  terminatedSessionCheckFn,
  deletedSceneCheckFn,
  revokedKeyCheckFn,
  internalTokenFn,
  permissions,
  context,
  node,
}) =>
  asyncHandler(async (req, _, next) => {
    const externalTokenFn = () => {
      return { token: req.token, type: "Bearer" };
    };

    const relevantContext = req.context && context && req.context[context];

    // A route scoped to a context checks permissions within that context. A
    // token without it would otherwise be checked against every role the
    // principal holds anywhere.
    if (context && permissions && permissions != "none" && !relevantContext)
      throw deps.forbiddenError.message("There are missing permissions.");

    await Promise.all([
      // If there are permissions with a lookup fn, check if the permissions are met.
      ...(permissions &&
      (!node || relevantContext.network != req.context.network) &&
      permissionsLookupFn
        ? [
            deps.authorize({
              principal: req.context.principal,
              permissionsLookupFn,
              internalTokenFn,
              externalTokenFn,
              permissions,
              ...(req.context && context && { context: relevantContext }),
            }),
          ]
        : []),
      // If there is a session, check if it's terminated.
      ...(req.context && req.context.session
        ? [
            terminatedSessionCheckFn({
              session: req.context.session,
              token: {
                internalFn: internalTokenFn,
                externalFn: externalTokenFn,
              },
            }),
          ]
        : []),
      // If there is a scene, check that it's not deleted and still open to
      // the principal.
      ...(req.context && req.context.scene
        ? [
            deletedSceneCheckFn({
              scene: req.context.scene,
              principal: req.context.principal,
              token: {
                internalFn: internalTokenFn,
                externalFn: externalTokenFn,
              },
            }),
          ]
        : []),
      // If a network vouched for the request, check its key is still good.
      ...(req.vouchedBy
        ? [
            revokedKeyCheckFn({
              key: req.vouchedBy.key,
              token: { internalFn: internalTokenFn },
            }),
          ]
        : []),
      // If there is a key, check if it's revoked.
      ...(req.context && req.context.key
        ? [
            revokedKeyCheckFn({
              key: req.context.key,
              token: { internalFn: internalTokenFn },
            }),
          ]
        : []),
    ]);

    next();
  });
