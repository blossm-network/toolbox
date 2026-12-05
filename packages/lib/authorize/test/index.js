import assert from "node:assert/strict";
import * as chai from "chai";
import sinonChai from "sinon-chai";
chai.use(sinonChai);
const { expect } = chai;
import { restore, fake, replace } from "sinon";

import deps from "../deps.js";
import authorize from "../index.js";

const domain = "some-domain";
const service = "some-service";
const network = "some-network";
const privilege = "some-privilege";

const principal = "some-principal-root";
const internalTokenFn = "some-internal-token-fn";
const externalTokenFn = "some-external-token-fn";

const context = {
  network,
  service,
  any: "any-root",
  principal,
};

describe("Authorize", () => {
  afterEach(() => {
    restore();
  });
  it("should authorize with matching privilege, domain, and service from permission", async () => {
    const permissions = [{ service, domain, privilege }];

    const permissionsLookupFn = fake.returns(permissions);
    const context = "some-context";

    const document = await authorize({
      permissionsLookupFn,
      permissions: [{ service, domain, privilege }],
      internalTokenFn,
      externalTokenFn,
      network,
      principal,
      context,
    });

    expect(permissionsLookupFn).to.have.been.calledWith({
      internalTokenFn,
      externalTokenFn,
      principal,
      context,
    });
    expect(document).to.deep.equal({
      permissions,
    });
  });
  it("should not authorize if theres a mismatch", async () => {
    const permissions = [{ service, domain, privilege: "bogus" }];

    const permissionsLookupFn = fake.returns(permissions);

    const error = new Error("missing permission");
    const message = fake.returns(error);
    replace(deps, "forbiddenError", { message });
    try {
      await authorize({
        permissionsLookupFn,
        permissions: [{ service, domain, privilege }],
        network,
        principal,
      });
      expect.fail("missing permissions must be denied");
    } catch (received) {
      expect(received).to.equal(error);
    }
    expect(message).to.have.been.calledWith("There are missing permissions.");
  });
  it("accepts any matching alternative permission", async () => {
    const matching = { service, domain, privilege };
    const document = await authorize({
      permissionsLookupFn: async () => [matching],
      permissions: [{ service, domain, privilege: "another" }, matching],
      principal,
    });
    expect(document).to.deep.equal({ permissions: [matching] });
  });

  it("denies an empty requirement list even when the principal has permissions", async () => {
    await assert.rejects(
      authorize({
        permissionsLookupFn: async () => [{ service, domain, privilege }],
        permissions: [],
        principal,
      }),
      // Forbidden, not unauthorized: the caller's token stays good.
      { message: "There are missing permissions.", statusCode: 403 },
    );
  });

  it("should authorize with permissions as none", async () => {
    const permissionsLookupFn = fake.throws(
      new Error("lookup must be bypassed"),
    );
    const document = await authorize({
      context,
      permissionsLookupFn,
      permissions: "none",
      network,
    });
    expect(document).to.deep.equal({
      permissions: [],
    });
    expect(permissionsLookupFn).not.to.have.been.called;
  });
  it("should authorize with no sub and permissions as none", async () => {
    const document = await authorize({
      principal,
      permissions: "none",
      network,
    });

    expect(document).to.deep.equal({
      permissions: [],
    });
  });
});
