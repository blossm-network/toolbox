import deps from "./deps.js";

const createKeyIfNeeded = async ({ key, project, ring, location }) => {
  try {
    await deps.createKey({ id: key, project, ring, location });
  } catch (err) {
    if (err.code !== 6) throw err;
  }
};

const get = async (
  key,
  {
    project = process.env.GCP_PROJECT,
    ring = process.env.GCP_KMS_SECRET_BUCKET_KEY_RING,
    location = process.env.GCP_KMS_SECRET_BUCKET_KEY_LOCATION,
    bucket = process.env.GCP_SECRET_BUCKET,
  } = {},
) => {
  const encrypted = await deps.downloadBuffer({
    bucket,
    file: `${key}.txt.encrypted`,
  });
  return deps.decrypt({
    message: encrypted.toString().trim(),
    ring,
    key,
    location,
    project,
  });
};

const create = async (
  key,
  message,
  {
    project = process.env.GCP_PROJECT,
    ring = process.env.GCP_KMS_SECRET_BUCKET_KEY_RING,
    location = process.env.GCP_KMS_SECRET_BUCKET_KEY_LOCATION,
    bucket = process.env.GCP_SECRET_BUCKET,
  } = {},
) => {
  await createKeyIfNeeded({ key, project, ring, location });
  const ciphertext = await deps.encrypt({
    message,
    key,
    ring,
    location,
    project,
  });
  await deps.uploadBuffer({
    buffer: Buffer.from(ciphertext),
    bucket,
    destination: `${key}.txt.encrypted`,
  });
};

export default { get, create };
