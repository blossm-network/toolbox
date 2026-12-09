import bodyParser from "body-parser";
import cookieParser from "cookie-parser";
import logger from "@blossm/logger";

export default {
  jsonBodyParser: bodyParser.json,
  cookieParser,
  logger,
};
