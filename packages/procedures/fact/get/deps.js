import { forbidden } from "@blossm/errors";
import { unlinkSync } from "fs";
import forwardedToken from "@blossm/forwarded-token";

export default {
  forbiddenError: forbidden,
  unlinkFile: unlinkSync,
  forwardedToken,
};
