import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, match, useFakeTimers } from "sinon";

import deps from "../deps.js";
import post from "../index.js";

chai.use(sinonChai);
const { expect } = chai;

let clock;

const now = new Date();

const response = { a: 1 };
const payload = "some-payload";
const issued = "some-issued";
const callerHmac = "some-caller-hmac";
const headers = {
  issued,
};
const name = "some-name";
const domain = "some-domain";
const procesdureContext = "some-procedure-context";
const context = {
  [procesdureContext]: "some-thing",
};
const redirect = "some-redirect";
const claims = "some-claims";
const internalTokenFn = "some-internal-token-fn";
const statusCode = "some-status-code";
const key = "some-key";
const externalTokenNetwork = "some-external-token-network";
const externalTokenKey = "some-external-token-key";

const procedure = "some-procedure";
const hash = "some-hash";
const envDomain = "some-env-domain";
const envService = "some-env-service";
const envNetwork = "some-network";
const host = "some-host";

process.env.OPERATION_HASH = hash;
process.env.DOMAIN = envDomain;
process.env.SERVICE = envService;
process.env.NETWORK = envNetwork;
process.env.HOST = host;
process.env.PROCEDURE = procedure;

const body = {
  payload,
  headers,
};

describe("Command gateway post", () => {
  beforeEach(() => {
    process.env.NODE_ENV = "production";
    clock = useFakeTimers(now.getTime());
  });
  afterEach(() => {
    restore();
    clock.restore();
  });
  it("should call with the correct params", async () => {
    const validateFake = fake();
    replace(deps, "validate", validateFake);
    const tokenToRevokeType = "some-type-to-revoke";
    const tokenToRevokeNetwork = "some-network-to-revoke";
    const issueFake = fake.returns({
      body: {
        ...response,
        _tokens: [{ a: 1 }],
        _revoke: [{ type: tokenToRevokeType, network: tokenToRevokeNetwork }],
      },
      statusCode,
    });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const req = {
      body,
      params: {},
      headers: {},
      callerHmac,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const cookieFake = fake();
    const clearCookieFake = fake();
    const res = {
      cookie: cookieFake,
      status: statusFake,
      clearCookie: clearCookieFake,
    };
    const nodeExternalTokenResult = "some-external-token-result";
    const nodeExternalTokenFnFake = fake.returns(nodeExternalTokenResult);
    await post({
      name,
      domain,
      internalTokenFn,
      nodeExternalTokenFn: nodeExternalTokenFnFake,
      key,
    })(req, res);
    expect(validateFake).to.have.been.calledWith(body);
    expect(commandFake).to.have.been.calledWith({
      name,
      domain,
    });
    expect(clearCookieFake).to.have.been.calledWith(tokenToRevokeType, {
      domain: tokenToRevokeNetwork,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
    expect(setFake).to.have.been.calledWith({
      token: {
        internalFn: internalTokenFn,
        vouchFn: match.func,
        externalFn: match.func,
      },
    });
    expect(
      await setFake.firstCall.args[0].token.externalFn({
        network: externalTokenNetwork,
        key: externalTokenKey,
      }),
    ).to.equal(nodeExternalTokenResult);
    expect(nodeExternalTokenFnFake).to.have.been.calledWith({
      network: externalTokenNetwork,
    });
    expect(issueFake).to.have.been.calledWith(payload, {
      tx: {
        callerHmac,
        path: [
          {
            procedure,
            hash,
            issued,
            timestamp: deps.dateString(),
            domain: envDomain,
            service: envService,
            network: envNetwork,
            host,
          },
        ],
      },
    });
    expect(statusFake).to.have.been.calledWith(statusCode);
    expect(sendFake).to.have.been.calledWith({
      ...response,
    });
  });
  it("should call with the correct params on a different network and different service, with claims and context", async () => {
    const validateFake = fake();
    replace(deps, "validate", validateFake);
    const issueFake = fake.returns({
      body: {
        ...response,
        _tokens: [{ a: 1 }],
      },
      statusCode,
    });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const reqToken = "some-req-token";
    const context1 = "some-context1";
    const context2 = "some-context2";
    const req = {
      context: {
        ...context,
        [context1]: "some",
        [context2]: "some-other",
      },
      claims,
      token: reqToken,
      body,
      params: {},
      headers: {},
      callerHmac,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const cookieFake = fake();
    const res = {
      cookie: cookieFake,
      status: statusFake,
    };
    const network = "some-random-network";
    const service = "some-random-service";
    const nodeExternalTokenResult = "some-node-external-token-result";
    const nodeExternalTokenFnFake = fake.returns(nodeExternalTokenResult);
    await post({
      name,
      domain,
      internalTokenFn,
      nodeExternalTokenFn: nodeExternalTokenFnFake,
      key,
      network,
      service,
      context: [context1, context2],
    })(req, res);
    expect(validateFake).to.have.been.calledWith(body);
    expect(commandFake).to.have.been.calledWith({
      name,
      domain,
      service,
      network,
    });
    expect(setFake).to.have.been.calledWith({
      token: {
        vouchFn: match.func,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == reqToken && result.type == "Bearer";
        }),
        internalFn: internalTokenFn,
      },
      currentToken: req.token,
      claims,
      context: {
        ...context,
        [context1]: "some",
        [context2]: "some-other",
      },
    });
    expect(issueFake).to.have.been.calledWith(payload, {
      tx: {
        callerHmac,
        path: [
          {
            procedure,
            hash,
            issued,
            timestamp: deps.dateString(),
            domain: envDomain,
            service: envService,
            network: envNetwork,
            host,
          },
        ],
      },
    });
    expect(statusFake).to.have.been.calledWith(statusCode);
  });
  it("should call with the correct params on a different network, named as given", async () => {
    const validateFake = fake();
    replace(deps, "validate", validateFake);
    const issueFake = fake.returns({
      body: {
        ...response,
        _tokens: [{ a: 1 }],
      },
      statusCode,
    });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const reqToken = "some-req-token";
    const req = {
      context,
      claims,
      token: reqToken,
      body,
      params: {},
      headers: {},
      callerHmac,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const cookieFake = fake();
    const res = {
      cookie: cookieFake,
      status: statusFake,
    };
    const network = "some-random-network";
    const service = "some-random-service";
    const nodeExternalTokenResult = "some-node-external-token-result";
    const nodeExternalTokenFnFake = fake.returns(nodeExternalTokenResult);
    // The entrypoint resolved the name. No environment changes it here.
    process.env.NODE_ENV = "something-else";
    await post({
      name,
      domain,
      internalTokenFn,
      nodeExternalTokenFn: nodeExternalTokenFnFake,
      key,
      network,
      service,
    })(req, res);
    expect(validateFake).to.have.been.calledWith(body);
    expect(commandFake).to.have.been.calledWith({
      name,
      domain,
      service,
      network,
    });
    expect(setFake).to.have.been.calledWith({
      token: {
        vouchFn: match.func,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == reqToken && result.type == "Bearer";
        }),
        internalFn: internalTokenFn,
      },
      currentToken: req.token,
      claims,
      context,
    });
    expect(issueFake).to.have.been.calledWith(payload, {
      tx: {
        callerHmac,
        path: [
          {
            procedure,
            hash,
            issued,
            timestamp: deps.dateString(),
            domain: envDomain,
            service: envService,
            network: envNetwork,
            host,
          },
        ],
      },
    });
    expect(statusFake).to.have.been.calledWith(statusCode);
  });
  it("should call with the correct params if response is empty", async () => {
    const validateFake = fake();
    replace(deps, "validate", validateFake);
    const issueFake = fake.returns({ statusCode });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const req = {
      context,
      claims,
      body,
      params: {},
      headers: {},
      callerHmac,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const cookieFake = fake();
    const res = {
      status: statusFake,
      cookie: cookieFake,
    };
    const nodeExternalTokenResult = "some-external-token-result";
    const nodeExternalTokenFnFake = fake.returns(nodeExternalTokenResult);
    await post({
      name,
      domain,
      internalTokenFn,
      nodeExternalTokenFn: nodeExternalTokenFnFake,
      key,
    })(req, res);
    expect(validateFake).to.have.been.calledWith(body);
    expect(commandFake).to.have.been.calledWith({
      name,
      domain,
    });
    expect(setFake).to.have.been.calledWith({
      token: {
        internalFn: internalTokenFn,
        vouchFn: match.func,
        externalFn: match.func,
      },
      context,
      claims,
    });
    expect(
      await setFake.firstCall.args[0].token.externalFn({
        network: externalTokenNetwork,
        key: externalTokenKey,
      }),
    ).to.equal(nodeExternalTokenResult);
    expect(nodeExternalTokenFnFake).to.have.been.calledWith({
      network: externalTokenNetwork,
    });
    expect(issueFake).to.have.been.calledWith(payload, {
      tx: {
        callerHmac,
        path: [
          {
            procedure,
            hash,
            issued,
            timestamp: deps.dateString(),
            domain: envDomain,
            service: envService,
            network: envNetwork,
            host,
          },
        ],
      },
    });
    expect(statusFake).to.have.been.calledWith(statusCode);
    expect(sendFake).to.have.been.calledWith();
  });
  it("should call with the correct params if tokens is in the response, token in req, cookies in headers, and idempotenct in req.headers, and root", async () => {
    const validateFake = fake();
    replace(deps, "validate", validateFake);
    const token1Network = "some-token1-network";
    const token1Type = "some-token1-type";
    const token1Value = "some-token1-value";
    const token2Network = "some-token2-network";
    const token2Type = "some-token2-type";
    const token2Value = "some-token2-value";
    const token1 = {
      network: token1Network,
      type: token1Type,
      value: token1Value,
    };
    const token2 = {
      network: token2Network,
      type: token2Type,
      value: token2Value,
    };
    const cookie = "some-cookie";
    const issueFake = fake.returns({
      body: { _tokens: [token1, token2] },
      headers: { "set-cookie": cookie },
      statusCode,
    });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const expSec = Math.floor(now.getTime() / 1000);
    const decodeFake = fake.returns({ claims: { exp: expSec } });
    replace(deps, "decode", decodeFake);
    const reqToken = "some-req-token";
    const idempotency = "some-idempotency";
    const root = "some-root";
    const req = {
      context,
      claims,
      body: {
        ...body,
        headers: {
          ...body.headers,
          idempotency,
        },
        root,
      },
      token: reqToken,
      params: {},
      headers: {},
      callerHmac,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const cookieFake = fake();
    const resAppendFake = fake();
    const res = {
      append: resAppendFake,
      cookie: cookieFake,
      status: statusFake,
    };
    const nodeExternalTokenFnFake = fake();
    await post({
      name,
      domain,
      internalTokenFn,
      nodeExternalTokenFn: nodeExternalTokenFnFake,
      key,
    })(req, res);
    expect(nodeExternalTokenFnFake).to.not.have.been.called;
    expect(resAppendFake).to.have.been.calledOnceWithExactly(
      "set-cookie",
      cookie,
    );
    expect(cookieFake).to.have.been.calledTwice;
    expect(cookieFake).to.have.been.calledWith(token1Type, token1Value, {
      domain: token1Network,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      expires: new Date(expSec * 1000),
    });
    expect(cookieFake).to.have.been.calledWith(token2Type, token2Value, {
      domain: token2Network,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      expires: new Date(expSec * 1000),
    });
    expect(validateFake).to.have.been.calledWith({
      ...body,
      headers: {
        ...body.headers,
        idempotency,
      },
      root,
    });
    expect(commandFake).to.have.been.calledWith({
      name,
      domain,
    });
    expect(setFake).to.have.been.calledWith({
      token: {
        internalFn: internalTokenFn,
        vouchFn: match.func,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == reqToken && result.type == "Bearer";
        }),
      },
      currentToken: reqToken,
      context,
      claims,
    });
    expect(issueFake).to.have.been.calledWith(payload, {
      root,
      headers: {
        idempotency,
      },
      tx: {
        callerHmac,
        path: [
          {
            procedure,
            hash,
            issued,
            timestamp: deps.dateString(),
            domain: envDomain,
            service: envService,
            network: envNetwork,
            host,
          },
        ],
      },
    });
    expect(decodeFake.getCall(0)).to.have.been.calledWith(token1Value);
    expect(decodeFake.getCall(1)).to.have.been.calledWith(token2Value);
    expect(sendFake).to.have.been.calledWith({});
    expect(statusFake).to.have.been.calledWith(statusCode);
  });
  it("sets opaque refresh cookies with SameSite=Strict and forwards tokenSource", async () => {
    replace(deps, "validate", fake());
    const expiresSec = Math.floor(now.getTime() / 1000) + 90 * 24 * 3600;
    const issueFake = fake.returns({
      body: {
        accessToken: "jwt-access",
        _tokens: [
          {
            type: "refresh",
            network: envNetwork,
            value: "session-root.opaque-secret",
            expires: expiresSec,
          },
        ],
        _revoke: [{ type: "refresh", network: envNetwork }],
      },
      statusCode: 202,
    });
    replace(deps, "command", fake.returns({ set: fake.returns({ issue: issueFake }) }));
    const decodeFake = fake();
    replace(deps, "decode", decodeFake);
    const cookieFake = fake();
    const clearCookieFake = fake();
    const sendFake = fake();
    const res = {
      cookie: cookieFake,
      clearCookie: clearCookieFake,
      status: fake.returns({ send: sendFake }),
    };
    const req = {
      body,
      params: {},
      headers: {},
      token: "session-root.old-secret",
      tokenSource: "cookie",
      callerHmac,
    };
    await post({
      name: "refresh",
      domain: "session",
      internalTokenFn,
      nodeExternalTokenFn: fake(),
      key: "refresh",
    })(req, res);
    expect(decodeFake).to.not.have.been.called;
    expect(issueFake.firstCall.args[1].options).to.deep.equal({
      tokenSource: "cookie",
    });
    expect(cookieFake).to.have.been.calledWith(
      "refresh",
      "session-root.opaque-secret",
      {
        domain: envNetwork,
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        expires: new Date(expiresSec * 1000),
      },
    );
    expect(clearCookieFake).to.have.been.calledWith("refresh", {
      domain: envNetwork,
      httpOnly: true,
      secure: true,
      sameSite: "strict",
    });
    expect(sendFake).to.have.been.calledWith({ accessToken: "jwt-access" });
  });
  it("should throw correctly", async () => {
    const errorMessage = "error-message";
    const validateFake = fake.rejects(new Error(errorMessage));
    replace(deps, "validate", validateFake);
    const req = {
      context,
      body,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const cookieFake = fake();
    const res = {
      status: statusFake,
      cookie: cookieFake,
    };
    try {
      await post({ name, domain, internalTokenFn })(req, res);
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(e.message).to.equal(errorMessage);
    }
  });
  it("should redirect correctly if command throws 403", async () => {
    const errMessage = "some-error-message";

    const ForbiddenError = Error;
    ForbiddenError.prototype.statusCode = 403;
    ForbiddenError.prototype.message = errMessage;

    const validateFake = fake();
    replace(deps, "validate", validateFake);
    const issueFake = fake.throws(new ForbiddenError());
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const req = {
      body,
      params: {},
      headers: {},
      callerHmac,
    };
    const sendFake = fake();
    const statusFake = fake.returns({
      send: sendFake,
    });
    const cookieFake = fake();
    const res = {
      cookie: cookieFake,
      status: statusFake,
    };
    const nodeExternalTokenResult = "some-external-token-result";
    const nodeExternalTokenFnFake = fake.returns(nodeExternalTokenResult);

    const error = "some-error";
    const messageFake = fake.returns(error);
    replace(deps, "forbiddenError", {
      message: messageFake,
    });
    try {
      await post({
        name,
        domain,
        internalTokenFn,
        nodeExternalTokenFn: nodeExternalTokenFnFake,
        key,
        redirect,
      })(req, res);
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(messageFake).to.have.been.calledWith(errMessage, {
        info: { redirect },
      });
      expect(e).to.equal(error);
    }
  });
  it("should pass on the name the server gave the caller, and never read an address", async () => {
    const issueFake = fake.returns({ body: {}, statusCode: 200 });
    const setFake = fake.returns({ issue: issueFake });
    replace(deps, "validate", fake());
    replace(deps, "command", fake.returns({ set: setFake }));
    const res = { status: fake.returns({ send: fake() }), set: fake() };
    res.set = fake.returns(res);
    const txFor = async (req) => {
      await post({ name: "some-name", domain: "some-domain" })(
        { body: { payload: {}, headers: {} }, headers: {}, ...req },
        res,
      );
      return issueFake.lastCall.args[1].tx;
    };
    expect((await txFor({ callerHmac })).callerHmac).to.equal(callerHmac);
    // No name from the server: none is made here from the request.
    const unnamed = await txFor({
      headers: { "x-forwarded-for": "203.0.113.5" },
      ip: "203.0.113.5",
    });
    expect(unnamed).to.have.all.keys("path");
    expect(JSON.stringify(unnamed)).to.not.include("203.0.113.5");
  });
  // The real command RPC, to the transport: only the HTTP send is replaced.
  describe("a route passed on to another network", () => {
    const network = "some-other-network";
    let send;
    // The transport reads responses on real timers.
    beforeEach(() => clock.restore());
    const forward = async ({ nodeToken, userToken } = {}) => {
      replace(deps, "validate", fake());
      send = fake(async () => new Response("{}", { status: 202 }));
      replace(globalThis, "fetch", send);
      const res = { status: fake.returns({ send: fake() }) };
      await post({
        name,
        domain,
        service: "some-service",
        network,
        nodeExternalTokenFn: fake.resolves(nodeToken),
      })({ body, headers: {}, ...(userToken && { token: userToken }) }, res);
      return res.status.firstCall.args[0];
    };
    const sent = () => new Headers(send.firstCall.args[1].headers);

    it("fails before anything is sent when the node has no key for the network", async () => {
      let error;
      try {
        await forward({ nodeToken: null });
      } catch (e) {
        error = e;
      }
      expect(error.statusCode).to.equal(500);
      expect(error.message).to.equal(
        `Missing node key configuration for network "${network}".`,
      );
      expect(send).to.not.have.been.called;
    });
    it("is sent with no token in a local build, where the node has no keys", async () => {
      process.env.NODE_ENV = "local";
      expect(await forward({ nodeToken: null })).to.equal(202);
      expect(send).to.have.been.calledOnce;
      expect(`${send.firstCall.args[0]}`).to.equal(
        `http://c.${domain}.some-service.${network}/${name}`,
      );
      expect(sent().has("authorization")).to.be.false;
    });
    it("is sent with the node's token when it has one", async () => {
      await forward({ nodeToken: { token: "node-token", type: "Bearer" } });
      expect(sent().get("authorization")).to.equal("Bearer node-token");
    });
    it("is sent with a user's token alone when the node cannot vouch", async () => {
      expect(
        await forward({ nodeToken: null, userToken: "user-token" }),
      ).to.equal(202);
      expect(sent().get("authorization")).to.equal("Bearer user-token");
      expect(sent().has("blossm-network-token")).to.be.false;
    });
    it("appends only HttpOnly, Secure cookies scoped to local NETWORK from a remote gateway", async () => {
      replace(deps, "validate", fake());
      const validCookie = `access=abc; Domain=${envNetwork}; HttpOnly; Secure; SameSite=Lax`;
      const dottedCookie = `access.1=def; Domain=.${envNetwork}; HttpOnly; Secure`;
      const hostOnlyCookie = "access=evil; HttpOnly; Secure";
      const foreignCookie = "access=evil; Domain=evil.test; HttpOnly; Secure";
      const insecureCookie = `access=evil; Domain=${envNetwork}; HttpOnly`;
      const noHttpOnlyCookie = `access=evil; Domain=${envNetwork}; Secure`;

      const headers = new Headers();
      for (const c of [
        validCookie,
        dottedCookie,
        hostOnlyCookie,
        foreignCookie,
        insecureCookie,
        noHttpOnlyCookie,
      ]) {
        headers.append("set-cookie", c);
      }
      send = fake.resolves(
        new Response(JSON.stringify({}), { status: 200, headers }),
      );
      replace(globalThis, "fetch", send);

      const appendFake = fake();
      const res = {
        append: appendFake,
        status: fake.returns({ send: fake() }),
      };
      await post({
        name,
        domain,
        service: "some-service",
        network,
        nodeExternalTokenFn: fake.resolves({
          token: "node-token",
          type: "Bearer",
        }),
      })({ body, headers: {} }, res);

      expect(appendFake).to.have.been.calledTwice;
      expect(appendFake).to.have.been.calledWithExactly(
        "set-cookie",
        validCookie,
      );
      expect(appendFake).to.have.been.calledWithExactly(
        "set-cookie",
        dottedCookie,
      );
    });
  });
});
