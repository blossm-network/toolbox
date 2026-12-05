import authorize from "@blossm/authorize";
import { forbidden } from "@blossm/errors";

export default {
  authorize,
  forbiddenError: forbidden,
};
