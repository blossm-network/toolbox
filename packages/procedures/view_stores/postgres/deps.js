import {
  connect,
  query,
  stream,
  createTransaction,
  schema,
} from "@blossm/postgres-database";
import formatSchema, { viewRow } from "@blossm/format-mongodb-schema";
import { string as dateString } from "@blossm/datetime";
import { badRequest, internalServer } from "@blossm/errors";
import { sound } from "@blossm/view-query";
import uuid from "@blossm/uuid";
import { Mongoose } from "mongoose";

export default {
  db: { connect, query, stream, createTransaction, schema },
  formatSchema,
  viewRow,
  dateString,
  uuid,
  badRequestError: badRequest,
  internalServerError: internalServer,
  sound,
  Mongoose,
};
