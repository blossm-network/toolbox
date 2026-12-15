import deps from "./deps.js";

const cacheKeyPrefix = "_cToken";
const WEEK_IN_SECONDS = 604800;

export default ({ credentialsFn }) =>
  async ({ network }) => {
    // A token is issued to this network for that one, so both name it. Other
    // networks can share the cache.
    const cacheKey = `${cacheKeyPrefix}.${JSON.stringify([
      process.env.NETWORK,
      network,
    ])}`;
    let { token, exp } = (await deps.redis.readObject(cacheKey)) || {};
    const expiresAt = Date.parse(exp);
    if (!token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      const credentials = await credentialsFn({ network });
      if (!credentials) return null;
      const { root, secret } = credentials;
      const {
        body: { token: newToken },
      } = await deps
        .command({
          name: "open",
          domain: "connection",
          service: "system",
          network,
        })
        .set({
          token: {
            externalFn: () =>
              deps.basicToken({
                root,
                secret,
              }),
          },
        })
        .issue();

      if (!newToken) return null;

      const { claims } = deps.decode(newToken.value);
      token = newToken.value;
      exp = new Date(claims.exp).toISOString();

      await deps.redis.writeObject(
        cacheKey,
        { token, exp },
        { seconds: WEEK_IN_SECONDS },
      );
    } else {
      // Each use keeps the cached token for another week.
      await deps.redis.touch(cacheKey, { seconds: WEEK_IN_SECONDS });
    }

    return {
      token,
      type: "Bearer",
    };
  };
