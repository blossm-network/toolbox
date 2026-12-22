import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, fake, replace } from "sinon";

import verifier from "@blossm/verify-access-token";
import verifierDeps from "@blossm/verify-access-token/deps.js";
import { publicError } from "@blossm/errors";

import deps from "../deps.js";
import authenticationMiddleware, { carry } from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

const verifyFn = "some-verify-fn";
const keyClaimsFn = "some-claims-fn";
const algorithm = "some-algorithm";
const audience = "some-audience";
const allowBasic = "some-allow-basic";
const cookieKey = "some-cookie-key";

const jwt = "some-bearer";

describe("Authentication middleware", () => {
  before(() => {
    process.env.NETWORK = "some-network";
  });
  after(() => {
    delete process.env.NETWORK;
  });
  afterEach(() => {
    restore();
  });
  it("should call correctly", async () => {
    const iss = "some-iss";
    const aud = "some-aud";
    const sub = "some-sub";
    const exp = "some-exp";
    const iat = "some-iat";
    const jti = "some-jti";
    const context = "some-context";
    const jwt = "some-jwt";
    const claims = {
      context,
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    };
    const req = {};

    const tokensFromReqFake = fake.returns({ bearer: jwt });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const authenticateFake = fake.returns(claims);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      cookieKey,
    })(req, null, nextFake);

    expect(tokensFromReqFake).to.have.been.calledWith(req, { cookieKey });
    expect(req.tokenCookie).to.equal(cookieKey);
    expect(authenticateFake).to.have.been.calledWith({
      jwt,
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
    });
    expect(req.context).to.deep.equal(context);
    expect(req.token).to.deep.equal(jwt);
    expect(req.claims).to.deep.equal({
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    });
    expect(nextFake).to.have.been.calledOnce;
  });
  it("should call correctly with context protection", async () => {
    const iss = "some-iss";
    const aud = "some-aud";
    const sub = "some-sub";
    const exp = "some-exp";
    const iat = "some-iat";
    const jti = "some-jti";
    const context = {
      some: {
        root: "some-root",
        service: "some-service",
        network: "some-network",
      },
    };
    const jwt = "some-jwt";
    const claims = {
      context,
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    };
    const req = {};

    const tokensFromReqFake = fake.returns({ bearer: jwt });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const authenticateFake = fake.returns(claims);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      cookieKey,
      protection: {
        some: [
          {
            root: "some-root",
            service: "some-service",
            network: "some-network",
          },
        ],
      },
    })(req, null, nextFake);

    expect(tokensFromReqFake).to.have.been.calledWith(req, { cookieKey });
    expect(authenticateFake).to.have.been.calledWith({
      jwt,
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
    });
    expect(req.context).to.deep.equal(context);
    expect(req.token).to.deep.equal(jwt);
    expect(req.claims).to.deep.equal({
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    });
    expect(nextFake).to.have.been.calledOnce;
  });
  it("should call correctly with cookie token", async () => {
    const iss = "some-iss";
    const aud = "some-aud";
    const sub = "some-sub";
    const exp = "some-exp";
    const iat = "some-iat";
    const jti = "some-jti";
    const context = "some-context";
    const jwt = "some-jwt";
    const claims = {
      context,
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    };
    const req = {};

    const tokensFromReqFake = fake.returns({ cookie: jwt });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const authenticateFake = fake.returns(claims);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      cookieKey,
    })(req, null, nextFake);

    expect(tokensFromReqFake).to.have.been.calledWith(req, { cookieKey });
    expect(authenticateFake).to.have.been.calledWith({
      jwt,
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
    });
    expect(req.context).to.deep.equal(context);
    expect(req.token).to.deep.equal(jwt);
    expect(req.claims).to.deep.equal({
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    });
    expect(nextFake).to.have.been.calledOnce;
  });
  it("should call correctly with basic", async () => {
    const iss = "some-iss";
    const aud = "some-aud";
    const sub = "some-sub";
    const exp = "some-exp";
    const iat = "some-iat";
    const jti = "some-jti";
    const context = "some-context";
    const claims = {
      context,
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    };
    const req = {};

    const basic = "some-basic";
    const tokensFromReqFake = fake.returns({ basic });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const authenticateFake = fake.returns(claims);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      cookieKey,
      allowBasic: true,
    })(req, null, nextFake);

    expect(tokensFromReqFake).to.have.been.calledWith(req, { cookieKey });
    expect(authenticateFake).to.have.been.calledWith({
      basic,
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
    });
    expect(req.context).to.deep.equal(context);
    expect(req.token).to.be.undefined;
    expect(req.claims).to.deep.equal({
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    });
    expect(nextFake).to.have.been.calledOnce;
  });
  it("should call correctly with basic without allowBasic", async () => {
    const iss = "some-iss";
    const aud = "some-aud";
    const sub = "some-sub";
    const exp = "some-exp";
    const iat = "some-iat";
    const jti = "some-jti";
    const context = "some-context";
    const claims = {
      context,
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    };
    const req = {};

    const basic = "some-basic";
    const tokensFromReqFake = fake.returns({ basic });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const authenticateFake = fake.returns(claims);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      cookieKey,
    })(req, null, nextFake);

    expect(authenticateFake).to.have.been.calledWith({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
    });
  });
  it("should call correctly with strict off", async () => {
    const tokensFromReqFake = fake.returns({ bearer: jwt });
    replace(deps, "tokensFromReq", tokensFromReqFake);

    const errorMessage = "some-error-message";
    const error = Object.assign(new Error(errorMessage), { statusCode: 401 });
    const authenticateFake = fake.rejects(error);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    const req = {};

    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      protection: "bogus",
      allowBasic,
      cookieKey,
    })(req, null, nextFake);

    expect(authenticateFake).to.have.been.calledWith({
      jwt,
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
    });
    expect(req.token).to.equal(jwt);
    expect(nextFake).to.have.been.calledOnceWithExactly();
  });
  it("should throw correctly with wrong protection", async () => {
    const iss = "some-iss";
    const aud = "some-aud";
    const sub = "some-sub";
    const exp = "some-exp";
    const iat = "some-iat";
    const jti = "some-jti";
    const context = {
      some: {
        root: "some-bogus-root",
        service: "some-service",
        network: "some-network",
      },
    };
    const claims = {
      context,
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    };
    const req = {};

    const basic = "some-basic";
    const tokensFromReqFake = fake.returns({ basic });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const authenticateFake = fake.returns(claims);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "unauthorizedError", {
      message: messageFake,
    });
    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      protection: {
        some: [
          {
            root: "some-root",
            service: "some-service",
            network: "some-network",
          },
        ],
      },
      allowBasic,
      cookieKey,
    })(req, null, nextFake);
    expect(messageFake).to.have.been.calledWith("This route is protected.");
    expect(nextFake).to.have.been.calledWith(error);
  });
  it("should throw correctly with no protection", async () => {
    const iss = "some-iss";
    const aud = "some-aud";
    const sub = "some-sub";
    const exp = "some-exp";
    const iat = "some-iat";
    const jti = "some-jti";
    const context = "some-context";
    const claims = {
      context,
      iss,
      aud,
      sub,
      exp,
      iat,
      jti,
    };
    const req = {};

    const basic = "some-basic";
    const tokensFromReqFake = fake.returns({ basic });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const authenticateFake = fake.returns(claims);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "unauthorizedError", {
      message: messageFake,
    });
    await authenticationMiddleware({
      verifyFn,
      keyClaimsFn,
      audience,
      algorithm,
      protection: {
        some: [
          {
            root: "some-root",
            service: "some-service",
            network: "some-network",
          },
        ],
      },
      allowBasic,
      cookieKey,
    })(req, null, nextFake);
    expect(messageFake).to.have.been.calledWith("This route is protected.");
    expect(nextFake).to.have.been.calledWith(error);
  });
  it("should throw correctly", async () => {
    const tokensFromReqFake = fake.returns({ bearer: jwt });
    replace(deps, "tokensFromReq", tokensFromReqFake);
    const req = {};

    const errorMessage = "some-error-message";
    const error = new Error(errorMessage);
    const authenticateFake = fake.rejects(error);
    replace(deps, "authenticate", authenticateFake);

    const nextFake = fake();

    await authenticationMiddleware(verifyFn)(req, null, nextFake);
    expect(nextFake).to.have.been.calledWith(error);
  });
});

