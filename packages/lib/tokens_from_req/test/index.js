import * as chai from "chai";
import sinonChai from "sinon-chai";
import { fake } from "sinon";
import tokensFromReq from "../index.js";
import { read, write, clear } from "../cookie.js";

chai.use(sinonChai);
const { expect } = chai;

const cookieKey = "some-key";

describe("Tokens from req", () => {
  it("should return the correct bearer token.", () => {
    const token = "some-token-name";
    const req = {
      headers: {
        authorization: `Bearer ${token}`,
      },
      cookies: {},
    };
    expect(tokensFromReq(req)).to.deep.equal({ bearer: token });
  });
  it("should return the correct cookie token.", () => {
    const token = "some-token-name";
    const req = {
      headers: {},
      cookies: {
        [cookieKey]: token,
      },
    };
    expect(tokensFromReq(req, { cookieKey })).to.deep.equal({ cookie: token });
  });
  it("should return the correct basic token.", () => {
    const token = "some-token-name";
    const req = {
      headers: {
        authorization: `Basic ${token}`,
      },
      cookies: {},
    };
    expect(tokensFromReq(req)).to.deep.equal({ basic: token });
  });
  it("should return the correct cookie token and authorization token.", () => {
    const token = "some-token-name";
    const otherToken = "some-other-token-name";
    const req = {
      headers: {
        authorization: `Bearer ${otherToken}`,
      },
      cookies: {
        [cookieKey]: token,
      },
    };
    expect(tokensFromReq(req, { cookieKey })).to.deep.equal({
      cookie: token,
      bearer: otherToken,
    });
  });
  it("should return null if the scheme is incorrect.", () => {
    const token = "some-token-name";
    const req = {
      headers: {
        authorization: `Bear ${token}`,
      },
      cookies: {},
    };
    expect(tokensFromReq(req)).to.deep.equal({});
  });
  it("should return null if authorization is missing.", () => {
    const req = {
      headers: {},
      cookies: {},
    };
    expect(tokensFromReq(req)).to.deep.equal({});
  });
});

describe("Cookie in parts", () => {
  const browser = (cookies = {}) => {
    const res = {
      cookie: fake((name, value) => (cookies[name] = value)),
      clearCookie: fake((name) => delete cookies[name]),
    };
    return { req: { headers: {}, cookies }, res };
  };
  const options = { domain: "some.network", expires: new Date() };
  it("writes a value larger than one cookie in parts and reads it back whole", () => {
    const value = "a.b-c_".repeat(1000);
    const { req, res } = browser();
    write(req, res, cookieKey, value, options);
    expect(Object.keys(req.cookies)).to.deep.equal([
      cookieKey,
      `${cookieKey}.1`,
    ]);
    for (const [name, part, given] of res.cookie.args) {
      expect(Buffer.byteLength(name + part)).to.be.below(3900);
      expect(given).to.equal(options);
    }
    expect(read(req.cookies, cookieKey)).to.equal(value);
    expect(tokensFromReq(req, { cookieKey })).to.deep.equal({ cookie: value });
  });
  it("clears the tail of a longer value when a shorter one replaces it", () => {
    const { req, res } = browser();
    write(req, res, cookieKey, "x".repeat(9000), options);
    write(req, res, cookieKey, "short", options);
    expect(req.cookies).to.deep.equal({ [cookieKey]: "short" });
    // An expiry among the options would keep the cookie instead.
    expect(res.clearCookie.args).to.deep.equal([
      [`${cookieKey}.1`, { domain: "some.network" }],
      [`${cookieKey}.2`, { domain: "some.network" }],
    ]);
  });
  it("clears every part, and the name itself when the request carries none", () => {
    const { req, res } = browser();
    write(req, res, cookieKey, "x".repeat(5000), options);
    clear(req, res, cookieKey, { domain: "some.network" });
    expect(req.cookies).to.deep.equal({});
    const bare = browser();
    clear({ headers: {} }, bare.res, cookieKey);
    expect(bare.res.clearCookie).to.have.been.calledOnceWith(cookieKey);
  });
  it("leaves another cookie with a similar name alone", () => {
    const cookies = { [cookieKey]: "a", [`${cookieKey}.x`]: "b", other: "c" };
    expect(read(cookies, cookieKey)).to.equal("a");
    expect(read(cookies, "missing")).to.equal(undefined);
  });
});
