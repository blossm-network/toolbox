import { nodeImage } from "../../../runtime.js";

export default {
  name: nodeImage,
  entrypoint: "yarn",
  args: ["install", "--frozen-lockfile", "--non-interactive"],
};