describe("Carrying a token on", () => {
  afterEach(() => {
    restore();
  });
  it("keeps the token as it came and checks nothing", async () => {
    const authenticateFake = fake();
    replace(deps, "authenticate", authenticateFake);
    for (const [carried, token, tokenSource] of [
      [
        { headers: { authorization: "Bearer some-bearer" } },
        "some-bearer",
        "bearer",
      ],
      [
        { headers: {}, cookies: { "some-key": "some-cookie" } },
        "some-cookie",
        "cookie",
      ],
      [
        {
          headers: { authorization: "Bearer some-bearer" },
          cookies: { "some-key": "some-cookie" },
        },
        "some-bearer",
        "bearer",
      ],
      [{ headers: { authorization: "Basic some-basic" } }, undefined, undefined],
      [{ headers: {} }, undefined, undefined],
    ]) {
      const req = { ...carried };
      const next = fake();
      carry({ cookieKey: "some-key" })(req, null, next);
      expect(next).to.have.been.calledOnceWithExactly();
      expect(req).to.deep.equal({
        ...carried,
        ...(token && { token, tokenSource }),
        tokenCookie: "some-key",
      });
    }
    expect(authenticateFake).to.not.have.been.called;
  });
});

describe("Required context authentication", () => {
  for (const headers of [
    {},
    { authorization: "Bearer invalid.invalid.invalid" },
  ]) {
    it(`rejects ${
      headers.authorization ? "invalid" : "missing"
    } credentials before checking context`, async () => {
      const next = fake();
      await authenticationMiddleware({
        protection: {
          scene: [
            { root: "allowed", service: "core", network: "example.test" },
          ],
        },
        audience: "example.test",
        verifyFn: () => false,
      })({ headers }, null, next);
      expect(next).to.have.been.calledOnce;
      expect(next.firstCall.args[0]).to.be.instanceOf(Error);
    });
  }
});

