import { COMMITTED, DUPLICATE } from "@blossm/event-outcome-consts";
import postTransaction from "@blossm/event-store-post-transaction";
import { badRequest } from "@blossm/errors";

export default {
  COMMITTED,
  DUPLICATE,

  postTransaction,
  badRequestError: badRequest,
};
