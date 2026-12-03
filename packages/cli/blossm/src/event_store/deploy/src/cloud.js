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

export const encryptFn = (message) =>
  gcpKms.encrypt({
    message,
    key: "private",
    ring: blockchainKeyRing,
    location: "global",
    project: process.env.GCP_PROJECT,
    format: "base64",
  });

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
