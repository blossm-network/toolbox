import assert from "node:assert/strict";
import checkCustomEnv from "../src/custom_env.js";

describe("A procedure's own environment variables", () => {
  for (const block of ["env", "devEnv"])
    it(`refuses NODE_ENV under ${block}, in any environment`, () => {
      for (const environment of ["production", "development"])
        assert.throws(
          () =>
            checkCustomEnv({
              [block]: { [environment]: { OTHER: "x", NODE_ENV: "local" } },
            }),
          {
            message: `blossm.yaml ${block}.${environment}.NODE_ENV is not allowed: the build sets NODE_ENV itself.`,
          },
        );
    });
  it("lets any other variable through", () => {
    checkCustomEnv({});
    checkCustomEnv({ env: { production: null } });
    checkCustomEnv({
      env: { production: { OTHER: "x" } },
      devEnv: { development: { NODE_ENVIRONMENT: "x" } },
    });
  });
});
