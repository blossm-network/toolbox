import logger from "@blossm/logger";
import { badRequest, internalServer } from "@blossm/errors";
import server from "@blossm/server";
import get from "@blossm/event-store-get";
import aggregateStream from "@blossm/event-store-aggregate-stream";
import rootStream from "@blossm/event-store-root-stream";
import count from "@blossm/event-store-count";
import post from "@blossm/event-store-post";
import createBlock, {
  maybeWriteOperationalSnapshots,
} from "@blossm/event-store-create-block";
import getEvent from "@blossm/event-store-get-event";
import commitStep, { read as readStep } from "@blossm/event-store-commit-step";

export default {
  logger,
  badRequestError: badRequest,
  internalServerError: internalServer,
  server,
  get,
  post,
  rootStream,
  count,
  aggregateStream,
  createBlock,
  maybeWriteOperationalSnapshots,
  getEvent,
  commitStep,
  readStep,
};
