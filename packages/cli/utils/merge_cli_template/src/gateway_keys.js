import { secretName } from "@blossm/caller-hmac";

// The key that wraps the secret a command gateway names its callers with, and
// nothing for any other procedure. Every command gateway reads that secret
// before it listens, so none has to declare the key, and its build grants the
// read ahead of the suites and the deploy.
//
// Whoever can read the secret can make a name for any address. So it is
// granted only to identities that are named: the build's, and one the
// gateway's own blossm.yaml gives it, which no other service runs as. A
// gateway without both is refused here, before a build is written.
export default ({
  procedure,
  env,
  runtimeServiceAccounts,
  buildServiceAccount,
  secretBucketKeyRing,
  secretBucketKeyLocation,
}) => {
  if (procedure != "command-gateway") return [];
  if (!buildServiceAccount || !runtimeServiceAccounts?.[env])
    throw new Error(
      `A command gateway needs a build identity (buildServiceAccounts.${env} in config.yaml) and a runtime identity of its own (runtimeServiceAccounts.${env} in its blossm.yaml).`,
    );
  return [
    {
      ring: secretBucketKeyRing,
      name: secretName,
      location: secretBucketKeyLocation,
      use: "decrypt",
    },
  ];
};
