import { createCipheriv, randomBytes } from "node:crypto";
import gcpPubsub from "@blossm/gcp-pubsub";
import eventStoreRpc from "@blossm/event-store-rpc";
import gcpKms from "@blossm/gcp-kms";
import gcpToken from "@blossm/gcp-token";
import gcpQueue from "@blossm/gcp-queue";

// Cloud-backed publication, block signing and block continuation.
const blockchainProducerKey = `producer`;
const blockchainKeyRing = `${process.env.SERVICE_NAME}-blockchain`;

export const publishFn = gcpPubsub.publish;

const producer = {
  key: blockchainProducerKey,
  ring: blockchainKeyRing,
  location: "global",
  project: process.env.GCP_PROJECT,
};

// A block carries the public key of the version that signed it, so both come
// from one lookup. ponytail: the version is fixed for the life of an
// instance, so a rotated key is picked up by new instances.
let signing;
const signer = () => (signing ||= gcpKms.signer(producer));

export const signFn = async (message) => (await signer()).signFn(message);

// Envelope encryption: AES-256-GCM encrypts arbitrary-sized payloads locally
// and Cloud KMS wraps only the 32-byte DEK, avoiding KMS's 64 KiB plaintext cap.
export const encryptFn = async (message) => {
  const dek = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dek, iv);
  const ct = Buffer.concat([
    cipher.update(Buffer.from(message, "utf8")),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const wrappedDek = await gcpKms.encrypt({
    message: dek,
    key: "private",
    ring: blockchainKeyRing,
    location: "global",
    project: process.env.GCP_PROJECT,
    format: "base64",
  });
  return Buffer.from(
    JSON.stringify({
      v: 1,
      alg: "aes-256-gcm",
      dek: wrappedDek,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ct: ct.toString("base64"),
    }),
  ).toString("base64");
};

export const createBlockFn = () =>
  eventStoreRpc({ domain: process.env.DOMAIN, service: process.env.SERVICE })
    .set({
      token: { internalFn: gcpToken },
      enqueue: { fn: gcpQueue.enqueue },
    })
    .createBlock();

let blockPublisherPublicKey;

export const blockPublisherPublicKeyFn = async () =>
  (blockPublisherPublicKey ||= await gcpKms.publicKey({
    ...producer,
    version: (await signer()).keyId,
  }));
