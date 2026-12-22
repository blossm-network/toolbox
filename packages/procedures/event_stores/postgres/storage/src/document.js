// Insert columns omit server-generated `committed` so PostgreSQL evaluates DEFAULT NOW().
export const fields = {
  events: {
    hash: "hash",
    "headers.nonce": "nonce",
    "headers.root": "root",
    "headers.number": "number",
    "headers.created": "created",
    "headers.idempotency": "idempotency",
  },
  snapshots: {
    hash: "hash",
    "headers.nonce": "nonce",
    "headers.root": "root",
    "headers.kind": "kind",
    "headers.number": "number",
    "headers.lastEventNumber": "last_event_number",
    "headers.schemaVersion": "schema_version",
    "headers.created": "created",
  },
  blockchain: {
    hash: "hash",
    "headers.number": "number",
    "headers.created": "created",
  },
  publications: { hash: "hash", created: "created" },
  counts: { root: "root", value: "value", updated: "updated" },
};

export const queryFields = {
  events: {
    ...fields.events,
    "headers.committed": "committed",
  },
  snapshots: {
    ...fields.snapshots,
    "headers.committed": "committed",
  },
  blockchain: fields.blockchain,
  publications: fields.publications,
  counts: {
    ...fields.counts,
    pendingBlock: "pending_block",
  },
};

export const binaryFields = {
  events: [],
  publications: [],
  snapshots: ["events"],
  blockchain: ["events", "snapshots", "txs"],
};

export const columns = (kind) => [
  ...Object.values(fields[kind]),
  "doc",
  ...binaryFields[kind],
];

const snapshotDefaults = {
  "headers.kind": "block",
  "headers.lastEventNumber": 0,
  "headers.schemaVersion": 1,
};

export const encode = ({ kind, document }) => {
  const doc = { ...document };
  for (const key of binaryFields[kind]) delete doc[key];

  return [
    ...Object.keys(fields[kind]).map((path) => {
      const value = path.split(".").reduce((v, key) => v?.[key], document);
      if (value === undefined && kind == "snapshots" && path in snapshotDefaults)
        return snapshotDefaults[path];
      return value;
    }),
    JSON.stringify(doc),
    ...binaryFields[kind].map((key) => document[key]),
  ];
};

export const decode = ({ kind, row, select }) => {
  if (kind == "counts")
    return {
      root: row.root,
      value: Number(row.value),
      updated:
        row.updated instanceof Date ? row.updated.toISOString() : row.updated,
    };

  return {
    ...row.doc,
    // Every supported projection omits binary columns; see query.js.
    ...(!select &&
      Object.fromEntries(binaryFields[kind].map((key) => [key, row[key]]))),
  };
};
