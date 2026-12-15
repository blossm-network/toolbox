import deployCliTemplate from "@blossm/deploy-cli-template";
import preflight from "../../project/preflight.js";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export default deployCliTemplate({
  domain: "command-gateway",
  dir: __dirname,
  preflight,
});
