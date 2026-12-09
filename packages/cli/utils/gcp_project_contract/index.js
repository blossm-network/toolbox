// What a Google Cloud project holds before a Blossm procedure can be deployed
// to it. Each fixed name is said here once: the builds a deployment
// generates, `blossm secret create` and `blossm project` all read it from
// here, so what a project is set up with is what a deployment asks for.

// A service account's address from its name in a project.
export const serviceAccount = (name, project) =>
  `${name}@${project}.iam.gserviceaccount.com`;

// The identities every project has under the same name. A procedure's own
// runtime identity is not one of them: its deployment creates it.
export const identities = {
  // Runs every build: tests, pushes the image, deploys and reconciles.
  build: "blossm-build",
  // What Pub/Sub presents when it pushes an event to a service.
  push: "cloud-run-pubsub-invoker",
};

export const pushIdentity = (project) =>
  serviceAccount(identities.push, project);

// The accounts Google makes when an API is enabled, by the project's number,
// and the role each is given then. Nothing here grants or replaces them.
export const serviceAgents = {
  pubsub: {
    member: (projectNumber) =>
      `service-${projectNumber}@gcp-sa-pubsub.iam.gserviceaccount.com`,
    role: "roles/pubsub.serviceAgent",
  },
};

// The key ring that holds one key per secret `blossm secret create` stores.
export const secretsRing = { name: "secrets-bucket", location: "global" };
