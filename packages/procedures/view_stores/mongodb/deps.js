import { store, find, aggregate, count, write } from "@blossm/mongodb-database";
import { string as dateString } from "@blossm/datetime";
import viewStore from "@blossm/view-store";
import formatSchema, {
  viewRow,
  viewIndexes,
} from "@blossm/format-mongodb-schema";
import {
  plan as writePlan,
  accepts,
  conditions,
} from "@blossm/view-store-mutations";
import uuid from "@blossm/uuid";
import uuidValidator from "@blossm/uuid-validator";

export default {
  dateString,
  viewStore,
  formatSchema,
  viewRow,
  viewIndexes,
  writePlan,
  accepts,
  conditions,
  uuid,
  uuidValidator,
  db: { store, find, count, write, aggregate },
};
