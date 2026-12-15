import assert from "node:assert/strict";

import { grants, procedureSubnet } from "../index.js";

describe("the subnet a procedure names", () => {
  const row = procedureSubnet({ network: "updates", subnet: "updates-push" });
  it("is read in the region, by the role that reads a network", () => {
    assert.equal(row.capability, "vpcNetwork");
    assert.equal(row.what(), "subnet updates-push");
    assert.deepEqual(row.read({ region: "us-east1" }), [
      ...["compute", "networks", "subnets", "describe", "updates-push"],
      "--region=us-east1",
    ]);
    assert.deepEqual(grants.operator.network, ["roles/compute.networkViewer"]);
  });
  it("is READY of the network named with it, and in DRIFT of another", () => {
    const of = (network) => ({
      network: `https://www.googleapis.com/compute/v1/projects/example/global/networks/${network}`,
    });
    assert.deepEqual(row.decide(of("updates")), []);
    assert.deepEqual(row.decide(of("other")), [
      "DRIFT",
      "not of the network updates",
    ]);
  });
});
