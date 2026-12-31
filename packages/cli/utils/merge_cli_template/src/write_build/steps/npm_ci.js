import { nodeImage } from "../../../runtime.js";

export default {
  name: nodeImage,
  entrypoint: "npm",
  args: ["ci", "--ignore-scripts", "--no-audit", "--no-fund"],
};
