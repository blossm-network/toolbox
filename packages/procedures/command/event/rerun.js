import assert from "node:assert/strict";
import { DUPLICATE } from "@blossm/event-outcome-consts";

import { run, COMPLETE } from "./index.js";

// A test's check that a command's work for an event is repeatable. It runs the
// work, then runs it again with the stored completion hidden from the first
// look, so `mainFn` really executes a second time, as it does after a crash.
// The rerun must change nothing: every step it writes is one already stored.
//
// `options` are the runner's. `countsFn` answers how many events each store
// holds, for every store the work could reach. A failed step write (409, 412)
// rejects as it does in the runner.
export default async ({ options, rule, event, countsFn }) => {
  const first = await run(options)({ rule, event });
  const before = await countsFn();

  let hidden = false;
  const outcomes = [];
  const again = await run({
    ...options,
    readStepFn: async (step) => {
      if (step.step == COMPLETE && !hidden) {
        hidden = true;
        return [];
      }
      return options.readStepFn(step);
    },
    commitStepFn: async (step) => {
      const result = await options.commitStepFn(step);
      outcomes.push({ step: step.step, outcome: result?.outcome });
      return result;
    },
  })({ rule, event });

  assert.ok(hidden, "The rerun never looked for a completion.");
  assert.deepEqual(
    await countsFn(),
    before,
    "Rerunning the work for one event wrote events that the first run did not: a step's name or destination changed between runs.",
  );
  assert.deepEqual(
    outcomes.filter(({ outcome }) => outcome != DUPLICATE),
    [],
    "Rerunning the work for one event wrote a step that was not already stored.",
  );
  assert.equal(again.hash, first.hash);
  return again;
};
