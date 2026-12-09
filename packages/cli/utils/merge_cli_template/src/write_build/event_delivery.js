import addPubSubPolicy from "./steps/add_pubsub_policy.js";
import addIamPolicyBinding from "./steps/add_iam_policy_binding.js";
import createPubsubTopic from "./steps/create_pubsub_topic.js";
import createPubsubSubscription from "./steps/create_pubsub_subscription.js";
import subscriptionName from "./steps/subscription_name.js";
import eventSubscriptions from "./event_subscriptions.js";
import eventRules, { commandDelivery, deadLetters } from "../event_rules.js";

// Pub/Sub's own account in the project the build is submitted to, whose
// number Cloud Build substitutes. It is what moves a notice to the
// dead-letter topic and takes it off the subscription that kept failing.
const pubsubAgent =
  "service-${PROJECT_NUMBER}@gcp-sa-pubsub.iam.gserviceaccount.com";

// What a command that runs on events asks of Pub/Sub: leave for a push to
// reach it, the project's dead-letter topic and the subscription that holds
// what lands there, and one subscription per event, each pushed to the path
// `pathFn` gives its rule. `subscriber` is what names the procedure and its
// service. A procedure without `events` asks for none of it.
export default ({ events, subscriber, pathFn }) => {
  if (!events?.length) return [];
  const { name, operationHash, serviceName, procedure, region, project } =
    subscriber;
  return [
    addPubSubPolicy({ region, serviceName, project }),
    createPubsubTopic({ name: deadLetters, project }),
    createPubsubSubscription({
      pull: { name: deadLetters, topic: deadLetters },
      // Long enough to send a pulled notice again before acknowledging it.
      ackDeadline: commandDelivery.ackDeadline,
      project,
    }),
    addIamPolicyBinding({
      group: ["pubsub", "topics"],
      name: deadLetters,
      member: pubsubAgent,
      role: "roles/pubsub.publisher",
      project,
    }),
    ...eventSubscriptions({
      events,
      subscriber,
      pathFn,
      policy: {
        ackDeadline: commandDelivery.ackDeadline,
        retry: commandDelivery.retry,
        deadLetter: {
          topic: deadLetters,
          maxDeliveryAttempts: commandDelivery.maxDeliveryAttempts,
        },
      },
    }),
    ...eventRules(events).map(({ id }) =>
      addIamPolicyBinding({
        group: ["pubsub", "subscriptions"],
        // A rule's id is its topic's name.
        name: subscriptionName({ name, procedure, operationHash, topic: id }),
        member: pubsubAgent,
        role: "roles/pubsub.subscriber",
        project,
      }),
    ),
  ];
};
