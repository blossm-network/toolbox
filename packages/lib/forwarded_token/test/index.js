import assert from "node:assert";

import forwardedToken, { header } from "../index.js";

describe("Forwarded token", () => {
  it("should read the token from its header", () => {
    assert.equal(
      forwardedToken({ headers: { [header]: "some-token" } }),
      "some-token",
    );
    assert.equal(forwardedToken({ headers: {} }), undefined);
  });
});
