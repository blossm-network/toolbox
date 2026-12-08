import { secretName } from "@blossm/caller-hmac";

// The keys a procedure uses: those it declares and, for a command gateway,
// the one that wraps the secret it names its callers with. Every command
// gateway reads that secret when it starts, so none has to declare it, and
// its build grants the read with the rest.
export default ({
  procedure,
  keys,
  secretBucketKeyRing,
  secretBucketKeyLocation,
}) =>
  procedure == "command-gateway"
    ? [
        ...(keys || []),
        {
          ring: secretBucketKeyRing,
          name: secretName,
          location: secretBucketKeyLocation,
          use: "decrypt",
        },
      ]
    : keys;
