import gcpKms from "@blossm/gcp-kms";
import gcpStorage from "@blossm/gcp-storage";

export default {
  decrypt: gcpKms.decrypt,
  encrypt: gcpKms.encrypt,
  createKey: gcpKms.createKey,
  downloadBuffer: gcpStorage.downloadBuffer,
  uploadBuffer: gcpStorage.uploadBuffer,
};
