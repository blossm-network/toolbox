import { write } from "@blossm/server";
import { forbidden } from "@blossm/errors";
import forwardedToken from "@blossm/forwarded-token";

export default {
  forbiddenError: forbidden,
  write,
  forwardedToken,
};
