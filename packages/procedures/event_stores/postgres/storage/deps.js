import {
  query,
  stream,
  createTransaction,
  identifier,
  schema,
} from "@blossm/postgres-database";

export default {
  db: { query, stream, createTransaction },
  identifier,
  schema,
};
