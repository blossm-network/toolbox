import asyncHandler from "express-async-handler";

import deps from "./deps.js";

export default ({
  permissionsLookupFn,
  terminatedSessionCheckFn,
  deletedSceneCheckFn,
  revokedKeyCheckFn,
  originKeyCheckFn,
  internalTokenFn,
  permissions,
  context,
  subject,
  node,
  checks = "all",
}) => {
  // A group stands behind a scene, and a scene can be of anything: a node, a
  // chat, a store. A role in some group says nothing about this route unless
  // the scene is of the thing the route is for, so the route has to name it.
  if (context == "group" && permissions && permissions != "none" && !subject)
    throw new Error(
      "A route weighed in a group must name the subject its scene is of.",
    );

  return asyncHandler(async (req, _, next) => {
    const externalTokenFn = () => {
      return { token: req.token, type: "Bearer" };
    };

    const relevantContext = req.context && context && req.context[context];

    // A route scoped to a context checks permissions within that context. A
    // token without it would otherwise be checked against every role the
    // principal holds anywhere.
    if (context && permissions && permissions != "none" && !relevantContext)
      throw deps.forbiddenError.message("There are missing permissions.");

    // The token's scene must be of the route's subject. The token's maker
    // vouches that the entry under the subject's name is the scene's own.
    if (subject) {
      const of =
        req.context &&
        req.context.domain == subject.domain &&
        req.context[subject.domain];
      if (!of || of.service != subject.service || of.network != subject.network)
        throw deps.forbiddenError.message("There are missing permissions.");
    }

    const nodeMatchesContext = Boolean(
      node &&
        req.context?.connection &&
        req.context?.key &&
        typeof relevantContext?.network == "string" &&
        relevantContext.network &&
        relevantContext.network == req.context.network,
    );

    const runChecks = checks != "none";
    const vouchedExternalTokenFn = () => ({
      token: req.vouchedToken,
      type: "Bearer",
    });

    await Promise.all([
      // If there are permissions with a lookup fn, check if the permissions are met.
      ...(permissions && !nodeMatchesContext && permissionsLookupFn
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
      ...(runChecks && req.context && req.context.session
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
      ...(runChecks && req.context && req.context.scene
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
      ...(runChecks && req.vouchedBy
        ? [
            revokedKeyCheckFn({
              key: req.vouchedBy.key,
              token: {
                internalFn: internalTokenFn,
                externalFn: vouchedExternalTokenFn,
              },
            }),
          ]
        : []),
      // If there is a key, check if it's revoked.
      ...(runChecks && req.context && req.context.key
        ? [
            revokedKeyCheckFn({
              key: req.context.key,
              token: {
                internalFn: internalTokenFn,
                externalFn: externalTokenFn,
              },
            }),
          ]
        : []),
      // If the session comes from a key, check that key is still good. It
      // is asked the way this network can ask: see the function given.
      ...(runChecks && req.context && req.context.origin
        ? [
            originKeyCheckFn({
              origin: req.context.origin,
              token: {
                internalFn: internalTokenFn,
                externalFn: externalTokenFn,
              },
            }),
          ]
        : []),
    ]);

    next();
  });
};
