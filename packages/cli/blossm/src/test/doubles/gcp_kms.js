import crypto from "node:crypto";
import stub from "./stub.js";

// Stands in for @blossm/gcp-kms in a hermetic network test. Each key of a
// ring is one ML-DSA-65 pair and one AES-256-GCM key, held by the run's stub
// server, and has the one version 1.
const VERSION = "1";

const versionOf = (key, version) =>
  `${version}` == VERSION || version == `${key}-${VERSION}`;

const encrypt = async ({ message, key, ring, format = "base64" }) =>
  Buffer.from(
    (
      await stub("/kms/encrypt", {
        ring,
        key,
        message: Buffer.from(message).toString("base64"),
      })
    ).ciphertext,
    "base64",
  )
    .toString(format)
    .trim();

const decrypt = async ({ message, key, ring }) =>
  Buffer.from(
    (await stub("/kms/decrypt", { ring, key, ciphertext: message })).plaintext,
    "base64",
  ).toString();

const sign = async ({ message, format = "base64", key, ring }) =>
  Buffer.from(
    (
      await stub("/kms/sign", {
        ring,
        key,
        message: Buffer.from(message).toString("base64"),
      })
    ).signature,
    "base64",
  ).toString(format);

const signer = async ({ key, ring }) => ({
  keyId: `${key}-${VERSION}`,
  signFn: (message) => sign({ message, key, ring }),
});

const found = new Map();
const keyObject = async ({ key, ring }) => {
  const id = `${ring}/${key}`;
  if (!found.has(id))
    found.set(
      id,
      crypto.createPublicKey({
        format: "jwk",
        key: (await stub("/kms/public-key", { ring, key })).jwk,
      }),
    );
  return found.get(id);
};

const publicKey = async ({ key, ring, version }) =>
  versionOf(key, version)
    ? (await keyObject({ key, ring })).export({ type: "spki", format: "pem" })
    : undefined;

const publicKeys = async ({ key, ring }) => [
  {
    ...(await keyObject({ key, ring })).export({ format: "jwk" }),
    use: "sig",
    kid: `${key}-${VERSION}`,
  },
];

const verify =
  ({ key, ring }) =>
  async ({ message, signature, keyId, algorithm, format = "base64" }) => {
    if (keyId != `${key}-${VERSION}`) return false;
    const publicKey = await keyObject({ key, ring });
    return (
      publicKey.asymmetricKeyType.toUpperCase() == algorithm &&
      crypto.verify(
        null,
        Buffer.from(message),
        publicKey,
        Buffer.from(signature, format),
      )
    );
  };

export default {
  // Every key of every ring already exists.
  createKey: async () => {},
  decrypt,
  encrypt,
  publicKey,
  publicKeys,
  sign,
  signer,
  verify,
};
