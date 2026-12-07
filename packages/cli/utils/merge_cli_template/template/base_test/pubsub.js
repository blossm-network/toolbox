import createPublication from "@blossm/event-store-create-publication";

// What Pub/Sub pushes to a subscriber for an event: the notice the event store
// publishes for it, made by the store's own builder, inside a push message.
export default (event) => ({
  message: {
    data: Buffer.from(JSON.stringify(createPublication(event).data)).toString(
      "base64",
    ),
  },
});
