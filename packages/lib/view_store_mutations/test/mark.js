import * as chai from "chai";
import sinonChai from "sinon-chai";
import { fake } from "sinon";

import { accepts, generation, mark, markKey, remove, write } from "../index.js";

chai.use(sinonChai);
const { expect } = chai;

const source = {
  network: "some.network",
  service: "some-service",
  domain: "some-domain",
  root: "some-root",
};
const refused = (fn) => {
  try {
    fn();
  } catch (error) {
    return error.statusCode;
  }
};

describe("View mutation marks", () => {
  it("names a root by a key no path or field name can break", () => {
    const key = markKey({ ...source, root: "a.b$c" });
    expect(key).to.match(/^[A-Za-z0-9_-]+$/);
    expect(key).to.equal(markKey({ ...source, root: "a.b$c" }));
    for (const part of Object.keys(source))
      expect(markKey({ ...source, [part]: "other" })).not.to.equal(
        markKey(source),
      );
    // Parts that run together are still apart.
    expect(markKey({ ...source, service: "ab", domain: "c" })).not.to.equal(
      markKey({ ...source, service: "a", domain: "bc" }),
    );
  });

  it("takes a first mark and a greater one, the number before the generation, and never the same again", () => {
    const at = (number, generation) => ({ number, generation });
    expect(accepts(undefined, at(0, 0))).to.equal(true);
    expect(accepts(null, at(4, 0))).to.equal(true);
    // A later event, whatever the generations.
    expect(accepts(at(3, 0), at(4, 0))).to.equal(true);
    expect(accepts(at(3, 9), at(4, 0))).to.equal(true);
    // An earlier event, whatever the generations.
    expect(accepts(at(5, 0), at(4, 0))).to.equal(false);
    expect(accepts(at(5, 0), at(4, 9))).to.equal(false);
    // The same event: a later replay only.
    expect(accepts(at(4, 0), at(4, 1))).to.equal(true);
    expect(accepts(at(4, 7), at(4, 8))).to.equal(true);
    expect(accepts(at(4, 8), at(4, 7))).to.equal(false);
    expect(accepts(at(4, 8), at(4, 0))).to.equal(false);
    // The same mark.
    expect(accepts(at(4, 0), at(4, 0))).to.equal(false);
    expect(accepts(at(4, 8), at(4, 8))).to.equal(false);
    expect(accepts(at(0, 0), at(0, 0))).to.equal(false);
  });

  it("reads a mark as sent in a body and as sent in a query string", () => {
    const key = markKey(source);
    expect(mark({ ...source, number: 7, generation: 0 })).to.deep.equal({
      key,
      number: 7,
      generation: 0,
    });
    expect(mark({ ...source, number: "7", generation: "12" })).to.deep.equal({
      key,
      number: 7,
      generation: 12,
    });
    expect(mark({ ...source, number: 0, generation: 3 })).to.deep.equal({
      key,
      number: 0,
      generation: 3,
    });
  });

  it("reads a generation, and nothing where it is not one", () => {
    expect(generation(0)).to.equal(0);
    expect(generation("14")).to.equal(14);
    for (const bad of [-1, 1.5, "1e3", "", null, undefined, {}, "-2"])
      expect(generation(bad), JSON.stringify(bad)).to.equal(undefined);
  });

  it("refuses no mark, and one that names no root, no whole number or no generation", () => {
    const whole = { ...source, number: 1, generation: 0 };
    for (const bad of [
      undefined,
      null,
      "mark",
      { ...whole, number: -1 },
      { ...whole, number: 1.5 },
      { ...whole, number: "1e3" },
      { ...whole, number: "" },
      { ...whole, number: null },
      { ...source, generation: 0 },
      { ...source, number: 1 },
      { ...whole, generation: -1 },
      { ...whole, generation: "soon" },
      { ...whole, generation: 0.5 },
      { ...whole, root: "" },
      { ...whole, network: undefined },
      { ...whole, domain: 3 },
    ])
      expect(
        refused(() => mark(bad)),
        JSON.stringify(bad),
      ).to.equal(400);
  });

  it("hands a write's mark to the store as a key, a number and a generation", async () => {
    const writeFn = fake.resolves(null);
    await write({ writeFn })({
      id: "row",
      body: {
        update: { a: 1 },
        mark: { ...source, number: "3", generation: "2" },
      },
    });
    expect(writeFn.firstCall.args[0].mark).to.deep.equal({
      key: markKey(source),
      number: 3,
      generation: 2,
    });
    // The mark is no part of what is written to the row.
    expect(JSON.stringify(writeFn.firstCall.args[0].data)).not.to.contain(
      "mark",
    );
  });

  for (const [what, sent] of [
    ["no mark", undefined],
    ["a mark that is not one", { ...source, number: -2, generation: 0 }],
    ["a mark with no generation", { ...source, number: 2 }],
  ]) {
    it(`refuses a write with ${what}, before the store`, async () => {
      const writeFn = fake.resolves(null);
      let status;
      try {
        await write({ writeFn })({
          id: "row",
          body: { update: { a: 1 }, ...(sent && { mark: sent }) },
        });
      } catch (error) {
        status = error.statusCode;
      }
      expect(status).to.equal(400);
      expect(writeFn).not.to.have.been.called;
    });

    it(`refuses a removal with ${what}, before the store`, async () => {
      const removeFn = fake.resolves({ deletedCount: 1 });
      let status;
      try {
        await remove({ removeFn })({ id: "row", ...(sent && { mark: sent }) });
      } catch (error) {
        status = error.statusCode;
      }
      expect(status).to.equal(400);
      expect(removeFn).not.to.have.been.called;
    });
  }

  it("hands a removal's mark to the store beside the query", async () => {
    const removeFn = fake.resolves({ deletedCount: 1 });
    await remove({ removeFn })({
      id: "row",
      mark: { ...source, number: "9", generation: "0" },
    });
    expect(removeFn).to.have.been.calledOnceWithExactly(
      { "headers.id": "row" },
      { mark: { key: markKey(source), number: 9, generation: 0 } },
    );
  });

  it("refuses a removal that names no row", async () => {
    const removeFn = fake.resolves({ deletedCount: 1 });
    let status;
    try {
      await remove({ removeFn })({
        query: { a: 1 },
        mark: { ...source, number: 1, generation: 0 },
      });
    } catch (error) {
      status = error.statusCode;
    }
    expect(status).to.equal(400);
    expect(removeFn).not.to.have.been.called;
  });
});
