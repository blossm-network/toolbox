import projection from "@blossm/projection";
import projectionRpc from "@blossm/projection-rpc";
import command from "@blossm/command-rpc";
import fact from "@blossm/fact-rpc";
import gcpToken from "@blossm/gcp-token";
import nodeExternalToken from "@blossm/node-external-token";
import viewStore from "@blossm/view-store-rpc";
import eventStore from "@blossm/event-store-rpc";
import logger from "@blossm/logger";
import gcpSecret from "@blossm/gcp-secret";
import gcpQueue from "@blossm/gcp-queue";
import composeUpdate from "@blossm/compose-update";

import handlers from "./handlers.js";

import config from "./config.json" with { type: "json" };

const matchDelimiter = ".$.";

const PRINCIPAL_BATCH_SIZE = 100;
const KEY_BATCH_SIZE = 50;

const chunk = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

// The updates service builds the channel from these parts and from the network
// it knows the caller by, so a projection can only reach its own network's
// channels. Within the core network pushes enqueue onto Cloud Tasks so view
// writes never block on fan-out; satellites batch over HTTP to the core gateway.
const pushBatch = async ({
  context,
  principals,
  keys,
  view,
  id,
  trace,
  type,
}) => {
  const sameNetwork =
    process.env.CORE_NETWORK && process.env.CORE_NETWORK === process.env.NETWORK;
  try {
    await command({
      name: "push",
      domain: "updates",
      service: "system",
      network: process.env.CORE_NETWORK,
    })
      .set({
        token: {
          externalFn: nodeExternalToken,
          internalFn: gcpToken,
        },
        ...(sameNetwork && { enqueue: { fn: gcpQueue.enqueue } }),
      })
      .issue({
        ...(view && { view }),
        ...(trace && { trace }),
        id,
        type,
        name: process.env.NAME,
        ...(context && { context }),
        ...(principals?.length && { principals }),
        // Keys are values out of a view's body, reaching the channel name as
        // the text a subscriber puts in a query.
        ...(keys?.length && { keys: keys.map((k) => String(k)) }),
      });
  } catch (err) {
    logger.error("Failed to push updates.", { err });
  }
};

const pushToChannels = async ({
  context,
  groups,
  keys,
  view,
  id,
  trace,
  type,
}) => {
  const keyChunks = keys?.length ? chunk(keys, KEY_BATCH_SIZE) : [null];
  const tasks = [];

  if (context) {
    for (const keyChunk of keyChunks) {
      tasks.push(
        pushBatch({
          context,
          ...(keyChunk && { keys: keyChunk }),
          ...(view && { view }),
          id,
          ...(trace && { trace }),
          type,
        }),
      );
    }
  }

  // Each group's principals are asked of the group's own service and
  // network, deduplicated, and sent in bounded batches.
  const principals = [];
  const seenPrincipals = new Set();
  await Promise.all(
    (groups || []).map(async (group) => {
      try {
        await fact({
          name: "principals",
          domain: "group",
          service: group.service,
          network: group.network,
        })
          .set({
            token: {
              externalFn: nodeExternalToken,
              internalFn: gcpToken,
            },
          })
          .stream(
            async (principal) => {
              const idKey = JSON.stringify([
                principal?.root,
                principal?.service,
                principal?.network,
              ]);
              if (seenPrincipals.has(idKey)) return;
              seenPrincipals.add(idKey);
              principals.push(principal);
            },
            {
              root: group.root,
              query: {
                parallel: 100,
              },
            },
          );
      } catch (err) {
        logger.error("Failed to find a group's principals.", { err, group });
      }
    }),
  );

  if (principals.length) {
    for (const principalChunk of chunk(principals, PRINCIPAL_BATCH_SIZE)) {
      for (const keyChunk of keyChunks) {
        tasks.push(
          pushBatch({
            ...(context && { context }),
            principals: principalChunk,
            ...(keyChunk && { keys: keyChunk }),
            ...(view && { view }),
            id,
            ...(trace && { trace }),
            type,
          }),
        );
      }
    }
  }

  await Promise.all(tasks);
};

// What a mutation was worked out from: the aggregate that was played, as
// far as its last event, by the play of `generation`: 0 for a play that an
// event's notice started, or the generation of the replay that queued it.
// The view store keeps the greatest mark each row has taken from each root,
// the number compared before the generation, and takes only a greater one.
// So a reading of the root that arrives late changes no row and brings none
// back, what a replay writes outdoes what the same events wrote before, and
// what one reading wrote is not undone by another reading of the same
// events.
//
// The mark is the played root's and orders nothing else. What a handler
// reads of a fact, or of another root it replays, is not put in order by
// it: of two results worked out from the same events of the played root,
// whichever is taken first stays until a later replay works it out again.
const markOf = ({ aggregate, generation }) => ({
  network: aggregate.headers.network,
  service: aggregate.headers.service,
  domain: aggregate.headers.domain,
  root: aggregate.headers.root,
  number: aggregate.headers.lastEventNumber,
  generation,
});

