import "./local_cache.js";
import * as chai from "chai";
import sinonChai from "sinon-chai";
chai.use(sinonChai);
const { expect } = chai;
import { restore, fake, replace, match, spy, stub, useFakeTimers } from "sinon";
import deps from "../deps.js";
import connectionToken from "../index.js";
import { create } from "@blossm/jwt";

const token = "some-token";
const root = "some-credentials-root";
const secret = "some-credentials-secret";
const expSec = 253370937732;
const exp = new Date(expSec * 1000).toISOString();
const expiredExp = "2000-01-03T00:02:12.000Z";
const network = "some-network";
const basicToken = "some-basic-token";
const source = "source.example.test";
const keyFor = (target, keyRoot = root) =>
  `_cToken.${JSON.stringify([source, target, keyRoot])}`;
const secretFn = async () => secret;
const use = "connection-token";
// The cache's summary lines are kept out of the test report.
const { write } = process.stdout;
beforeEach(() => {
  process.stdout.write = function (chunk, ...rest) {
    return (
      String(chunk).includes("redis_cache_summary") ||
      write.call(this, chunk, ...rest)
    );
  };
});
afterEach(() => {
  process.stdout.write = write;
});
let previousSource;
beforeEach(() => {
  previousSource = process.env.NETWORK;
  process.env.NETWORK = source;
});
afterEach(() => {
  if (previousSource === undefined) delete process.env.NETWORK;
  else process.env.NETWORK = previousSource;
});

describe("Connection token", () => {
  afterEach(() => {
    restore();
  });
  it("should call correctly", async () => {
    const issueFake = fake.returns({ body: { token: { value: token } } });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const decodeFake = fake.returns({ claims: { exp: expSec } });
    replace(deps, "decode", decodeFake);
    const basicTokenFake = fake.returns(basicToken);
    replace(deps, "basicToken", basicTokenFake);
    const credentialsFnFake = fake.returns({ root, secretFn });
    const writeObjectFake = fake();
    const readObjectFake = stub()
      .onFirstCall()
      .returns(null)
      .onSecondCall()
      .returns({
        token,
        exp,
      });
    const touchFake = fake();
    replace(deps, "redis", {
      writeObject: writeObjectFake,
      readObject: readObjectFake,
      touch: touchFake,
    });
    const result = await connectionToken({
      credentialsFn: credentialsFnFake,
    })({ network });
    expect(commandFake).to.have.been.calledWith({
      name: "open",
      domain: "connection",
      service: "system",
      network,
    });
    expect(decodeFake).to.have.been.calledWith(token);
    expect(setFake).to.have.been.calledWith({
      token: { externalFn: match((fn) => fn() == basicToken) },
    });
    expect(basicTokenFake).to.have.been.calledWith({
      root,
      secret,
    });
    expect(issueFake).to.have.been.calledWith();
    expect(credentialsFnFake).to.have.been.calledWith({ network });
    expect(result).to.deep.equal({ token, type: "Bearer" });
    const anotherResult = await connectionToken({
      credentialsFn: credentialsFnFake,
    })({ network });
    expect(readObjectFake).to.have.always.been.calledWithExactly(
      keyFor(network),
      { use },
    );
    expect(writeObjectFake).to.have.been.calledOnceWithExactly(
      keyFor(network),
      { token, exp },
      { seconds: 604800, use },
    );
    expect(touchFake).to.have.been.calledOnceWithExactly(keyFor(network), {
      seconds: 604800,
      use,
    });
    expect(commandFake).to.have.been.calledOnce;
    expect(anotherResult).to.deep.equal({ token, type: "Bearer" });
    const yetAnotherResult = await connectionToken({
      credentialsFn: credentialsFnFake,
    })({ network });
    expect(commandFake).to.have.been.calledTwice;
    expect(yetAnotherResult).to.deep.equal({ token, type: "Bearer" });
  });
  it("should call correctly if expired", async () => {
    const anotherNetwork = "another-network";
    const issueFake = fake.returns({ body: { token: { value: token } } });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const decodeFake = fake.returns({ claims: { exp: expSec } });
    replace(deps, "decode", decodeFake);
    const basicTokenFake = fake.returns(basicToken);
    replace(deps, "basicToken", basicTokenFake);
    const credentialsFnFake = fake.returns({ root, secretFn });
    const writeObjectFake = fake();
    const readObjectFake = fake.returns({
      token,
      exp: expiredExp,
    });
    const touchFake = fake();
    replace(deps, "redis", {
      writeObject: writeObjectFake,
      readObject: readObjectFake,
      touch: touchFake,
    });
    const result = await connectionToken({
      credentialsFn: credentialsFnFake,
    })({ network: anotherNetwork });
    expect(result).to.deep.equal({ token, type: "Bearer" });
    expect(commandFake).to.have.been.calledOnce;
  });
  it("should call correctly if no token", async () => {
    const issueFake = fake.returns({ body: {} });
    const setFake = fake.returns({
      issue: issueFake,
    });
    const commandFake = fake.returns({
      set: setFake,
    });
    replace(deps, "command", commandFake);
    const decodeFake = fake.returns({ claims: { exp: expSec } });
    replace(deps, "decode", decodeFake);
    const basicTokenFake = fake.returns(basicToken);
    replace(deps, "basicToken", basicTokenFake);
    const credentialsFnFake = fake.returns({ root, secretFn });
    const writeObjectFake = fake();
    const readObjectFake = fake();
    const touchFake = fake();
    replace(deps, "redis", {
      writeObject: writeObjectFake,
      readObject: readObjectFake,
      touch: touchFake,
    });
    const result = await connectionToken({
      credentialsFn: credentialsFnFake,
    })({ network: "some-random-network" });
    expect(result).to.be.null;
  });
  it("should call correctly if no credentials", async () => {
    const credentialsFnFake = fake();
    const result = await connectionToken({
      credentialsFn: credentialsFnFake,
    })({ network });
    expect(result).to.have.be.null;
  });
});

