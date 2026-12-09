import * as chai from "chai";
import sinonChai from "sinon-chai";
import { fake } from "sinon";

import replayGeneration from "../index.js";

chai.use(sinonChai);
const { expect } = chai;

describe("View store replay generation", () => {
  it("answers the generation the store allocates, asked once", async () => {
    const generationFn = fake.resolves(8);
    const res = { status: fake(() => res), send: fake() };
    await replayGeneration({ generationFn })({}, res);
    expect(generationFn).to.have.been.calledOnceWithExactly();
    expect(res.status).to.have.been.calledOnceWithExactly(200);
    expect(res.send).to.have.been.calledOnceWithExactly({ generation: 8 });
  });

  it("answers nothing when the store can't allocate one", async () => {
    const failure = new Error("no generation");
    const res = { status: fake(() => res), send: fake() };
    let actual;
    try {
      await replayGeneration({ generationFn: fake.rejects(failure) })({}, res);
    } catch (error) {
      actual = error;
    }
    expect(actual).to.equal(failure);
    expect(res.send).not.to.have.been.called;
  });
});
