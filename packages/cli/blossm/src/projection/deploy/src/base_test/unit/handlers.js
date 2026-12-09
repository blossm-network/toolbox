import * as chai from "chai";
import sinonChai from "sinon-chai";
import { stub, restore } from "sinon";

chai.use(sinonChai);
const { expect } = chai;

import config from "../../config.json" with { type: "json" };
import handlers from "../../handlers.js";

process.env.NETWORK = "local.network";

describe("Projection handlers tests", () => {
  afterEach(() => restore());
  it("should return correctly", async () => {
    for (const handler of config.testing.handlers) {
      for (const example of handler.examples) {
        // A handler is given the root's state and never the action that
        // was played, so an example runs once whatever actions it names.
        let readFactFnFake;
        if (example.readFact) {
          readFactFnFake = stub();
          example.readFact.calls.forEach((call, index) =>
            readFactFnFake.onCall(index).returns(call.returns),
          );
        }

        const result = await handlers[handler.event.service][
          handler.event.domain
        ]({
          state: example.state,
          ...(example.id != undefined && { id: example.id }),
          ...(example.replayFlag != undefined && {
            replayFlag: example.replayFlag,
          }),
          ...(readFactFnFake && { readFactFn: readFactFnFake }),
        });
        expect(result).to.deep.equal(example.result);

        if (readFactFnFake)
          example.readFact.calls.forEach((call, index) =>
            expect(readFactFnFake.getCall(index)).to.have.been.calledWith(
              call.params,
            ),
          );
      }
    }
  });
});