describe("Optional context authentication", () => {
  it("keeps only the context entries of this network and the base network", async () => {
    const network = process.env.NETWORK;
    const core = process.env.CORE_NETWORK;
    process.env.NETWORK = "here.test";
    process.env.CORE_NETWORK = "core.test";
    const kept = {
      network: "elsewhere.test",
      session: { root: "s", service: "core", network: "core.test" },
      chat: { root: "c", service: "chat", network: "here.test" },
      device: { os: "some-os" },
    };
    const req = {};
    replace(deps, "tokensFromReq", fake.returns({ bearer: jwt }));
    replace(
      deps,
      "authenticate",
      fake.returns({
        context: {
          ...kept,
          // A scene's subject from another network, under names that mean
          // something here.
          key: { root: "k", service: "system", network: "elsewhere.test" },
          node: { root: "n", service: "system", network: "elsewhere.test" },
        },
      }),
    );
    try {
      await authenticationMiddleware({ verifyFn })(req, null, fake());
      expect(req.context).to.deep.equal(kept);
    } finally {
      restore();
      if (network === undefined) delete process.env.NETWORK;
      else process.env.NETWORK = network;
      if (core === undefined) delete process.env.CORE_NETWORK;
      else process.env.CORE_NETWORK = core;
    }
  });
  describe("a vouched route", () => {
    const user = { network: "there.test", session: { root: "s" } };
    const node = {
      network: "there.test",
      key: { root: "k" },
      connection: { root: "c" },
    };
    const run = async ({
      by = node,
      header = "some-network-token",
      caller = user,
    } = {}) => {
      replace(deps, "tokensFromReq", fake.returns({ bearer: jwt }));
      const authenticateFake = fake(async ({ jwt: token }) => ({
        context: token == jwt ? caller : by,
      }));
      replace(deps, "authenticate", authenticateFake);
      const req = { headers: header ? { [deps.networkHeader]: header } : {} };
      const next = fake();
      try {
        await authenticationMiddleware({
          verifyFn,
          audience,
          algorithm,
          vouched: true,
          // Even on a route that otherwise lets anyone through.
          protection: "none",
        })(req, null, next);
        // The handler passes what was thrown to next.
        const [error] = next.lastCall.args;
        return { req, authenticateFake, statusCode: error && error.statusCode };
      } finally {
        restore();
      }
    };
    it("lets a request through when the user's own network stands behind it", async () => {
      const { req, authenticateFake } = await run();
      expect(req.vouchedBy).to.deep.equal(node);
      // The network's token is verified like any other.
      expect(authenticateFake.lastCall.args[0]).to.deep.equal({
        jwt: "some-network-token",
        verifyFn,
        audience,
        algorithm,
      });
    });
    it("refuses without the network's token", async () => {
      expect((await run({ header: null })).statusCode).to.equal(403);
    });
    it("refuses a token of another network", async () => {
      expect(
        (await run({ by: { ...node, network: "elsewhere.test" } })).statusCode,
      ).to.equal(403);
    });
    it("refuses when neither token names a network", async () => {
      // Two tokens that name no network do not name the same one.
      const { network: _, ...unnamed } = node;
      for (const caller of [undefined, {}, { session: { root: "s" } }])
        for (const by of [unnamed, { ...unnamed, network: "" }]) {
          const { req, statusCode } = await run({ by, caller });
          expect(statusCode).to.equal(403);
          expect(req.vouchedBy).to.equal(undefined);
        }
      // Nor does a vouch with no context at all pass.
      expect((await run({ by: null })).statusCode).to.equal(403);
    });
    it("refuses a token that isn't a node's connection", async () => {
      // A second user's token, or a key's own sign-in.
      for (const by of [user, { ...node, connection: undefined }])
        expect((await run({ by })).statusCode).to.equal(403);
    });
  });
  it("continues anonymously when optional context credentials are absent", async () => {
    const next = fake();
    const req = { headers: {} };
    await authenticationMiddleware({ protection: "context" })(req, null, next);
    expect(next).to.have.been.calledOnceWithExactly();
    expect(req.context).to.equal(undefined);
  });

  // A route that takes a caller or none, with everything real but the
  // request for the public key: the token's checks, and the verifier that
  // fetches the key version a token names.
  describe("with optional credentials", () => {
    const part = (value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const future = Math.floor(Date.now() / 1000) + 60;
    const signed = ({ header = {}, claims = {} } = {}) =>
      [
        part({ alg: "ML-DSA-65", kid: "access-1", ...header }),
        part({ aud: "here.network", exp: future, context: {}, ...claims }),
        part("signature"),
      ].join(".");

    // The verifier's answer for a token: `key` is how the public key
    // request goes, and `verified` whether the signature then holds.
    let keyRequest;
    const run = async ({
      bearer,
      verified = true,
      protection = "context",
    } = {}) => {
      replace(verifierDeps, "get", async () => keyRequest());
      replace(verifierDeps, "createPublicKey", () => ({
        asymmetricKeyType: "ml-dsa-65",
      }));
      replace(verifierDeps, "verify", () => verified);
      const next = fake();
      const req = {
        headers: { ...(bearer && { authorization: `Bearer ${bearer}` }) },
      };
      await authenticationMiddleware({
        // Never cached, so every request asks for the key.
        verifyFn: verifier({ url: "https://key.url", cacheMilliseconds: 0 }),
        audience: "here.network",
        algorithm: "ML-DSA-65",
        protection,
      })(req, null, next);
      expect(next).to.have.been.calledOnce;
      return { req, error: next.firstCall.args[0] };
    };
    const found = async () => ({
      statusCode: 200,
      body: JSON.stringify({
        keys: [
          {
            kty: "AKP",
            alg: "ML-DSA-65",
            use: "sig",
            kid: "access-1",
            pub: "cHVi",
          },
        ],
      }),
    });
    beforeEach(() => {
      keyRequest = found;
    });
    afterEach(restore);

    it("takes a good token's context", async () => {
      const { req, error } = await run({
        bearer: signed({ claims: { context: { session: "some-session" } } }),
      });
      expect(error).to.equal(undefined);
      expect(req.context).to.deep.equal({ session: "some-session" });
    });

    for (const [credentials, given] of [
      ["absent", () => ({})],
      ["malformed", () => ({ bearer: "not-a-token" })],
      [
        "signed with another algorithm",
        () => ({ bearer: signed({ header: { alg: "HS256" } }) }),
      ],
      ["forged", () => ({ bearer: signed(), verified: false })],
      [
        "expired",
        () => ({
          bearer: signed({
            claims: { exp: Math.floor(Date.now() / 1000) - 10 },
          }),
        }),
      ],
      [
        "for another audience",
        () => ({ bearer: signed({ claims: { aud: "there.network" } }) }),
      ],
      // Signed, but not saying who it is for.
      [
        "without an audience",
        () => ({ bearer: signed({ claims: { aud: undefined } }) }),
      ],
      [
        "with an audience that is not valid",
        () => ({ bearer: signed({ claims: { aud: [123] } }) }),
      ],
      [
        "with claims that are not an object",
        () => ({
          bearer: [
            part({ alg: "ML-DSA-65", kid: "access-1" }),
            part(null),
            "c2ln",
          ].join("."),
        }),
      ],
      [
        "without an expiry",
        () => ({ bearer: signed({ claims: { exp: undefined } }) }),
      ],
      [
        "with a start that is not a NumericDate",
        () => ({ bearer: signed({ claims: { nbf: "not-a-number" } }) }),
      ],
      [
        "signed by a key version that is not there",
        () => {
          keyRequest = async () => ({ statusCode: 404 });
          return { bearer: signed() };
        },
      ],
    ])
      it(`goes on with no caller when the credentials are ${credentials}`, async () => {
        const { req, error } = await run(given());
        expect(error).to.equal(undefined);
        expect(req.context).to.equal(undefined);
      });

    it("takes a signed token with no context as a caller with none", async () => {
      const { req, error } = await run({
        bearer: signed({ claims: { context: undefined } }),
      });
      expect(error).to.equal(undefined);
      expect(req.context).to.equal(undefined);
    });

    // The same tokens on a route that must have a caller: refused, as bad
    // credentials and not as a fault here.
    for (const [token, claims, protection] of [
      ["without an audience", { aud: undefined }, "strict"],
      ["without a context", { context: undefined }, { domain: [] }],
    ])
      it(`answers 401 for a signed token ${token} where a caller is required`, async () => {
        const { error } = await run({ bearer: signed({ claims }), protection });
        expect(error.statusCode).to.equal(401);
      });

    for (const [failure, request] of [
      ["answers 503", async () => ({ statusCode: 503 })],
      ["answers 500", async () => ({ statusCode: 500 })],
      [
        "cannot be reached",
        async () => {
          throw Object.assign(new Error("connect ECONNREFUSED"), {
            code: "ECONNREFUSED",
          });
        },
      ],
      [
        "answers what is not a key",
        async () => ({ statusCode: 200, body: "" }),
      ],
    ])
      it(`does not go on when the public key request ${failure}`, async () => {
        keyRequest = request;
        const { req, error } = await run({ bearer: signed() });
        expect(error).to.be.an.instanceOf(Error);
        // Not a refusal of the credentials: the error handler answers 500.
        expect(publicError(error).statusCode).to.equal(500);
        expect(req.context).to.equal(undefined);
      });
  });
});