const saveId = async ({
  aggregate,
  generation,
  id,
  query,
  update,
  arrayFilters,
  push,
  context,
}) => {
  const updateResponse = await viewStore({
    name: config.name,
    context: config.context,
  })
    .set({
      token: { internalFn: gcpToken },
      ...(context && {
        context: {
          [process.env.CONTEXT]: {
            root: context.root,
            service: context.service,
            network: context.network,
          },
        },
      }),
      ...(!push && { enqueue: { fn: gcpQueue.enqueue } }),
    })
    .update({
      id,
      update,
      ...(query && { query }),
      ...(arrayFilters && { arrayFilters }),
      ...(aggregate.groups && { groups: aggregate.groups }),
      mark: markOf({ aggregate, generation }),
      ...(aggregate.txIds && {
        trace: {
          domain: aggregate.headers.domain,
          service: aggregate.headers.service,
          txIds: aggregate.txIds,
        },
      }),
    });

  if (!push) return;

  // Successful writes provide a view; a failed condition returns 204 without one.
  const { view: newView, keys } = updateResponse.body || {};

  if (!newView) return;

  await pushToChannels({
    ...(newView.headers.context && { context: newView.headers.context }),
    ...(newView.headers.groups && { groups: newView.headers.groups }),
    view: newView,
    keys,
    id: newView.headers.id,
    trace: newView.headers.trace,
    type:
      newView.headers.created == newView.headers.modified ? "create" : "update",
  });
};

const deleteId = async ({ aggregate, generation, id, query, push, context }) => {
  const deleteResponse = await viewStore({
    name: config.name,
    context: config.context,
  })
    .set({
      token: { internalFn: gcpToken },
      ...(context && {
        context: {
          [process.env.CONTEXT]: {
            root: context.root,
            service: context.service,
            network: context.network,
          },
        },
      }),
      ...(!push && { enqueue: { fn: gcpQueue.enqueue } }),
    })
    .delete(id, {
      query,
      mark: markOf({ aggregate, generation }),
    });

  if (!push || !(deleteResponse?.body?.deletedCount > 0)) return;

  await pushToChannels({
    ...(context && {
      context: {
        root: context.root,
        domain: process.env.CONTEXT,
        service: context.service,
        network: context.network,
      },
    }),
    ...(aggregate.groups && { groups: aggregate.groups }),
    id,
    type: "delete",
  });
};

const replayIfNeeded = async ({
  replay,
  aggregateFn,
  readFactFn,
  update,
  query,
}) => {
  let fullUpdate = {
    ...update,
  };
  let fullQuery = {
    ...query,
  };

  let id;
  let del;

  // Must be synchronous
  for (const r of replay || []) {
    const aggregate = await aggregateFn({
      domain: r.domain,
      service: r.service,
      root: r.root,
      notFoundThrows: false,
    });

    if (!aggregate) {
      logger.warn("PROJECTION REPLAY AGGREGATE NOT FOUND: ", {
        replay,
        update,
        query,
      });
      continue;
    }

    const {
      id: replayId,
      query: replayQuery,
      update: replayUpdate,
      replay: replayReplay,
      del: replayDel,
      ops: replayOps = [],
    } = await handlers[r.service][r.domain]({
      state: aggregate.state,
      id: r.root,
      readFactFn,
      replayFlag: r.flag,
    });

    const {
      fullUpdate: recursiveFullUpdate,
      fullQuery: recursiveFullQuery,
      id: recursiveId,
      del: recursiveDel,
    } = await replayIfNeeded({
      aggregateFn,
      readFactFn,
      replay: replayReplay,
      update: {
        ...fullUpdate,
        ...replayUpdate,
      },
      query: {
        ...fullQuery,
        ...replayQuery,
      },
    });

    const composedUpdate = composeUpdate(
      replayOps.reduce(
        (result, op) => ({
          ...result,
          ...op.update,
        }),
        recursiveFullUpdate,
      ),
      replayOps.reduce(
        (result, op) => ({
          ...result,
          ...op.query,
        }),
        recursiveFullQuery,
      ),
      matchDelimiter,
    );

    if (recursiveId || replayId) id = recursiveId || replayId;
    if (recursiveDel || replayDel) del = true;

    fullUpdate = composedUpdate;
    fullQuery = {
      ...fullQuery,
      ...recursiveFullQuery,
    };
  }

  return { fullUpdate, fullQuery, id, del };
};

