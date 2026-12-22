import { expect } from "chai";
import { fake, restore } from "sinon";

import get from "../index.js";

describe("View store get findAndCount and CSV count skip", () => {
  afterEach(() => restore());

  it("skips count by default on list GET and uses findAndCountFn when includeCount=true", async () => {
    const doc = {
      headers: { id: "row-1", trace: [] },
      body: { name: "alpha" },
    };
    const findFn = fake.resolves([doc]);
    const countFn = fake.resolves(1);
    const findAndCountFn = fake.resolves([[doc], 1]);
    const send = fake();
    const res = { send };

    await get({
      findFn,
      countFn,
      findAndCountFn,
      formatFn: (d) => d.body,
    })({ params: {}, query: {} }, res);

    expect(findFn).to.have.been.calledOnce;
    expect(findAndCountFn).to.not.have.been.called;
    expect(countFn).to.not.have.been.called;
    expect(send.firstCall.args[0]).to.not.have.property("count");

    await get({
      findFn,
      countFn,
      findAndCountFn,
      formatFn: (d) => d.body,
    })({ params: {}, query: { includeCount: "true" } }, res);

    expect(findAndCountFn).to.have.been.calledOnce;
    expect(countFn).to.not.have.been.called;
    expect(send.secondCall.args[0].count).to.equal(1);
  });

  it("skips count and findAndCountFn on CSV downloads", async () => {
    const doc = {
      headers: { id: "row-1", trace: [] },
      body: { name: "alpha" },
    };
    const findFn = fake.resolves([doc]);
    const countFn = fake.resolves(1);
    const findAndCountFn = fake.resolves([[doc], 1]);
    const res = { writeHead: fake(), end: fake() };
    const req = { params: {}, query: { download: "csv", includeCount: "true" } };

    await get({
      findFn,
      countFn,
      findAndCountFn,
      formatCsv: { fields: ["name"], fn: (body) => body },
    })(req, res);

    expect(findFn).to.have.been.calledOnce;
    expect(findAndCountFn).to.not.have.been.called;
    expect(countFn).to.not.have.been.called;
    expect(res.writeHead).to.have.been.calledWith(200);
  });

  it("runs findFn before countFn sequentially when includeCount=true and findAndCountFn is absent", async () => {
    const order = [];
    const doc = {
      headers: { id: "row-1", trace: [] },
      body: { name: "alpha" },
    };
    const findFn = async () => {
      order.push("find:start");
      await Promise.resolve();
      order.push("find:end");
      return [doc];
    };
    const countFn = async () => {
      order.push("count:start");
      return 1;
    };
    const res = { send: fake() };
    const req = { params: {}, query: { includeCount: "true" } };

    await get({
      findFn,
      countFn,
      formatFn: (d) => d.body,
    })(req, res);

    expect(order).to.deep.equal(["find:start", "find:end", "count:start"]);
  });
});
