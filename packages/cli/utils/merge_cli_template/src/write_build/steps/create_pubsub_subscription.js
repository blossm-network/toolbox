import { pushIdentity } from "@blossm/gcp-project-contract";

import ensureResource from "./ensure_resource.js";
import subscriptionName from "./subscription_name.js";
import { delivery, deadLetters } from "../../event_rules.js";

// A subscription that pushes one action's events to a service, or, given
// `pull`, one that holds a topic's messages until they are pulled.
//
// Every push is delivered the one way `delivery` states: a `path` under the
// service is all that differs between procedures. A notice that keeps
// failing is moved to the project's dead-letter topic.
//
// A subscription of this name that is already there is kept only if it is
// on the same topic and, for a push, pushes to the same place. Its delivery
// is then set to what is stated here, so a redeploy brings an older
// subscription up to date.
export default ({
  name,
  context,
  domain,
  service,
  operationHash,
  serviceName,
  storeDomain,
  storeService,
  storeAction,
  procedure,
  computeUrlId,
  project,
  region,
  path = "",
  pull,
}) => {
  const topic = pull?.topic ?? `${storeAction}.${storeDomain}.${storeService}`;
  const subscription =
    pull?.name ??
    subscriptionName({
      name,
      context,
      procedure,
      operationHash,
      topic,
    });
  const endpoint = `https://${serviceName}-${computeUrlId}.${region}.run.app`;
  // What a redeploy sets again on a subscription that is already there.
  const policy = [
    "--expiration-period=never",
    // Dead letters are kept the longest Pub/Sub keeps a message nobody has
    // acknowledged. A push is kept for Pub/Sub's own default, stated so that
    // it is the same on every subscription.
    `--message-retention-duration=${pull ? "31d" : "7d"}`,
    `--ack-deadline=${delivery.ackDeadline}`,
    ...(pull
      ? []
      : [
          `--min-retry-delay=${delivery.retry.min}s`,
          `--max-retry-delay=${delivery.retry.max}s`,
          `--dead-letter-topic=${deadLetters}`,
          `--dead-letter-topic-project=${project}`,
          `--max-delivery-attempts=${delivery.maxDeliveryAttempts}`,
        ]),
  ];
  return ensureResource({
    describe: [
      "pubsub",
      "subscriptions",
      "describe",
      subscription,
      `--project=${project}`,
      pull
        ? "--format=value(topic)"
        : '--format=value[separator=" "](topic,pushConfig.pushEndpoint)',
    ],
    create: [
      "pubsub",
      "subscriptions",
      "create",
      subscription,
      `--topic=${topic}`,
      ...(pull
        ? []
        : [
            `--push-endpoint=${endpoint}${path}`,
            // Cloud Run takes a token made out to the service's address,
            // whatever path the push goes to.
            `--push-auth-token-audience=${endpoint}`,
            `--push-auth-service-account=${pushIdentity(project)}`,
          ]),
      `--topic-project=${project}`,
      ...policy,
      `--project=${project}`,
      ...(pull
        ? []
        : [
            `--labels=${Object.entries({
              procedure,
              hash: operationHash,
              ...(context && { context }),
              ...(domain && { domain }),
              ...(service && { service }),
              name,
              "store-domain": storeDomain,
              "store-service": storeService,
            })
              .map(([key, value]) => `${key}=${value}`)
              .join(",")}`,
          ]),
      "--quiet",
    ],
    update: [
      "pubsub",
      "subscriptions",
      "update",
      subscription,
      ...policy,
      `--project=${project}`,
      "--quiet",
    ],
    expected: `projects/${project}/topics/${topic}${
      pull ? "" : ` ${endpoint}${path}`
    }`,
  });
};
