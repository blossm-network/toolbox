import assert from "node:assert/strict";
import realOverStandIn from "../src/real_over_stand_in.js";

describe("Stand-ins and the real procedure", () => {
  const groups = {
    procedure: "fact",
    name: "groups",
    domain: "principal",
    service: "core",
  };
  const standIn = {
    ...groups,
    mocks: [{ method: "get", path: "", code: 200 }],
  };
  const gateway = {
    procedure: "fact-gateway",
    domain: "principal",
    service: "core",
    mocks: [{ fact: "groups", code: 200 }],
  };
  it("drops a stand-in when the real procedure runs in the same suite", () => {
    assert.deepEqual(realOverStandIn([standIn, gateway, groups]), [
      gateway,
      groups,
    ]);
  });
  it("keeps a stand-in that nothing real replaces", () => {
    assert.deepEqual(realOverStandIn([standIn, gateway]), [standIn, gateway]);
  });
});
