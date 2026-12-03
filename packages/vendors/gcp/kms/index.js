import deps from "./deps.js";

let client;
// Construct on use: recent compatible SDKs start credential discovery in the constructor.
const getClient = () => (client ||= new deps.Client());

const createKey = async ({ id, ring, project, location }) => {
  const parent = getClient().keyRingPath(project, location, ring);
  await getClient().createCryptoKey({
    parent,
    cryptoKeyId: id,
    cryptoKey: {
      purpose: "ENCRYPT_DECRYPT",
    },
  });
};

const decrypt = async ({ message, key, ring, location, project }) => {
  const name = getClient().cryptoKeyPath(project, location, ring, key);
  const [result] = await getClient().decrypt({
    name,
    ciphertext: Buffer.from(message, "base64"),
  });
  return result.plaintext.toString().trim();
};

const encrypt = async ({
  message,
  key,
  ring,
  location,
  project,
  format = "base64",
}) => {
  const name = getClient().cryptoKeyPath(project, location, ring, key);
  const [result] = await getClient().encrypt({
    name,
    plaintext: Buffer.from(message),
  });
  return result.ciphertext.toString(format).trim();
};

const FIVE_MINUTES = 5 * 60 * 1000;
const MAX_CACHED = 100;

// A token names the version that signed it, so a version is a stranger's text
// until it reads as a number.
const isVersion = (version) => /^[1-9]\d{0,5}$/.test(version);

// "PQ_SIGN_ML_DSA_65" is "ML-DSA-65" everywhere outside KMS.
const mlDsa = (algorithm) =>
  /^PQ_SIGN_(ML_DSA_\d+)$/.exec(`${algorithm}`)?.[1].replace(/_/g, "-");

const fetchPublicKey = async ({ key, ring, location, version, project }) => {
  if (!isVersion(version)) return;
  let found;
  try {
    [found] = await getClient().getPublicKey({
      name: getClient().cryptoKeyVersionPath(
        project,
        location,
        ring,
        key,
        version,
      ),
      // KMS gives a post-quantum key as its bare bytes, not as PEM.
      publicKeyFormat: "NIST_PQC",
    });
  } catch (e) {
    // INVALID_ARGUMENT, NOT_FOUND and FAILED_PRECONDITION describe the
    // version. Anything else is KMS failing, which must not read as a no.
    if ([3, 5, 9].includes(e.code)) return;
    throw e;
  }
  const alg = mlDsa(found.algorithm);
  if (!alg) return;
  return deps.crypto
    .createPublicKey({
      format: "jwk",
      key: {
        kty: "AKP",
        alg,
        pub: Buffer.from(found.publicKey.data).toString("base64url"),
      },
    })
    .export({ type: "spki", format: "pem" });
};

// ML-DSA signs the message itself: there is no digest to make first.
const sign = async ({
  message,
  format = "base64",
  key,
  ring,
  location,
  version,
  project,
}) => {
  const [{ signature }] = await getClient().asymmetricSign({
    name: getClient().cryptoKeyVersionPath(
      project,
      location,
      ring,
      key,
      version,
    ),
    data: Buffer.from(message),
  });

  return Buffer.from(signature).toString(format);
};

const newest = new Map();

// Signs with the key's newest enabled ML-DSA version and says which that is,
// so a key rotates by adding a version: signers move to it within five
// minutes and nothing is redeployed.
const signer = async ({ key, ring, location, project }) => {
  const parent = getClient().cryptoKeyPath(project, location, ring, key);
  let cached = newest.get(parent);
  if (!cached || Date.now() - cached.at >= FIVE_MINUTES) {
    const [versions] = await getClient().listCryptoKeyVersions({ parent });
    const numbers = versions
      .filter(({ state, algorithm }) => state == "ENABLED" && mlDsa(algorithm))
      .map(({ name }) => Number(name.split("/").pop()));
    if (!numbers.length)
      throw new Error(`${parent} has no enabled ML-DSA version to sign with.`);
    cached = { version: `${Math.max(...numbers)}`, at: Date.now() };
    newest.set(parent, cached);
  }
  const { version } = cached;
  return {
    keyId: version,
    signFn: (message) =>
      sign({ message, key, ring, location, version, project }),
  };
};

const publicKeys = new Map();

// The PEM of an ML-DSA key version, or nothing for a version that cannot
// vouch for anything: no such number, not enabled, or another algorithm.
// Either answer is kept for five minutes, so a disabled version stops
// vouching within five minutes and a made-up number costs one request.
const publicKey = async ({ key, ring, location, version, project }) => {
  const id = [project, location, ring, key, version].join("/");
  let cached = publicKeys.get(id);
  if (!cached || Date.now() - cached.at >= FIVE_MINUTES) {
    cached = {
      pem: await fetchPublicKey({ key, ring, location, version, project }),
      at: Date.now(),
    };
    publicKeys.delete(id);
    if (publicKeys.size >= MAX_CACHED)
      publicKeys.delete(publicKeys.keys().next().value);
    publicKeys.set(id, cached);
  }
  return cached.pem;
};

// Verifies against the version a signature names. Any enabled version of the
// key is trusted. `algorithm` is the one the caller accepts, such as
// "ML-DSA-65".
const verify =
  ({ key, ring, location, project }) =>
  async ({ message, signature, keyId, algorithm, format = "base64" }) => {
    const pem = await publicKey({
      key,
      ring,
      location,
      version: keyId,
      project,
    });
    if (!pem) return false;
    const keyObject = deps.crypto.createPublicKey(pem);
    return (
      keyObject.asymmetricKeyType.toUpperCase() == algorithm &&
      deps.crypto.verify(
        null,
        Buffer.from(message),
        keyObject,
        Buffer.from(signature, format),
      )
    );
  };

export default {
  get __client() {
    return getClient();
  },
  createKey,
  decrypt,
  encrypt,
  publicKey,
  sign,
  signer,
  verify,
};
