import stub from "./stub.js";

// Stands in for @blossm/gcp-storage. The one thing a procedure reads from a
// bucket at runtime is the roles its gateways check, which the run's stub
// server serves from the workspace's roles.yaml files. Nothing is uploaded.
const unavailable = (name) => async () => {
  throw new Error(`gcp-storage ${name} is not available in a hermetic test.`);
};

export default {
  downloadContents: async ({ bucket }) =>
    (await stub("/storage/contents", { bucket })).files.map((file) =>
      Buffer.from(file, "base64"),
    ),
  upload: unavailable("upload"),
  download: unavailable("download"),
  uploadBuffer: unavailable("uploadBuffer"),
  downloadBuffer: unavailable("downloadBuffer"),
};
