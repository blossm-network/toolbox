import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, fake, replace, useFakeTimers } from "sinon";
import deps from "../deps.js";
import gcpToken, { resetCache } from "../index.js";

chai.use(sinonChai);
const { expect } = chai;

const hash = "some-operation-hash";

const gcpRegion = "some-region";
const gcpComputeUrlId = "some-gcp-compute-url-id";
const name = "some-name";

process.env.GCP_REGION = gcpRegion;
process.env.GCP_COMPUTE_URL_ID = gcpComputeUrlId;

describe("Gcp token", () => {
  afterEach(() => {
    resetCache();
    restore();
  });
  it("should call correctly in staging", async () => {
    process.env.NODE_ENV = "staging";

    const body = "some-body";
    const response = {
      body,
    };
    const getFake = fake.returns(response);
    replace(deps, "get", getFake);

    const result = await gcpToken({ hash, name });

    const url = `https://${gcpRegion}-${name}-${hash}-${gcpComputeUrlId}.${gcpRegion}.run.app`;

    expect(
      getFake
    ).to.have.been.calledWith(
      `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${url}`,
      { headers: { "Metadata-Flavor": "Google" } }
    );
    expect(result).to.deep.equal({ token: body, type: "Bearer" });
  });
  it("should call correctly with error", async () => {
    process.env.NODE_ENV = "staging";

    const response = {
      statusCode: 300,
    };
    const getFake = fake.returns(response);
    replace(deps, "get", getFake);

    const result = await gcpToken({ hash, name });

    const url = `https://${gcpRegion}-${name}-${hash}-${gcpComputeUrlId}.${gcpRegion}.run.app`;

    expect(
      getFake
    ).to.have.been.calledWith(
      `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${url}`,
      { headers: { "Metadata-Flavor": "Google" } }
    );
    expect(result).to.be.null;
  });
  it("caches tokens for 50 minutes, returns fresh objects, and refreshes after expiry", async () => {
    const clock = useFakeTimers({ now: 1000 });
    try {
      let calls = 0;
      const getFake = fake(() => ({ body: `token-${++calls}` }));
      replace(deps, "get", getFake);

      const first = await gcpToken({ hash, name });
      first.token = "mutated";
      const second = await gcpToken({ hash, name });
      expect(getFake).to.have.been.calledOnce;
      expect(second).to.deep.equal({ token: "token-1", type: "Bearer" });

      clock.tick(50 * 60 * 1000 - 1);
      expect(await gcpToken({ hash, name })).to.deep.equal({
        token: "token-1",
        type: "Bearer",
      });
      expect(getFake).to.have.been.calledOnce;

      clock.tick(1);
      expect(await gcpToken({ hash, name })).to.deep.equal({
        token: "token-2",
        type: "Bearer",
      });
      expect(getFake).to.have.been.calledTwice;
    } finally {
      clock.restore();
    }
  });
  it("deduplicates concurrent fetches and never caches error responses", async () => {
    let release;
    const getFake = fake(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    replace(deps, "get", getFake);

    const p1 = gcpToken({ hash, name });
    const p2 = gcpToken({ hash, name });
    expect(getFake).to.have.been.calledOnce;
    release({ statusCode: 500 });
    expect(await Promise.all([p1, p2])).to.deep.equal([null, null]);

    restore();
    const nextFake = fake.resolves({ body: "recovered" });
    replace(deps, "get", nextFake);
    expect(await gcpToken({ hash, name })).to.deep.equal({
      token: "recovered",
      type: "Bearer",
    });
    expect(nextFake).to.have.been.calledOnce;
  });
});
