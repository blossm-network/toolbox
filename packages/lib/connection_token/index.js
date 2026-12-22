import deps from "./deps.js";

const cacheKeyPrefix = "_cToken";
const WEEK_IN_SECONDS = 604800;
// What the cache counts these operations under.
const use = "connection-token";

export default ({ credentialsFn }) =>
  async ({ network }) => {
    // The key's root is asked for on every use, its secret only for an
    // exchange.
    const credentials = await credentialsFn({ network });
    if (!credentials) return null;
    const { root, secretFn } = credentials;
    // A token is issued to this network for that one, for the key that asked,
    // so all three name it. Other networks can share the cache, and a token
    // got with a key that has since been replaced is never found again.
    const cacheKey = `${cacheKeyPrefix}.${JSON.stringify([
      process.env.NETWORK,
      network,
      root,
    ])}`;
    let { token, exp } = (await deps.redis.readObject(cacheKey, { use })) || {};
    const expiresAt = Date.parse(exp);
    if (!token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      const secret = await secretFn();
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
      exp = new Date(claims.exp * 1000).toISOString();

      await deps.redis.writeObject(
        cacheKey,
        { token, exp },
        { seconds: WEEK_IN_SECONDS, use },
      );
    } else {
      // Each use keeps the cached token for another week.
      await deps.redis.touch(cacheKey, { seconds: WEEK_IN_SECONDS, use });
    }

    return {
      token,
      type: "Bearer",
    };
  };
