export default async ({ payload, context, commandFn }) => {
  await commandFn({
    name: "open",
    domain: "account",
    service: context.account.service,
    network: context.account.network,
    root: context.account.root,
    payload: {},
  });
  return { events: [{ action: "chirp", payload, correctNumber: 0 }] };
};
