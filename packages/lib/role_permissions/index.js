export default async ({
  roles,
  defaultRoles,
  context,
  customRolePermissionsFn,
}) => {
  const permissions = [];
  const nonDefaultRoles = [];

  // A role counts on the network its subject is on. A route scoped to a
  // context also counts a role on exactly that context when it is on another
  // network: the context comes from a signed token, and the network that
  // holds the roles decides whether to tell this one about them.
  for (const role of roles.filter(
    (role) =>
      role.subject.network == process.env.NETWORK ||
      (context && role.subject.network == context.network),
  )) {
    if (
      context &&
      (role.subject.root != context.root ||
        role.subject.service != context.service ||
        role.subject.network != context.network)
    )
      continue;

    const defaultRole =
      defaultRoles && Object.hasOwn(defaultRoles, role.id)
        ? defaultRoles[role.id]
        : undefined;

    if (!defaultRole) {
      nonDefaultRoles.push(role);
      continue;
    }

    permissions.push(
      ...defaultRole.permissions.map((permission) => {
        const [service, domain, privilege] = permission.split(":");
        return {
          privilege,
          service,
          domain,
        };
      }),
    );
  }

  if (!customRolePermissionsFn || nonDefaultRoles.length == 0)
    return permissions;

  permissions.push(
    ...(
      await Promise.all(
        nonDefaultRoles.map((nonDefaultRole) =>
          customRolePermissionsFn({
            roleId: nonDefaultRole.id,
          }),
        ),
      )
    ).reduce((a, b) => a.concat(b)),
  );

  return permissions;
};
