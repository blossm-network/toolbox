import assert from "node:assert/strict";

import stepKey from "../index.js";

const step = {
  consumer: "complete.challenge.core",
  rule: "complete-answer",
  operation: "some-event-hash",
  step: "session-upgrade",
};

describe("Step key", () => {
  it("gives the same key for the same step and ordinal", () => {
    assert.equal(
      stepKey({ ...step, ordinal: 0 }),
      stepKey({ ...step, ordinal: 0 }),
    );
    assert.match(stepKey({ ...step, ordinal: 0 }), /^[0-9a-f]{64}$/);
  });

  it("gives another key when any part changes", () => {
    const keys = new Set([
      stepKey(step),
      stepKey({ ...step, ordinal: 0 }),
      stepKey({ ...step, ordinal: 1 }),
      ...Object.keys(step).map((part) =>
        stepKey({ ...step, [part]: "other", ordinal: 0 }),
      ),
    ]);
    assert.equal(keys.size, 7);
  });

  it("keeps parts apart, so joined values cannot collide", () => {
    assert.notEqual(
      stepKey({ ...step, rule: "a", operation: "b:c" }),
      stepKey({ ...step, rule: "a:b", operation: "c" }),
    );
  });

  it("refuses a missing part or a bad ordinal", () => {
    for (const part of Object.keys(step))
      assert.throws(() => stepKey({ ...step, [part]: undefined }), TypeError);
    assert.throws(() => stepKey({ ...step, ordinal: -1 }), TypeError);
    assert.throws(() => stepKey({ ...step, ordinal: 1.5 }), TypeError);
  });
});
