import deps from "./deps.js";

export default ({ name, context, region = process.env.GCP_REGION }) => {
  const play =
    ({
      token: { internalFn: internalTokenFn } = {},
      enqueue: { fn: enqueueFn, wait: enqueueWait } = {},
    } = {}) =>
    ({ root, domain, service, generation }) =>
      deps
        .rpc({
          region,
          operationNameComponents: [
            name,
            ...(context ? [context] : []),
            "projection",
          ],
        })
        // A play without a notice is a replay's, and carries its generation.
        .post({ root, domain, service, generation })
        //TODO this line is ugly. The generic rpc package needs love.
        .in({})
        .with({
          ...(internalTokenFn && { internalTokenFn }),
          ...(enqueueFn && {
            enqueueFn: enqueueFn({
              queue: `projection${context ? `-${context}` : ""}-${name}-play`,
              ...(enqueueWait && { wait: enqueueWait }),
            }),
          }),
        });
  const replay =
    ({
      token: { internalFn: internalTokenFn } = {},
      enqueue: { fn: enqueueFn, wait: enqueueWait } = {},
    } = {}) =>
    ({ generation, storeIndex, cursor, batchSize, taskName } = {}) =>
      deps
        .rpc({
          region,
          operationNameComponents: [
            name,
            ...(context ? [context] : []),
            "projection",
          ],
        })
        .post({
          ...(generation != undefined && { generation }),
          ...(storeIndex != undefined && { storeIndex }),
          ...(cursor !== undefined && { cursor }),
          ...(batchSize != undefined && { batchSize }),
        })
        .in({})
        .with({
          path: "/replay",
          ...(internalTokenFn && { internalTokenFn }),
          ...(enqueueFn && {
            enqueueFn: enqueueFn({
              queue: `projection${context ? `-${context}` : ""}-${name}-replay`,
              ...(enqueueWait && { wait: enqueueWait }),
              ...(taskName && { taskName }),
            }),
          }),
        });
  return {
    set: ({ token, enqueue }) => {
      return {
        play: play({ token, enqueue }),
        replay: replay({ token, enqueue }),
      };
    },
    play: play(),
    replay: replay(),
  };
};