export default projection({
  // A handler is given the root's state and not the action that was played:
  // a row is to be worked out from the state alone, so that every play that
  // reads the same events works out the same row.
  mainFn: async ({ aggregate, generation, push, aggregateFn, readFactFn }) => {
    //Must be able to handle this aggregate.
    if (
      !handlers[aggregate.headers.service] ||
      !handlers[aggregate.headers.service][aggregate.headers.domain]
    )
      return;

    let {
      //A condition the view must meet for the operation to apply to it.
      query,
      //The changes to the body of the view.
      update,
      //The id of the view.
      id,
      //Events that need to be replayed.
      replay,
      //A context to be added to the view.
      context,
      //If arrayFilters should be applied.
      arrayFilters,
      //If the view should be deleted.
      del,
      //An optional array of operations, each with an `id` and any of
      //`query`, `update`, `arrayFilters` and `del`. Each is for a view of
      //its own.
      ops = [],
    } = await handlers[aggregate.headers.service][aggregate.headers.domain]({
      state: aggregate.state,
      id: aggregate.headers.root,
      readFactFn,
    });

    const {
      fullQuery,
      fullUpdate,
      id: replayId,
      del: replayDel,
    } = await replayIfNeeded({
      replay,
      aggregateFn,
      readFactFn,
      update,
      query,
    });

    ops.push({
      id: id || replayId,
      query: fullQuery,
      update: fullUpdate,
      arrayFilters,
      del: del || replayDel,
    });

    // Refused before anything is sent to the view store:
    // - An operation that names no view. Which views a query finds depends
    //   on what the view store holds when it is asked, and a later play that
    //   no longer finds a view leaves that view nothing later than this one.
    //   An operation with an id may have a query, as a condition on its view.
    // - Two operations for one view. They carry one mark, and a view takes a
    //   mark once, so one of them would be dropped. Put both in one update.
    const named = ops.filter(
      ({ id, query }) => id || Object.keys(query || {}).length,
    );
    if (named.some(({ id }) => !id))
      throw new Error(
        "A projection names, by its id, the view each of its operations is for.",
      );
    const ids = named.map(({ id }) => id);
    const twice = ids.find((id, index) => ids.indexOf(id) != index);
    if (twice != undefined)
      throw new Error(
        `A projection has one operation for each view, and has more for ${twice}.`,
      );

    const aggregateContext =
      process.env.CONTEXT &&
      (context ||
        (aggregate.context && aggregate.context[process.env.CONTEXT]));

    if (process.env.CONTEXT && !aggregateContext) return;

    await Promise.all(
      named.map(({ id, query, update, arrayFilters, del }) =>
        del
          ? deleteId({
              aggregate,
              generation,
              context: aggregateContext,
              id,
              query,
              push,
            })
          : saveId({
              aggregate,
              generation,
              context: aggregateContext,
              id,
              query,
              update: composeUpdate(update, query, matchDelimiter),
              ...(arrayFilters && { arrayFilters }),
              push,
            }),
      ),
    );
  },
  aggregateFn: async ({ root, domain, service, notFoundThrows = true }) => {
    const { body: aggregate } = await eventStore({ domain, service })
      .set({
        token: { internalFn: gcpToken },
      })
      .aggregate(root, { notFoundThrows });
    return aggregate;
  },
  readFactFn: async ({ name, domain, service, network, query, root }) => {
    const { body } = await fact({
      name,
      ...(domain && { domain }),
      service,
      ...(network && { network }),
    })
      .set({
        token: {
          internalFn: gcpToken,
        },
      })
      .read({ query, ...(root && { root }) });
    return body;
  },
  // One for each replay, from the view store, before any root is read.
  generationFn: async () => {
    const { body } = await viewStore({
      name: config.name,
      context: config.context,
    })
      .set({ token: { internalFn: gcpToken } })
      .replayGeneration();
    return body.generation;
  },
  playFn: ({ root, domain, service, generation }) =>
    projectionRpc({
      name: config.name,
      context: config.context,
    })
      .set({
        token: { internalFn: gcpToken },
        enqueue: { fn: gcpQueue.enqueue },
      })
      .play({ root, domain, service, generation }),
  enqueueReplayFn: ({ generation, storeIndex, cursor, batchSize, taskName }) =>
    projectionRpc({
      name: config.name,
      context: config.context,
    })
      .set({
        token: { internalFn: gcpToken },
        enqueue: { fn: gcpQueue.enqueue },
      })
      .replay({ generation, storeIndex, cursor, batchSize, taskName }),
  rootStreamFn: ({ fn, domain, service, after, limit, order }) =>
    eventStore({ domain, service })
      .set({
        token: { internalFn: gcpToken },
      })
      .rootStream(fn, {
        parallel: order == "root" ? 1 : 100,
        ...(after != undefined && { after }),
        ...(limit != undefined && { limit }),
        ...(order && { order }),
      }),
  replayStores: config.replay || config.events,
  secretFn: gcpSecret.get,
  mutedEvents: config.muted || [],
});
