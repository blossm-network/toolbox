import {
  store,
  find,
  aggregate,
  count,
  write,
  remove,
} from "@blossm/mongodb-database";
import { string as dateString } from "@blossm/datetime";
import viewStore from "@blossm/view-store";
import formatSchema, { viewRow } from "@blossm/format-mongodb-schema";
import { plan as writePlan } from "@blossm/view-store-mutations";
import uuid from "@blossm/uuid";
import uuidValidator from "@blossm/uuid-validator";

export default {
  dateString,
  viewStore,
  formatSchema,
  viewRow,
  writePlan,
  uuid,
  uuidValidator,
  db: { store, find, count, write, remove, aggregate },
};
