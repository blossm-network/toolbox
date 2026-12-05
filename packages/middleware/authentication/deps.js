import authenticate from "@blossm/authenticate";
import tokensFromReq from "@blossm/tokens-from-req";
import { unauthorized, forbidden } from "@blossm/errors";
import { networkHeader } from "@blossm/forwarded-token";

export default {
  authenticate,
  tokensFromReq,
  unauthorizedError: unauthorized,
  forbiddenError: forbidden,
  networkHeader,
};
