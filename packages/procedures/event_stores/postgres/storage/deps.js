import logger from "@blossm/logger";
import {
  query,
  stream,
  createTransaction,
  identifier,
  schema,
} from "@blossm/postgres-database";

export default {
  logger,
  db: { query, stream, createTransaction },
  identifier,
  schema,
};
