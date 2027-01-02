import viewStore from "@blossm/postgres-view-store";
import fact from "@blossm/fact-rpc";
import gcpToken from "@blossm/gcp-token";

import optionalImport from "./optional_import.js";

const query = await optionalImport(new URL("./query.js", import.meta.url));
const sort = await optionalImport(new URL("./sort.js", import.meta.url));
const update = await optionalImport(new URL("./update.js", import.meta.url));
const format = await optionalImport(new URL("./format.js", import.meta.url));
const empty = await optionalImport(new URL("./empty.js", import.meta.url));
const formatCsv = await optionalImport(
  new URL("./format_csv.js", import.meta.url),
);

import config from "./config.json" with { type: "json" };

// The deployment supplies the whole connection. Refuse to start rather than
// let the driver fall back to its own defaults.
const required = [
  "PG_HOST",
  "PG_DATABASE",
  "PG_USER",
  "PG_PASSWORD",
  "PG_MAX",
  "PG_NAMESPACE",
];
const missing = required.filter((name) => !process.env[name]);
if (missing.length)
  throw new Error(`Missing PostgreSQL configuration: ${missing.join(", ")}`);

export default await viewStore({
  connection: {
    host: process.env.PG_HOST,
    database: process.env.PG_DATABASE,
    user: process.env.PG_USER,
    password: process.env.PG_PASSWORD,
    max: Number(process.env.PG_MAX),
  },
  namespace: process.env.PG_NAMESPACE,
  schema: config.schema,
  indexes: config.indexes,
  sorts: config.sorts,
  ...(config.updateKeys && { updateKeys: config.updateKeys }),
  ...(query && { queryFn: query }),
  ...(formatCsv && { formatCsv }),
  ...(sort && { sortFn: sort }),
  ...(update && { updateFn: update }),
  ...(format && { formatFn: format }),
  ...(empty && { emptyFn: empty }),
  ...(config.one && { one: config.one }),
  ...(config.group && { group: config.group }),
  groupsLookupFn: async ({ token, context }) => {
    const { body } = await fact({
      name: "groups",
      domain: "principal",
      service: "core",
      network: process.env.CORE_NETWORK,
    })
      // Asked as the caller: the network's own core reads the context, and
      // another network's core reads the token.
      .set({
        context,
        currentToken: token,
        token: {
          externalFn: () => ({ token, type: "Bearer" }),
          internalFn: gcpToken,
        },
      })
      .read();

    return body;
  },
});
