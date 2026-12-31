import { nodeImage } from "../../../runtime.js";

export default {
  name: nodeImage,
  entrypoint: "npm",
  args: ["run", "test:base-unit"],
};
