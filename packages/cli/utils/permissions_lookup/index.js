import yaml from "yaml";
import { readFile, readdir, unlink } from "fs";
import { promisify } from "util";
import fact from "@blossm/fact-rpc";
import rolePermissions from "@blossm/role-permissions";
import uuid from "@blossm/uuid";
import redis from "@blossm/redis";
import { forbidden } from "@blossm/errors";
import nodeExternalToken from "@blossm/node-external-token";

const readFileAsync = promisify(readFile);
const readDirAsync = promisify(readdir);
const unlinkAsync = promisify(unlink);

const cacheKeyPrefix = "_permissions";
const FIVE_MINUTES_IN_SECONDS = 60 * 5;
const FIVE_MINUTES_IN_MS = FIVE_MINUTES_IN_SECONDS * 1000;
// What the cache counts these operations under.
const use = "permissions";

const mergeRoleDocument = (defaultRoles, source) => {
  const roles = yaml.parse(source);
  if (!roles || typeof roles !== "object") return;
  // Each domain's file lists what a role may do in that domain, so every
  // file that names a role adds to it.
  for (const id of Object.keys(roles)) {
    defaultRoles[id] = {
      ...defaultRoles[id],
      ...roles[id],
      permissions: [
        ...(defaultRoles[id]?.permissions ?? []),
        ...(roles[id]?.permissions ?? []),
      ],
    };
  }
};

export default ({
  downloadFileFn,
  downloadContentsFn,
  rolesCacheTtlMs = FIVE_MINUTES_IN_MS,
} = {}) => {
  let cachedRoles;
  let cachedRolesAt = 0;

  const loadDefaultRoles = async () => {
    if (
      downloadContentsFn &&
      cachedRoles &&
      Date.now() - cachedRolesAt < rolesCacheTtlMs
    )
      return cachedRoles;

    const defaultRoles = Object.create(null);

    if (downloadContentsFn) {
      const contents = await downloadContentsFn();
      for (const content of contents || [])
        mergeRoleDocument(defaultRoles, content.toString());
      cachedRoles = defaultRoles;
      cachedRolesAt = Date.now();
      return defaultRoles;
    }

    const fileName = uuid();
    const extension = ".yaml";
    await downloadFileFn({ fileName, extension });
    const files = (await readDirAsync(".")).filter(
      (file) => file.startsWith(fileName) && file.endsWith(extension),
    );

    try {
      await Promise.all(
        files.map(async (file) => {
          mergeRoleDocument(defaultRoles, (await readFileAsync(file)).toString());
        }),
      );
    } finally {
      await Promise.allSettled(files.map((file) => unlinkAsync(file)));
    }

    return defaultRoles;
  };

  return async ({ internalTokenFn, externalTokenFn, principal, context }) => {
    if (!principal) throw forbidden.message("Missing required permissions.");

    const cacheKey = `${cacheKeyPrefix}.${JSON.stringify([
      process.env.NETWORK,
      principal.root,
      principal.service,
      principal.network,
      context ? [context.root, context.service, context.network] : null,
    ])}`;

    //Lookup permissions in cache. If found, use them.
    let { permissions: cachedPermissions } =
      (await redis.readObject(cacheKey, { use })) || {};
    if (cachedPermissions) return JSON.parse(cachedPermissions);

    const defaultRoles = await loadDefaultRoles();

    const { body: roles } = await fact({
      name: "roles",
      domain: "principal",
      service: principal.service,
      network: principal.network,
    })
      .set({
        token: { internalFn: internalTokenFn, externalFn: externalTokenFn },
        context: {
          principal,
          network: process.env.NETWORK,
        },
      })
      .read();

    const permissions = await rolePermissions({
      roles,
      defaultRoles,
      context,
      customRolePermissionsFn: async ({ roleId }) => {
        const { body: permissions } = await fact({
          name: "permissions",
          domain: "role",
          service: "core",
          ...(process.env.CORE_NETWORK && {
            network: process.env.CORE_NETWORK,
          }),
        })
          .set({
            token: {
              internalFn: internalTokenFn,
              externalFn: nodeExternalToken,
            },
            context: { principal, network: process.env.NETWORK },
          })
          .read({ query: { id: roleId } });

        return permissions;
      },
    });

    await redis.writeObject(
      cacheKey,
      { permissions: JSON.stringify(permissions) },
      { seconds: FIVE_MINUTES_IN_SECONDS, use },
    );

    return permissions;
  };
};
