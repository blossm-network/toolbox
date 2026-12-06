import {
  query,
  stream,
  createTransaction,
  schema,
} from "@blossm/postgres-database";
import formatSchema from "@blossm/format-mongodb-schema";
import { badRequest } from "@blossm/errors";
import { Mongoose } from "mongoose";

export default {
  db: { query, stream, createTransaction, schema },
  formatSchema,
  badRequestError: badRequest,
  Mongoose,
};
