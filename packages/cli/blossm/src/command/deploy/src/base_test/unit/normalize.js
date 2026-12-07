import * as chai from "chai";
import sinonChai from "sinon-chai";
import normalize from "../../normalize.js";
import config from "../../config.json" with { type: "json" };

chai.use(sinonChai);
const { expect } = chai;

describe("Command handler normalize tests", () => {
  // Thrown while the suite loads, so no test runs past cases nothing can run.
  if (config.testing.normalize && typeof normalize != "function")
    throw new Error(
      "testing.normalize is declared but this command has no normalize.js",
    );
  it("should clean correctly", async () => {
    for (const { payload, normalized } of config.testing.normalize || []) {
      const cleanedPayload = await normalize({
        ...payload,
        bogusPropertyasdf: "nope",
      });

      expect(cleanedPayload).to.deep.equal(normalized);
    }
  });
});
