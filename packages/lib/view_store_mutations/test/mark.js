import * as chai from "chai";
import sinonChai from "sinon-chai";
import { fake } from "sinon";

import { accepts, mark, markKey, remove, write } from "../index.js";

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

  it("takes a first, a higher and the same number, and no lower one", () => {
    expect(accepts(undefined, 0)).to.equal(true);
    expect(accepts(null, 4)).to.equal(true);
    expect(accepts(3, 4)).to.equal(true);
    expect(accepts(4, 4)).to.equal(true);
    expect(accepts(5, 4)).to.equal(false);
    expect(accepts(0, 0)).to.equal(true);
  });

  it("reads a mark as sent in a body and as sent in a query string", () => {
    const key = markKey(source);
    expect(mark({ ...source, number: 7 })).to.deep.equal({ key, number: 7 });
    expect(mark({ ...source, number: "7" })).to.deep.equal({ key, number: 7 });
    expect(mark({ ...source, number: 0 })).to.deep.equal({ key, number: 0 });
    expect(mark(undefined)).to.equal(undefined);
  });

  it("refuses a mark that names no root or no whole number", () => {
    for (const bad of [
      "mark",
      { ...source, number: -1 },
      { ...source, number: 1.5 },
      { ...source, number: "1e3" },
      { ...source, number: "" },
      { ...source, number: null },
      { ...source },
      { ...source, root: "", number: 1 },
      { ...source, network: undefined, number: 1 },
      { ...source, domain: 3, number: 1 },
    ])
      expect(
        refused(() => mark(bad)),
        JSON.stringify(bad),
      ).to.equal(400);
  });

  it("hands a write's mark to the store as a key and a number", async () => {
    const writeFn = fake.resolves(null);
    await write({ writeFn })({
      id: "row",
      body: { update: { a: 1 }, mark: { ...source, number: "3" } },
    });
    expect(writeFn.firstCall.args[0].mark).to.deep.equal({
      key: markKey(source),
      number: 3,
    });
    // The mark is no part of what is written to the row.
    expect(JSON.stringify(writeFn.firstCall.args[0].data)).not.to.contain(
      "mark",
    );
  });

  it("hands a write no mark when none was sent", async () => {
    const writeFn = fake.resolves(null);
    await write({ writeFn })({ id: "row", body: { update: { a: 1 } } });
    expect(writeFn.firstCall.args[0]).not.to.have.property("mark");
  });

  it("refuses a write whose mark is not one, before the store", async () => {
    const writeFn = fake.resolves(null);
    let status;
    try {
      await write({ writeFn })({
        id: "row",
        body: { update: { a: 1 }, mark: { ...source, number: -2 } },
      });
    } catch (error) {
      status = error.statusCode;
    }
    expect(status).to.equal(400);
    expect(writeFn).not.to.have.been.called;
  });

  it("hands a removal's mark to the store beside the query", async () => {
    const removeFn = fake.resolves({ deletedCount: 1 });
    await remove({ removeFn })({
      id: "row",
      mark: { ...source, number: "9" },
    });
    expect(removeFn).to.have.been.calledOnceWithExactly(
      { "headers.id": "row" },
      { mark: { key: markKey(source), number: 9 } },
    );
  });

  it("hands a removal the query alone when no mark was sent", async () => {
    const removeFn = fake.resolves({ deletedCount: 1 });
    await remove({ removeFn })({ id: "row" });
    expect(removeFn).to.have.been.calledOnceWithExactly({
      "headers.id": "row",
    });
  });

  it("refuses a marked removal that names no row", async () => {
    const removeFn = fake.resolves({ deletedCount: 1 });
    let status;
    try {
      await remove({ removeFn })({
        query: { a: 1 },
        mark: { ...source, number: 1 },
      });
    } catch (error) {
      status = error.statusCode;
    }
    expect(status).to.equal(400);
    expect(removeFn).not.to.have.been.called;
  });
});