describe("Connection token expiration", () => {
  afterEach(restore);
  it("uses actual decoded claims and serializable expiry to refresh the token", async () => {
    const clock = useFakeTimers();
    try {
      let cached;
      const issue = fake(async () => ({
        body: {
          token: {
            value: await create({
              options: {
                issuer: "remote",
                audience: "remote",
                expiresIn: 1000,
              },
              signFn: () => "c2lnbmF0dXJl",
            }),
          },
        },
      }));
      replace(deps, "command", () => ({ set: () => ({ issue }) }));
      replace(deps, "redis", {
        readObject: async () => cached,
        writeObject: async (_, value) => {
          cached = JSON.parse(JSON.stringify(value));
        },
        touch: async () => {},
      });
      const token = connectionToken({
        credentialsFn: async () => ({ root, secretFn }),
      });
      await token({ network });
      expect(cached.exp).to.equal(new Date(Date.now() + 1000).toISOString());
      await token({ network });
      expect(issue.callCount).to.equal(1);
      clock.tick(1000);
      await token({ network });
      expect(issue.callCount).to.equal(2);
    } finally {
      clock.restore();
    }
  });
  for (const expiry of [undefined, "invalid"]) {
    it(`refreshes cached tokens with ${expiry} expiration`, async () => {
      const issue = fake.returns({ body: {} });
      replace(deps, "command", () => ({ set: () => ({ issue }) }));
      replace(deps, "redis", {
        readObject: async () => ({ token: "stale", exp: expiry }),
        writeObject: fake(),
        touch: fake(),
      });
      const result = await connectionToken({
        credentialsFn: async () => ({ root, secretFn }),
      })({ network });
      expect(result).to.equal(null);
      expect(issue.callCount).to.equal(1);
    });
  }
});

