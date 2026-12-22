import { declaredKeys, gateways } from "@blossm/gcp-project-contract";
import hash from "@blossm/operation-hash";
import operationShortName from "@blossm/operation-short-name";

import addIamPolicyBinding from "./steps/add_iam_policy_binding.js";
import grantBucketRead from "./steps/grant_bucket_read.js";

// The access a deployed procedure needs from its callers, on its callees and
// on the keys it declares and the buckets it reads,
// granted by its own build. A service that queues tasks also needs leave to
// act as itself, since its tasks carry its own identity. That one grant is on
// a service account, which a build has no authority over, so the deployer
// makes it before the build starts. Every binding is additive, so a redeploy repeats
// them without effect. The event store renders its own bindings.

// The only procedures whose generated service enqueues tasks.
const enqueuingProcedures = ["command", "projection"];

const identity = ({ name, domain, service, context, procedure }) =>
  [name, domain, service, context, procedure].filter(Boolean);

// Queue names as the rpc clients address them.
const queue = ({ name, domain, service, context, procedure }) => {
  switch (procedure) {
    case "event-store":
      return `event-store-${service}-${domain}`;
    case "command":
      return `command-${service}-${domain}-${name}`;
    case "view-store":
      return `view-store${context ? `-${context}` : ""}-${name}`;
  }
};

// What a procedure declares it does with a key, as the roles that allow it.
// Both signers and verifiers list enabled key versions via `roles/cloudkms.viewer`
// (which reads no key material): signers to pick the newest version, and
// verifiers to reject unknown kids locally without calling getPublicKey.
const keyRoles = {
  sign: ["roles/cloudkms.signer", "roles/cloudkms.viewer"],
  verify: ["roles/cloudkms.publicKeyViewer", "roles/cloudkms.viewer"],
  encrypt: ["roles/cloudkms.cryptoKeyEncrypter"],
  decrypt: ["roles/cloudkms.cryptoKeyDecrypter"],
};

// The declared use of each key, granted to one member. The build identity
// takes the same grants ahead of the suites, which use the real keys. The
// keys are taken only as the project contract takes a declaration, as
// `blossm project check` and `blossm project setup` do: nothing but a name
// of its kind goes into a command.
export const keyBindings = ({ keys, member, project }) =>
  declaredKeys(keys, "blossm.yaml").flatMap(
    ({ ring, name: key, location, use }) => {
      return keyRoles[use].map((role) =>
        addIamPolicyBinding({
          group: ["kms", "keys"],
          name: key,
          flags: [
            `--keyring=${ring}`,
            `--location=${location}`,
            "--condition=None",
          ],
          member,
          role,
          project,
        }),
      );
    },
  );

// The buckets a procedure reads: the secrets bucket if it declares it decrypts
// a secret, the roles bucket if a route of its looks roles up.
export const bucketBindings = ({
  keys = [],
  readsRoles,
  secretBucket,
  secretBucketKeyRing,
  rolesBucket,
  member,
  project,
}) =>
  [
    ...(secretBucket &&
    keys.some((k) => k.ring == secretBucketKeyRing && k.use == "decrypt")
      ? [secretBucket]
      : []),
    ...(rolesBucket && readsRoles ? [rolesBucket] : []),
  ].map((bucket) => grantBucketRead({ bucket, member, project }));

export default ({
  procedure,
  keys = [],
  buckets = {},
  name,
  context,
  callees = [],
  cloudRun: { serviceAccount } = {},
  serviceName,
  region,
  project,
}) => {
  if (procedure == "event-store") return [];
  const invoke = (target, member) =>
    addIamPolicyBinding({
      group: ["run", "services"],
      name: target,
      flags: [`--region=${region}`, "--platform=managed", "--condition=None"],
      member,
      role: "roles/run.invoker",
      project,
    });
  const queues = enqueuingProcedures.includes(procedure)
    ? [
        ...callees
          .filter(({ queued }) => queued !== false)
          .map(queue)
          .filter(Boolean),
        // A projection continues its own play and chunked replay through its queues.
        ...(procedure == "projection"
          ? [
              `projection${context ? `-${context}` : ""}-${name}-play`,
              `projection${context ? `-${context}` : ""}-${name}-replay`,
            ]
          : []),
      ]
    : [];
  return [
    // The check-in job, and a task the service queues for itself, arrive as
    // the service's own identity. A task another service queues arrives as
    // that service, which holds its own invoker grant below. A public gateway
    // has no invoker check to pass.
    ...(gateways.includes(procedure)
      ? []
      : [invoke(serviceName, serviceAccount)]),
    ...callees.map((callee) =>
      invoke(
        `${region}-${operationShortName(identity(callee))}-${hash(
          ...identity(callee),
        )}`,
        serviceAccount,
      ),
    ),
    ...queues.map((target) =>
      addIamPolicyBinding({
        group: ["tasks", "queues"],
        name: target,
        flags: [`--location=${region}`],
        member: serviceAccount,
        role: "roles/cloudtasks.enqueuer",
        project,
      }),
    ),
    ...keyBindings({ keys, member: serviceAccount, project }),
    ...bucketBindings({
      ...buckets,
      keys,
      member: serviceAccount,
      project,
    }),
  ];
};
