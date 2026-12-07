import { createHash } from "node:crypto";

const parts = ["consumer", "rule", "operation", "step"];

// One key per (consumer, rule, operation, step, ordinal). The ordinal is the
// event's place in the step; leave it out for the step itself, as when a step
// calls another command.
export default ({ ordinal, ...step }) => {
  for (const part of parts)
    if (typeof step[part] != "string" || !step[part])
      throw new TypeError(`A step key needs a ${part}.`);
  if (ordinal != undefined && (!Number.isSafeInteger(ordinal) || ordinal < 0))
    throw new TypeError("A step key's ordinal is a whole number from 0.");

  return createHash("sha256")
    .update(
      JSON.stringify([
        ...parts.map((part) => step[part]),
        ...(ordinal == undefined ? [] : [ordinal]),
      ]),
    )
    .digest("hex");
};