describe("Connection token cache", () => {
  afterEach(restore);
  const DAY = 24 * 60 * 60 * 1000;
  const issuing = () => {
    const issue = fake.returns({ body: { token: { value: token } } });
    replace(deps, "command", () => ({ set: () => ({ issue }) }));
    replace(deps, "decode", () => ({ claims: { exp: expSec } }));
    replace(deps, "basicToken", () => basicToken);
    return issue;
  };
  const credentialsFn = async () => ({ root, secretFn });
  it("keeps a token for a week after its last use", async () => {
    const clock = useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    try {
      const issue = issuing();
      const tokenFor = connectionToken({ credentialsFn });
      const target = "sliding.example.test";
      await tokenFor({ network: target });
      // Each use within the week extends the entry by another week.
      clock.tick(6 * DAY);
      await tokenFor({ network: target });
      clock.tick(6 * DAY);
      await tokenFor({ network: target });
      expect(issue.callCount).to.equal(1);
      clock.tick(7 * DAY - 1);
      await tokenFor({ network: target });
      expect(issue.callCount).to.equal(1);
      clock.tick(7 * DAY);
      await tokenFor({ network: target });
      expect(issue.callCount).to.equal(2);
    } finally {
      clock.restore();
    }
  });
  it("keeps one entry for each target network", async () => {
    const issue = issuing();
    const tokenFor = connectionToken({ credentialsFn });
    await tokenFor({ network: "one.example.test" });
    await tokenFor({ network: "two.example.test" });
    await tokenFor({ network: "one.example.test" });
    expect(issue.callCount).to.equal(2);
    expect(
      await deps.redis.readObject(keyFor("one.example.test"), { use }),
    ).to.include({
      token,
    });
  });
  it("keeps one entry for each source network", async () => {
    const issue = issuing();
    const tokenFor = connectionToken({ credentialsFn });
    const target = "shared.example.test";
    await tokenFor({ network: target });
    process.env.NETWORK = "another-source.example.test";
    await tokenFor({ network: target });
    expect(issue.callCount).to.equal(2);
    await tokenFor({ network: target });
    process.env.NETWORK = source;
    await tokenFor({ network: target });
    expect(issue.callCount).to.equal(2);
  });
  it("does not return a token got with another key", async () => {
    const issued = [];
    replace(deps, "command", () => ({
      set: ({ token: { externalFn } }) => ({
        issue: async () => {
          issued.push(externalFn().root);
          return { body: { token: { value: `token-${issued.length}` } } };
        },
      }),
    }));
    replace(deps, "decode", () => ({ claims: { exp: expSec } }));
    replace(deps, "basicToken", (credentials) => credentials);
    const target = "rekeyed.example.test";
    let keyRoot = "root-a";
    const tokenFor = connectionToken({
      credentialsFn: async () => ({ root: keyRoot, secretFn }),
    });
    expect((await tokenFor({ network: target })).token).to.equal("token-1");
    // The key is replaced while the first token is still unexpired.
    keyRoot = "root-b";
    expect((await tokenFor({ network: target })).token).to.equal("token-2");
    expect((await tokenFor({ network: target })).token).to.equal("token-2");
    expect(issued).to.deep.equal(["root-a", "root-b"]);
    expect(
      await deps.redis.readObject(keyFor(target, "root-b"), { use }),
    ).to.include({
      token: "token-2",
    });
    expect(
      await deps.redis.readObject(keyFor(target, "root-a"), { use }),
    ).to.include({
      token: "token-1",
    });
  });
  it("reads the key's secret only to exchange for a token", async () => {
    issuing();
    const secretFnFake = fake.resolves(secret);
    const tokenFor = connectionToken({
      credentialsFn: async () => ({ root, secretFn: secretFnFake }),
    });
    const target = "lazy.example.test";
    await tokenFor({ network: target });
    await tokenFor({ network: target });
    expect(secretFnFake.callCount).to.equal(1);
  });
  it("skips the secret and the exchange on a hit, and is counted as a connection token", async () => {
    const issue = issuing();
    const secretFnFake = fake.resolves(secret);
    const credentialsFnFake = fake.resolves({ root, secretFn: secretFnFake });
    const tokenFor = connectionToken({ credentialsFn: credentialsFnFake });
    const target = "counted.example.test";
    // The actual cache, which refuses any use it does not know.
    const [readObject, writeObject, touch] = [
      "readObject",
      "writeObject",
      "touch",
    ].map((operation) => spy(deps.redis, operation));
    await tokenFor({ network: target });
    await tokenFor({ network: target });
    await tokenFor({ network: target });
    // The key's root is asked for every time, the rest only on the miss.
    expect(credentialsFnFake.callCount).to.equal(3);
    expect(secretFnFake.callCount).to.equal(1);
    expect(issue.callCount).to.equal(1);
    for (const operation of [readObject, writeObject, touch])
      expect(operation.alwaysCalledWithMatch(keyFor(target))).to.be.true;
    expect(readObject.alwaysCalledWithExactly(keyFor(target), { use })).to.be
      .true;
    expect(writeObject.args.map(([, , options]) => options)).to.deep.equal([
      { seconds: 604800, use },
    ]);
    expect(touch.args.map(([, options]) => options)).to.deep.equal([
      { seconds: 604800, use },
      { seconds: 604800, use },
    ]);
  });
  it("does not confuse a source and target that join to the same text", async () => {
    const issue = issuing();
    const tokenFor = connectionToken({ credentialsFn });
    process.env.NETWORK = "a.b";
    await tokenFor({ network: "c.joined.test" });
    process.env.NETWORK = "a";
    await tokenFor({ network: "b.c.joined.test" });
    expect(issue.callCount).to.equal(2);
  });
  it("lets a failed exchange reach the caller and caches nothing", async () => {
    const failure = new Error("exchange failed");
    const issue = stub().rejects(failure);
    replace(deps, "command", () => ({ set: () => ({ issue }) }));
    replace(deps, "basicToken", () => basicToken);
    const tokenFor = connectionToken({ credentialsFn });
    for (let attempt = 1; attempt <= 2; attempt++) {
      let thrown;
      try {
        await tokenFor({ network: "failing.example.test" });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).to.equal(failure);
      expect(issue.callCount).to.equal(attempt);
    }
  });
});
