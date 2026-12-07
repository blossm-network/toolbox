import { badRequest, conflict } from "@blossm/errors";
import { COMMITTED, DUPLICATE } from "@blossm/event-outcome-consts";
import postTransaction, {
  hashContent,
  castPayload,
} from "@blossm/event-store-post-transaction";
import stepKey from "@blossm/step-key";

export default {
  COMMITTED,
  DUPLICATE,

  badRequestError: badRequest,
  conflictError: conflict,
  postTransaction,
  hashContent,
  castPayload,
  stepKey,
};
