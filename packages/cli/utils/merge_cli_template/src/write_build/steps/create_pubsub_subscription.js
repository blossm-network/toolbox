import ensureResource from "./ensure_resource.js";
import subscriptionName from "./subscription_name.js";

// A subscription that pushes one action's events to a service, or, given
// `pull`, one that holds a topic's messages until they are pulled.
//
// What follows `region` is stated only where delivery differs from a
// projection's: a `path` under the service, a longer `ackDeadline`, the
// seconds to wait before a failed push is sent again (`retry`), and where a
// message goes after too many attempts (`deadLetter`).
//
// A subscription of this name that is already there is reused only if it is
// on the same topic and, for a push, pushes to the same place.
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
            `--push-auth-service-account=cloud-run-pubsub-invoker@${project}.iam.gserviceaccount.com`,
          ]),
      `--topic-project=${project}`,
      "--expiration-period=never",
      // The longest Pub/Sub keeps a message nobody has acknowledged.
      ...(pull ? ["--message-retention-duration=31d"] : []),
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
    expected: `projects/${project}/topics/${topic}${
      pull ? "" : ` ${endpoint}${path}`
    }`,
  });
};
