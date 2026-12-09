import * as chai from "chai";
import sinonChai from "sinon-chai";
import { fake, match } from "sinon";

import replay from "../index.js";

chai.use(sinonChai);
const { expect } = chai;

describe("Command handler post", () => {
  it("should call with the correct params", async () => {
    const rootStreamFnFake = fake();

    const sendStatusFake = fake();
    const res = {
      sendStatus: sendStatusFake,
    };

    const replayStoreDomain0 = "some-replay-store-domain-0";
    const replayStoreDomain1 = "some-replay-store-domain-1";
    const replayStoreService0 = "some-replay-store-service-0";
    const replayStoreService1 = "some-replay-store-service-1";

    const replayStores = [
      {
        domain: replayStoreDomain0,
        service: replayStoreService0,
      },
      {
        domain: replayStoreDomain1,
        service: replayStoreService1,
      },
    ];

    const playFnResult = "some-play-fn-result";
    const playFnFake = fake.returns(playFnResult);

    const generationFn = fake.resolves(8);
    await replay({
      replayStores,
      playFn: playFnFake,
      rootStreamFn: rootStreamFnFake,
      generationFn,
    })({}, res);

    // One replay, one generation, asked before any root is read.
    expect(generationFn).to.have.been.calledOnceWithExactly();
    expect(generationFn).to.have.been.calledBefore(rootStreamFnFake);

    expect(rootStreamFnFake.getCall(0)).to.have.been.calledWith({
      domain: replayStoreDomain0,
      service: replayStoreService0,
      fn: match((fn) => {
        const root = "some-root";
        const result = fn({ root });
        return (
          playFnFake.getCall(0).calledWith({
            root,
            domain: replayStoreDomain0,
            service: replayStoreService0,
            generation: 8,
          }) && result == playFnResult
        );
      }),
    });
    expect(rootStreamFnFake.getCall(1)).to.have.been.calledWith({
      domain: replayStoreDomain1,
      service: replayStoreService1,
      fn: match((fn) => {
        const root = "some-other-root";
        const result = fn({ root });
        return (
          playFnFake.getCall(1).calledWith({
            root,
            domain: replayStoreDomain1,
            service: replayStoreService1,
            generation: 8,
          }) && result == playFnResult
        );
      }),
    });

    expect(sendStatusFake).to.have.been.calledWith(204);
  });

  it("queues every play of one replay with the one generation it was given", async () => {
    let given = 40;
    const generationFn = fake(async () => ++given);
    const played = [];
    const roots = { a: ["a-1", "a-2", "a-3"], b: ["b-1", "b-2"] };
    const handler = replay({
      replayStores: [
        { domain: "a", service: "s" },
        { domain: "b", service: "s" },
      ],
      rootStreamFn: async ({ domain, fn }) => {
        for (const root of roots[domain]) await fn({ root });
      },
      playFn: async (play) => played.push(play),
      generationFn,
    });
    await handler({}, { sendStatus: fake() });
    expect(generationFn).to.have.been.calledOnce;
    expect(played.map(({ root }) => root).sort()).to.deep.equal(
      [...roots.a, ...roots.b].sort(),
    );
    expect(played.every(({ generation }) => generation === 41)).to.equal(true);
    // The next replay has the next.
    await handler({}, { sendStatus: fake() });
    expect(
      played.slice(5).every(({ generation }) => generation === 42),
    ).to.equal(true);
  });

  it("reads no root and queues no play when no generation is given", async () => {
    const failure = new Error("no generation");
    const rootStreamFn = fake();
    const res = { sendStatus: fake() };
    let actual;
    try {
      await replay({
        replayStores: [{ domain: "a", service: "s" }],
        rootStreamFn,
        playFn: fake(),
        generationFn: fake.rejects(failure),
      })({}, res);
    } catch (error) {
      actual = error;
    }
    expect(actual).to.equal(failure);
    expect(rootStreamFn).not.to.have.been.called;
    expect(res.sendStatus).not.to.have.been.called;
  });
});
