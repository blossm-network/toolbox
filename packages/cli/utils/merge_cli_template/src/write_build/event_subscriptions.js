import eventRules from "../event_rules.js";
import createPubsubSubscription from "./steps/create_pubsub_subscription.js";

// One push subscription per event a procedure runs on, each to the topic its
// event store publishes that action to. `subscriber` is what names the
// procedure and its service. `pathFn` gives the path a rule is pushed to;
// without it a rule is pushed to the service's root, as a projection's is.
export default ({ events, subscriber, pathFn }) =>
  eventRules(events).map((rule) =>
    createPubsubSubscription({
      ...subscriber,
      storeDomain: rule.domain,
      storeService: rule.service,
      storeAction: rule.action,
      ...(pathFn && { path: pathFn(rule) }),
    }),
  );
