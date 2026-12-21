import {
  connect,
  query,
  stream,
  createTransaction,
  schema,
  identifier,
} from "@blossm/postgres-database";
import formatSchema, {
  viewRow,
  viewIndexes,
} from "@blossm/format-mongodb-schema";
import viewStore from "@blossm/view-store";
import { string as dateString } from "@blossm/datetime";
import { badRequest, conflict, internalServer } from "@blossm/errors";
import { sound } from "@blossm/view-query";
import uuid from "@blossm/uuid";
import {
  plan as writePlan,
  conditions,
} from "@blossm/view-store-mutations";
import { Mongoose } from "mongoose";
import { Query } from "mingo";

export default {
  db: { connect, query, stream, createTransaction, schema, identifier },
  formatSchema,
  viewRow,
  viewIndexes,
  viewStore,
  dateString,
  uuid,
  badRequestError: badRequest,
  conflictError: conflict,
  internalServerError: internalServer,
  sound,
  writePlan,
  conditions,
  Mongoose,
  mingo: { Query },
};
