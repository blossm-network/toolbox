import ensureResource from "./ensure_resource.js";
import subscriptionName from "./subscription_name.js";

// A subscription that pushes one action's events to a service, or, given
// `pull`, one that holds a topic's messages until they are pulled.
//
// What follows `region` is stated only where delivery differs from a
// projection's: a `path` under the service, a longer `ackDeadline`, the
// seconds to wait before a failed push is sent again (`retry`), where a
// message goes after too many attempts (`deadLetter`), and `sameEndpoint` to
// refuse a subscription of this name that pushes somewhere else.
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
  ackDeadline = 60,
  retry,
  deadLetter,
  sameEndpoint = false,
  pull,
}) => {
  const subscription =
    pull?.name ??
    subscriptionName({
      name,
      context,
      procedure,
      operationHash,
      topic: `${storeAction}.${storeDomain}.${storeService}`,
    });
  const endpoint = `https://${serviceName}-${computeUrlId}.${region}.run.app`;
  return ensureResource({
    describe: [
      "pubsub",
      "subscriptions",
      "describe",
      subscription,
      `--project=${project}`,
      ...(sameEndpoint ? ["--format=value(pushConfig.pushEndpoint)"] : []),
    ],
    create: [
      "pubsub",
      "subscriptions",
      "create",
      subscription,
      `--topic=${pull?.topic ?? `${storeAction}.${storeDomain}.${storeService}`}`,
      ...(pull
        ? []
        : [
            `--push-endpoint=${endpoint}${path}`,
            // Cloud Run takes a token made out to the service's address,
            // whatever path the push goes to.
            `--push-auth-token-audience=${endpoint}`,
            `--push-auth-service-account=cloud-run-pubsub-invoker@${project}.iam.gserviceaccount.com`,
          ]),
      `--topic-project=${project}`,
      "--expiration-period=never",
      `--ack-deadline=${ackDeadline}`,
      ...(retry
        ? [`--min-retry-delay=${retry.min}s`, `--max-retry-delay=${retry.max}s`]
        : []),
      ...(deadLetter
        ? [
            `--dead-letter-topic=${deadLetter.topic}`,
            `--dead-letter-topic-project=${project}`,
            `--max-delivery-attempts=${deadLetter.maxDeliveryAttempts}`,
          ]
        : []),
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
    ...(sameEndpoint && { expected: `${endpoint}${path}` }),
  });
};
