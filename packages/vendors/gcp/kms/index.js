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
  return result.plaintext.toString();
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

// A token names the key and version that signed it ("access-2"), so a kid is
// untrusted text until it matches the expected key and a positive version.
const isVersion = (version) => /^[1-9]\d{0,5}$/.test(`${version}`);

const parseKeyId = (key, keyId) => {
  if (typeof keyId != "string" || !keyId.startsWith(`${key}-`)) return;
  const version = keyId.slice(key.length + 1);
  return isVersion(version) ? version : undefined;
};

const parsePublicKeyVersion = (key, version) => {
  if (typeof version == "string" && version.startsWith(`${key}-`))
    return parseKeyId(key, version);
  return isVersion(version) ? String(version) : undefined;
};

// "PQ_SIGN_ML_DSA_65" is "ML-DSA-65" everywhere outside KMS.
const mlDsa = (algorithm) =>
  /^PQ_SIGN_(ML_DSA_\d+)$/.exec(`${algorithm}`)?.[1].replace(/_/g, "-");

const fetchPublicKeyJwk = async ({ key, ring, location, version, project }) => {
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
  return {
    kty: "AKP",
    alg,
    use: "sig",
    kid: `${key}-${version}`,
    pub: Buffer.from(found.publicKey.data).toString("base64url"),
  };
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

const keyVersions = new Map();

// Cached enabled ML-DSA version numbers per key (5-min TTL), shared by both
// signer() and publicKey() so unknown or disabled kids are rejected locally
// without calling getPublicKey on KMS.
const listEnabledVersions = async ({ key, ring, location, project }) => {
  const parent = getClient().cryptoKeyPath(project, location, ring, key);
  let cached = keyVersions.get(parent);
  if (!cached || Date.now() - cached.at >= FIVE_MINUTES) {
    const [versions] = await getClient().listCryptoKeyVersions({ parent });
    const enabled = new Set(
      versions
        .filter(({ state, algorithm }) => state == "ENABLED" && mlDsa(algorithm))
        .map(({ name }) => `${Number(name.split("/").pop())}`),
    );
    cached = { enabled, at: Date.now() };
    keyVersions.delete(parent);
    if (keyVersions.size >= MAX_CACHED)
      keyVersions.delete(keyVersions.keys().next().value);
    keyVersions.set(parent, cached);
  }
  return { parent, enabled: cached.enabled };
};

// Signs with the key's newest enabled ML-DSA version and says which that is,
// so a key rotates by adding a version: signers move to it within five
// minutes and nothing is redeployed.
const signer = async ({ key, ring, location, project }) => {
  const { parent, enabled } = await listEnabledVersions({
    key,
    ring,
    location,
    project,
  });
  const numbers = [...enabled].map(Number);
  if (!numbers.length)
    throw new Error(`${parent} has no enabled ML-DSA version to sign with.`);
  const version = `${Math.max(...numbers)}`;
  return {
    keyId: `${key}-${version}`,
    signFn: (message) =>
      sign({ message, key, ring, location, version, project }),
  };
};

// Separate bounded caches so negative lookups can never evict active keys.
const positiveKeys = new Map();
const negativeKeys = new Map();

const cachePut = (map, id, entry) => {
  map.delete(id);
  if (map.size >= MAX_CACHED) map.delete(map.keys().next().value);
  map.set(id, entry);
};

// Returns `{ jwk, pem, keyObject }` for an enabled ML-DSA version, or undefined.
const resolvePublicKey = async ({ key, ring, location, version, project }) => {
  if (!isVersion(version)) return;
  const { enabled } = await listEnabledVersions({
    key,
    ring,
    location,
    project,
  });
  const versionText = String(version);
  if (!enabled.has(versionText)) return;

  const id = [project, location, ring, key, versionText].join("/");
  const now = Date.now();
  const hit = positiveKeys.get(id);
  if (hit && now - hit.at < FIVE_MINUTES) return hit;

  const miss = negativeKeys.get(id);
  if (miss && now - miss.at < FIVE_MINUTES) return;

  const jwk = await fetchPublicKeyJwk({
    key,
    ring,
    location,
    version: versionText,
    project,
  });
  if (!jwk) {
    cachePut(negativeKeys, id, { at: Date.now() });
    return;
  }
  const keyObject = deps.crypto.createPublicKey({
    format: "jwk",
    key: { kty: jwk.kty, alg: jwk.alg, pub: jwk.pub },
  });
  const entry = {
    jwk,
    pem: keyObject.export({ type: "spki", format: "pem" }),
    keyObject,
    at: Date.now(),
  };
  negativeKeys.delete(id);
  cachePut(positiveKeys, id, entry);
  return entry;
};

// The PEM of an ML-DSA key version, or nothing for a version that cannot
// vouch for anything: no such number, not enabled, or another algorithm.
// Accepts either a namespaced kid ("producer-1") or a bare positive version.
const publicKey = async ({ key, ring, location, version, project }) => {
  const parsed = parsePublicKeyVersion(key, version);
  if (!parsed) return;
  return (await resolvePublicKey({ key, ring, location, version: parsed, project }))
    ?.pem;
};

// All enabled ML-DSA versions of a key as AKP JWKs (newest version first),
// ready to serve from `/.well-known/jwks.json`.
const publicKeys = async ({ key, ring, location, project }) => {
  const { enabled } = await listEnabledVersions({
    key,
    ring,
    location,
    project,
  });
  const versions = [...enabled].sort((a, b) => Number(b) - Number(a));
  const resolved = await Promise.all(
    versions.map((version) =>
      resolvePublicKey({ key, ring, location, version, project }),
    ),
  );
  return resolved.filter(Boolean).map(({ jwk }) => jwk);
};

// Verifies against the namespaced kid ("access-2") a signature names. Any
// enabled version of the named key is trusted. `algorithm` is the one the
// caller accepts, such as "ML-DSA-65".
const verify =
  ({ key, ring, location, project }) =>
  async ({ message, signature, keyId, algorithm, format = "base64" }) => {
    const version = parseKeyId(key, keyId);
    if (!version) return false;
    const resolved = await resolvePublicKey({
      key,
      ring,
      location,
      version,
      project,
    });
    if (!resolved) return false;
    return (
      resolved.keyObject.asymmetricKeyType.toUpperCase() == algorithm &&
      deps.crypto.verify(
        null,
        Buffer.from(message),
        resolved.keyObject,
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
  publicKeys,
  sign,
  signer,
  verify,
};
