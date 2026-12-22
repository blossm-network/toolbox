import deps from "./deps.js";

const upcastPayload = (event, upcasters) => {
  if (!upcasters) return event.payload;
  if (typeof upcasters == "function") return upcasters(event);
  const actionUpcasters = upcasters[event.headers.action];
  if (!actionUpcasters) return event.payload;
  if (typeof actionUpcasters == "function")
    return actionUpcasters(event.payload, event);
  let payload = event.payload;
  let version = event.headers.version ?? 0;
  while (typeof actionUpcasters[version] == "function") {
    payload = actionUpcasters[version](payload, event);
    version++;
  }
  return payload;
};

export default ({
    findOneSnapshotFn,
    eventStreamFn,
    handlers,
    upcasters,
    schemaVersion,
  }) =>
  async (
    root,
    {
      timestamp,
      includeEvents = false,
      eventLimit,
      blockSnapshotsOnly = false,
      transaction,
    } = {},
  ) => {
    const snapshot = await findOneSnapshotFn({
      query: {
        "headers.root": root,
        ...(blockSnapshotsOnly && { "headers.kind": "block" }),
        ...(!blockSnapshotsOnly &&
          schemaVersion != null && { "headers.schemaVersion": schemaVersion }),
        ...(timestamp != undefined && {
          "headers.committed": { $lte: timestamp },
        }),
      },
      sort: blockSnapshotsOnly
        ? {
            "headers.number": -1,
            "headers.committed": -1,
          }
        : {
            "headers.lastEventNumber": -1,
            "headers.committed": -1,
          },
      select: {
        events: 0,
      },
      ...(transaction && { transaction }),
    });

    const snapshotSchemaVersion = snapshot?.headers?.schemaVersion ?? 1;
    const staleSchema =
      Boolean(snapshot) &&
      schemaVersion != null &&
      snapshotSchemaVersion != schemaVersion;
    const blockCutoff = snapshot?.headers?.lastEventNumber;

    const aggregate = {
      headers: {
        root,
        domain: process.env.DOMAIN,
        service: process.env.SERVICE,
        network: process.env.NETWORK,
        ...(snapshot &&
          (!staleSchema || blockSnapshotsOnly) && {
            nonce: snapshot.headers.nonce,
            number: snapshot.headers.number,
            lastEventNumber: snapshot.headers.lastEventNumber,
            snapshotHash: snapshot.hash,
            timestamp: snapshot.headers.created,
          }),
      },
      ...(snapshot &&
        !staleSchema && {
          state: snapshot.state,
          context: snapshot.context && { ...snapshot.context },
        }),
      groups: (snapshot && !staleSchema && snapshot.groups) || [],
      ...(snapshot &&
        !staleSchema && {
          txIds: snapshot.txIds,
        }),
      ...(includeEvents && { events: [] }),
    };

    await eventStreamFn({
      ...(transaction && { transaction }),
      query: {
        "headers.root": root,
        ...(snapshot &&
          !staleSchema && {
            "headers.number": { $gt: snapshot.headers.lastEventNumber },
          }),
        ...(timestamp != undefined && {
          "headers.committed": { $lte: timestamp },
        }),
      },
      sort: {
        "headers.number": 1,
      },
      ...(eventLimit && {
        limit: eventLimit,
      }),
      fn: (event) => {
        const isSystem =
          event.headers.action == "step-artifact" ||
          event.headers.action == "step-wait";
        const handler =
          handlers[event.headers.action] || (isSystem ? (state) => state : null);
        if (!handler)
          throw deps.badRequestError.message("Event handler not specified.", {
            info: {
              action: event.headers.action,
            },
          });

        aggregate.headers.lastEventNumber = event.headers.number;
        aggregate.headers.timestamp = event.headers.created;
        aggregate.state = handler(
          aggregate.state === undefined ? {} : aggregate.state,
          upcastPayload(event, upcasters),
        );
        const allTxIds = [
          ...(event.tx.id ? [event.tx.id] : []),
          ...(aggregate.txIds || []),
        ];

        aggregate.txIds = allTxIds
          .filter((id, index, self) => self.indexOf(id) === index)
          .slice(0, 10);

        if (aggregate.context) {
          aggregate.context = Object.keys(event.context).reduce(
            (result, key) => {
              const resultKeys = Object.keys(result);
              const value = event.context[key];
              if (!resultKeys.includes(key)) {
                result[key] = value;
              } else if (
                value !== result[key] &&
                (value == null ||
                  result[key] == null ||
                  typeof value != "object" ||
                  value.root != result[key].root ||
                  value.service != result[key].service ||
                  value.network != result[key].network)
              ) {
                result[key] = false;
              }
              return result;
            },
            { ...aggregate.context },
          );
        } else {
          aggregate.context = event.context && { ...event.context };
        }

        if (event.groupsAdded)
          aggregate.groups = aggregate.groups.concat(event.groupsAdded);

        if (event.groupsRemoved)
          aggregate.groups = aggregate.groups.filter((group) => {
            for (const groupRemoved of event.groupsRemoved) {
              if (
                groupRemoved.root == group.root &&
                groupRemoved.service == group.service &&
                groupRemoved.network == group.network
              )
                return false;
            }
            return true;
          });

        if (
          includeEvents &&
          (!staleSchema || event.headers.number > blockCutoff)
        )
          aggregate.events.push(event);
      },
    });

    return aggregate.state !== undefined ? aggregate : undefined;
  };
