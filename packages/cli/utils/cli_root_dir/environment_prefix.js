// Owns the hostname prefix of each environment: what comes before the
// network in its hostnames, as config.yaml's `environmentPrefixes` says.
// An environment it gives none is refused; "" is a prefix of none.
export default (env, config) => {
  const prefixes = config?.environmentPrefixes;
  if (!prefixes || !Object.hasOwn(prefixes, env))
    throw new Error(
      `config.yaml gives ${env} no environmentPrefixes.${env}: write what comes before the network in its hostnames, such as "${env}.", or "" for none.`,
    );
  const prefix = prefixes[env];
  if (
    typeof prefix != "string" ||
    !/^(([a-z0-9]([a-z0-9-]*[a-z0-9])?)\.)*$/.test(prefix)
  )
    throw new Error(
      `environmentPrefixes.${env} must be empty or DNS labels ending with a dot.`,
    );
  return prefix;
};
