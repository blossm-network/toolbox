import deps from "./deps.js";

export default async ({
  permissionsLookupFn,
  internalTokenFn,
  externalTokenFn,
  permissions = [],
  principal,
  context,
}) => {
  if (permissions == "none")
    return {
      permissions: [],
    };

  const principalPermissions = await permissionsLookupFn({
    internalTokenFn,
    externalTokenFn,
    principal,
    context,
  });

  const satisfiedPermissions = principalPermissions.filter(
    (principalPermission) => {
      for (const permission of permissions) {
        if (
          principalPermission.service == permission.service &&
          principalPermission.domain == permission.domain &&
          principalPermission.privilege == permission.privilege
        )
          return true;
      }
      return false;
    },
  );

  if (satisfiedPermissions.length == 0) {
    // The caller is known and lacks a permission. Their token is still good.
    throw deps.forbiddenError.message("There are missing permissions.");
  }

  return {
    permissions: satisfiedPermissions,
  };
};
