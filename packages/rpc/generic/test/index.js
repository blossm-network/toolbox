import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, match } from "sinon";

chai.use(sinonChai);

const { expect } = chai;

import operation from "../index.js";

import deps from "../deps.js";

const data = { a: 1, context: 3 };
const context = { b: 4 };
const claims = "some-claims";
const region = "some-region";
const operarationPart1 = "some-operaration1";
const operarationPart2 = "some-operaration2";
const operationNameComponents = [operarationPart1, operarationPart2];
const token = "some-token";
const type = "some-type";
const id = "some-id";
const tokenFn = "some-token-fn";
const currentToken = "some-current-token";
const url = "some-url";
const query = "some-query";
const envComputeUrlId = "some-compute-url-id";
const operationShortName = "some-operation-short-name";
const hash = "some-hash";

process.env.GCP_COMPUTE_URL_ID = envComputeUrlId;

const host = "some-host";
const statusCode = 204;
const response = {
  statusCode,
};
const body = {
  some: "body",
};

const bodyStatusCode = 200;
const bodyResponse = {
  body: JSON.stringify(body),
  statusCode: bodyStatusCode,
};

describe("Operation", () => {
  beforeEach(() => {
    process.env.HOST = host;
    process.env.NODE_ENV = "not-local";
  });
  afterEach(() => {
    restore();
  });

  it("should call post with the correct params", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, claims });

    expect(post).to.have.been.calledWith(url, {
      body: {
        ...data,
        context,
        claims,
      },
      headers: {
        authorization: `${type} ${token}`,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should call post with the correct params with enqueueFn", async () => {
    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const enqueueOperationFake = fake.returns(response);
    replace(deps, "enqueueOperation", enqueueOperationFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const enqueueFn = "some-enqueue-fn";
    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, claims, enqueueFn });

    expect(enqueueOperationFake).to.have.been.calledWith({
      enqueueFn,
      url,
      data: {
        ...data,
        context,
        claims,
      },
      method: "post",
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should call put with the correct params with enqueueFn", async () => {
    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const enqueueOperationFake = fake.returns(response);
    replace(deps, "enqueueOperation", enqueueOperationFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const enqueueFn = "some-enqueue-fn";
    await operation({ region, operationNameComponents })
      .put(id, data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, claims, enqueueFn });

    expect(enqueueOperationFake).to.have.been.calledWith({
      enqueueFn,
      url,
      data: {
        ...data,
        context,
        claims,
      },
      method: "put",
    });
  });
  it("should call delete with the correct params with enqueueFn", async () => {
    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const enqueueOperationFake = fake.returns(response);
    replace(deps, "enqueueOperation", enqueueOperationFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const enqueueFn = "some-enqueue-fn";
    await operation({ region, operationNameComponents })
      .del(id, data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, claims, enqueueFn });

    expect(enqueueOperationFake).to.have.been.calledWith({
      enqueueFn,
      url,
      data: {
        ...data,
        context,
        claims,
      },
      method: "del",
    });
  });
  it("should call post with the correct params with enqueueFn in local env", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const enqueueOperationFake = fake.returns(response);
    replace(deps, "enqueueOperation", enqueueOperationFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const enqueueFn = "some-enqueue-fn";
    process.env.NODE_ENV = "local";
    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, claims, enqueueFn });

    expect(post).to.have.been.calledWith(url, {
      body: {
        ...data,
        context,
        claims,
      },
      headers: {
        authorization: `${type} ${token}`,
      },
    });
    expect(enqueueOperationFake).to.not.have.been.called;
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "http",
      host: `${hash}.${host}`,
    });
    expect(result).to.deep.equal({});
  });

  it("should call post with the correct params with env host and service", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const envHost = "some-env-host";
    process.env.HOST = envHost;

    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context })
      .with({ internalTokenFn: tokenFn, claims });

    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should call post with the correct params with other host", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);

    const networkTokenFake = fake.returns({ token, type });
    replace(deps, "networkToken", networkTokenFake);

    const networkUrlFake = fake.returns(url);
    replace(deps, "networkUrl", networkUrlFake);

    const otherHost = "some-other-host";
    const otherNetwork = "some-other-network";

    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context, network: otherNetwork, host: otherHost })
      .with({ externalTokenFn: tokenFn, claims });

    expect(post).to.have.been.calledWith(url, {
      body: data,
      headers: {
        authorization: `${type} ${token}`,
      },
    });
    expect(networkTokenFake).to.have.been.calledWith({
      tokenFn,
      network: otherNetwork,
    });
    expect(networkUrlFake).to.have.been.calledWith({
      host: otherHost,
    });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should call post on another network without a token when there is none for it", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);
    replace(deps, "networkToken", fake.resolves(null));
    replace(deps, "networkUrl", fake.returns(url));

    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context, network: "some-other-network", host: "some-other-host" })
      .with({ externalTokenFn: tokenFn });

    expect(post).to.have.been.calledOnceWith(url, { body: data });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should send this network's token beside a user's to another network, and never inside the network", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);
    replace(deps, "networkToken", fake.returns({ token, type }));
    replace(deps, "networkUrl", fake.returns(url));
    replace(deps, "operationToken", fake.returns({ token, type }));
    replace(deps, "operationUrl", fake.returns(url));

    const vouchTokenFn = fake.resolves({ token: "some-node-token" });
    const call = (where, fn = vouchTokenFn) =>
      operation({ region, operationNameComponents })
        .post(data)
        .in({ context, ...where })
        .with({
          internalTokenFn: tokenFn,
          externalTokenFn: tokenFn,
          vouchTokenFn: fn,
        });

    await call({ network: "some-other-network", host: "some-other-host" });
    expect(vouchTokenFn).to.have.been.calledOnceWith({
      network: "some-other-network",
    });
    expect(post.lastCall.args[1].headers).to.deep.equal({
      authorization: `${type} ${token}`,
      [deps.networkTokenHeader]: "some-node-token",
    });

    // No key for that network, or the node's token is already the bearer.
    for (const fn of [fake.resolves(null), fake.resolves({ token })]) {
      await call(
        { network: "some-other-network", host: "some-other-host" },
        fn,
      );
      expect(post.lastCall.args[1].headers).to.deep.equal({
        authorization: `${type} ${token}`,
      });
    }

    process.env.HOST = "some-env-host";
    await call({});
    expect(vouchTokenFn).to.have.been.calledOnce;
    expect(post.lastCall.args[1].headers).to.not.have.property(
      deps.networkTokenHeader,
    );
  });
  it("should call post with the correct params with no token", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);

    const operationTokenFake = fake.returns(null);
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context, host })
      .with({ claims });

    expect(post).to.have.been.calledWith(url, {
      body: {
        ...data,
        context,
        claims,
      },
    });
    expect(result).to.deep.equal({ statusCode });
  });

  it("should call post with the correct params with path", async () => {
    const post = fake.returns(response);
    replace(deps, "post", post);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const path = "/some/path";
    const result = await operation({ region, operationNameComponents })
      .post(data)
      .in({ context, host })
      .with({ path, internalTokenFn: tokenFn, currentToken, claims });

    expect(post).to.have.been.calledWith(url, {
      body: {
        ...data,
        context,
        claims,
        token: currentToken,
      },
      headers: {
        authorization: `${type} ${token}`,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
      path,
    });
    expect(result).to.deep.equal({ statusCode });
  });

  it("should call get with the correct params", async () => {
    const get = fake.returns(bodyResponse);
    replace(deps, "get", get);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const result = await operation({ region, operationNameComponents })
      .get(data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(get).to.have.been.calledWith(url, {
      query: {
        ...data,
        context,
        claims,
      },
      headers: {
        authorization: `${type} ${token}`,
        "blossm-token": currentToken,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.deep.equal({ statusCode: bodyStatusCode, body });
  });
  it("should call get with queueFn ignored", async () => {
    const get = fake.returns(bodyResponse);
    replace(deps, "get", get);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const enqueueFnFake = fake.returns("whatever");
    const result = await operation({ region, operationNameComponents })
      .get(data)
      .in({ context, host })
      .with({
        internalTokenFn: tokenFn,
        claims,
        currentToken,
        enqueueFn: enqueueFnFake,
      });

    expect(get).to.have.been.calledWith(url, {
      query: {
        ...data,
        context,
        claims,
      },
      headers: {
        authorization: `${type} ${token}`,
        "blossm-token": currentToken,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.deep.equal({ statusCode: bodyStatusCode, body });
  });
  it("should call get with the correct params with non json response", async () => {
    const response = "some-response";
    const get = fake.returns({
      body: response,
      statusCode: bodyStatusCode,
    });
    replace(deps, "get", get);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const result = await operation({ region, operationNameComponents })
      .get(data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(get).to.have.been.calledWith(url, {
      query: {
        ...data,
        context,
        claims,
      },
      headers: {
        authorization: `${type} ${token}`,
        "blossm-token": currentToken,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.deep.equal({
      statusCode: bodyStatusCode,
      body: response,
    });
  });
  it("should call get with the correct params with id", async () => {
    const get = fake.returns(bodyResponse);
    replace(deps, "get", get);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const result = await operation({ region, operationNameComponents })
      .get({ ...data, id })
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(get).to.have.been.calledWith(url, {
      query: {
        ...data,
        context,
        claims,
      },
      headers: {
        authorization: `${type} ${token}`,
        "blossm-token": currentToken,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
      id,
    });
    expect(result).to.deep.equal({
      statusCode: bodyStatusCode,
      body,
    });
  });
  it("should call stream with the correct params", async () => {
    const streamFake = fake();
    replace(deps, "stream", streamFake);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const fnFake = fake();
    const result = await operation({ region, operationNameComponents })
      .stream(fnFake, data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(streamFake).to.have.been.calledWith(
      url,
      match((func) => {
        const obj = { a: 1 };
        const stringObj = JSON.stringify(obj);
        const buffer = Buffer.from(stringObj);
        func(buffer);
        return fnFake.calledWith({ a: 1 });
      }),
      {
        query: {
          ...data,
          context,
          claims,
        },
        headers: {
          authorization: `${type} ${token}`,
          "blossm-token": currentToken,
        },
      },
    );
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.equal();
  });
  it("should call stream with the correct params with multiple parsedData", async () => {
    const streamFake = fake();
    replace(deps, "stream", streamFake);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const fnFake = fake();
    const result = await operation({ region, operationNameComponents })
      .stream(fnFake, data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(streamFake).to.have.been.calledWith(
      url,
      match((func) => {
        const response = func("");
        return Promise.resolve(response) == response;
      }),
      {
        query: {
          ...data,
          context,
          claims,
        },
        headers: {
          authorization: `${type} ${token}`,
          "blossm-token": currentToken,
        },
      },
    );
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
    });
    expect(result).to.equal();

    const obj = { a: 1, b: { c: 3 } };
    const obj1 = { k: 1, b: { c: 3 } };
    const obj2 = { p: 1, b: { c: 3 } };
    const stringObj = JSON.stringify(obj);
    const stringObj1 = JSON.stringify(obj1);
    const stringObj2 = JSON.stringify(obj2);
    const leftover = '{ "q": 3';
    const buffer = Buffer.from(stringObj + stringObj1 + stringObj2 + leftover);
    await streamFake.lastCall.args[1](buffer);
    await streamFake.lastCall.args[1](Buffer.from('}{ "w": 4'));
    await streamFake.lastCall.args[1](Buffer.from("}"));
    expect(fnFake.getCall(0)).to.have.been.calledWith({ a: 1, b: { c: 3 } });
    expect(fnFake.getCall(1)).calledWith({ k: 1, b: { c: 3 } });
    expect(fnFake.getCall(2)).calledWith({ p: 1, b: { c: 3 } });
    expect(fnFake.getCall(3)).calledWith({ q: 3 });
    expect(fnFake.getCall(4)).calledWith({ w: 4 });
  });
  it("should call stream with the correct params with id", async () => {
    const streamFake = fake();
    replace(deps, "stream", streamFake);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const fnFake = fake();
    const result = await operation({ region, operationNameComponents })
      .stream(fnFake, { ...data, id })
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(streamFake).to.have.been.calledWith(
      url,
      match((func) => {
        const obj = { a: 1 };
        const stringObj = JSON.stringify(obj);
        const buffer = Buffer.from(stringObj);
        func(buffer);
        return fnFake.calledWith(obj);
      }),
      {
        query: {
          ...data,
          context,
          claims,
        },
        headers: {
          authorization: `${type} ${token}`,
          "blossm-token": currentToken,
        },
      },
    );
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
      id,
    });
    expect(result).to.equal();
  });
  it("should call put with the correct params", async () => {
    const put = fake.returns(response);
    replace(deps, "put", put);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const result = await operation({ region, operationNameComponents })
      .put(id, data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(put).to.have.been.calledWith(url, {
      body: {
        ...data,
        context,
        claims,
        token: currentToken,
      },
      headers: {
        authorization: `${type} ${token}`,
      },
    });

    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
      id,
    });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should call put with the correct params with path", async () => {
    const put = fake.returns(response);
    replace(deps, "put", put);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const path = "/some/path";
    const result = await operation({ region, operationNameComponents })
      .put(id, data)
      .in({ context, host })
      .with({ path, internalTokenFn: tokenFn, currentToken, claims });

    expect(put).to.have.been.calledWith(url, {
      body: {
        ...data,
        context,
        claims,
        token: currentToken,
      },
      headers: {
        authorization: `${type} ${token}`,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
      id,
      path,
    });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should call delete with the correct params", async () => {
    const del = fake.returns(response);
    replace(deps, "del", del);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const result = await operation({ region, operationNameComponents })
      .del(id, data)
      .in({ context, host })
      .with({ internalTokenFn: tokenFn, currentToken, claims });

    expect(del).to.have.been.calledWith(url, {
      query: {
        ...data,
        context,
        claims,
      },
      headers: {
        authorization: `${type} ${token}`,
        "blossm-token": currentToken,
      },
    });
    expect(operationTokenFake).to.have.been.calledWith({
      tokenFn,
      operationNameComponents,
      hash,
    });
    expect(operationUrlFake).to.have.been.calledWith({
      protocol: "https",
      host: `${region}-${operationShortName}-${hash}-${envComputeUrlId}.${region}.run.app`,
      id,
    });
    expect(result).to.deep.equal({ statusCode });
  });
  it("should return error correctly", async () => {
    const errorStatusCode = 400;
    const statusMessage = "some-status-message";
    const errorMessage = "some-error-message";
    const info = { some: "info" };
    const code = "some-code";
    const errBody = { message: errorMessage, info, code };
    const del = fake.returns({
      statusCode: errorStatusCode,
      statusMessage,
      body: JSON.stringify(errBody),
    });
    replace(deps, "del", del);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const error = "some-error";
    const constructErrorFake = fake.returns(error);
    replace(deps, "constructError", constructErrorFake);

    const network = "some-network";
    try {
      await operation({ region, operationNameComponents })
        .del(id)
        .in({ context, host, network })
        .with({ tokenFn, claims });

      expect(3).to.equal(4);
    } catch (e) {
      expect(constructErrorFake).to.have.been.calledWith({
        statusCode: errorStatusCode,
        message: errorMessage,
        code,
        info,
      });
      expect(e).to.equal(error);
    }
  });
  it("should return error correctly without message, info, or code", async () => {
    const errorStatusCode = 400;
    const statusMessage = "some-status-message";
    const errBody = { some: "err" };
    const del = fake.returns({
      statusCode: errorStatusCode,
      statusMessage,
      body: JSON.stringify(errBody),
    });
    replace(deps, "del", del);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    const error = "some-error";
    const constructErrorFake = fake.returns(error);
    replace(deps, "constructError", constructErrorFake);

    const network = "some-network";
    try {
      await operation({ region, operationNameComponents })
        .del(id)
        .in({ context, host, network })
        .with({ tokenFn, claims });

      expect(3).to.equal(4);
    } catch (e) {
      expect(constructErrorFake).to.have.been.calledWith({
        statusCode: errorStatusCode,
        message: "Not specified",
      });
      expect(e).to.equal(error);
    }
  });
  it("should throw correctly", async () => {
    const errorStatusCode = 400;
    const statusMessage = "some-status-message";
    const errBody = { some: "err" };
    const del = fake.rejects({
      statusCode: errorStatusCode,
      statusMessage,
      body: JSON.stringify(errBody),
    });
    replace(deps, "del", del);

    const operationTokenFake = fake.returns({ token, type });
    replace(deps, "operationToken", operationTokenFake);

    const operationUrlFake = fake.returns(url);
    replace(deps, "operationUrl", operationUrlFake);

    const hashFake = fake.returns(hash);
    replace(deps, "hash", hashFake);

    const operationShortNameFake = fake.returns(operationShortName);
    replace(deps, "operationShortName", operationShortNameFake);

    try {
      await operation({ region, operationNameComponents })
        .del(query)
        .in({ context, host })
        .with({ tokenFn, claims });

      //shouldnt be called
      expect(3).to.equal(4);
    } catch (e) {
      expect(e).to.exist;
    }
  });
});

describe("RPC upstream error composition", () => {
  afterEach(restore);

  for (const parsed of [true, false]) {
    it(`preserves a ${parsed ? "parsed" : "text"} JSON conflict response`, async () => {
      const body = {
        code: "Conflict",
        message: "Expected revision does not match.",
      };
      replace(
        deps,
        "post",
        fake.resolves({
          statusCode: 409,
          body: parsed ? body : JSON.stringify(body),
        }),
      );
      replace(deps, "operationToken", fake.resolves(null));
      const { construct } = await import("../../../errors/index.js");
      replace(deps, "constructError", construct);
      let error;
      try {
        await operation({ region, operationNameComponents })
          .post({})
          .in({})
          .with();
      } catch (err) {
        error = err;
      }
      expect(error?.statusCode).to.equal(409);
      expect(error?.body.code).to.equal("Conflict");
      expect(error?.message).to.equal(body.message);
    });
  }
});

describe("RPC stream framing", () => {
  afterEach(restore);

  for (const value of [
    { a: 1 },
    { text: 'quotes " and braces } {, slash \\ and Unicode 🦋' },
    { nested: [{ enabled: true }, { n: 2 }] },
  ]) {
    it(`preserves every possible byte split of ${JSON.stringify(value)}`, async () => {
      const bytes = Buffer.from(JSON.stringify(value));
      replace(deps, "operationToken", fake.resolves(null));
      for (let split = 1; split < bytes.length; split++) {
        const original = deps.stream;
        deps.stream = async (_, fn) => {
          await fn(bytes.subarray(0, split));
          await fn(bytes.subarray(split));
        };
        try {
          const output = [];
          await operation({ region, operationNameComponents })
            .stream((record) => output.push(record), {})
            .in({})
            .with();
          expect(output).to.deep.equal([value]);
        } finally {
          deps.stream = original;
        }
      }
    });
  }

  it("rejects a stream that ends within a JSON record", async () => {
    replace(deps, "operationToken", fake.resolves(null));
    replace(deps, "stream", async (_, fn) => {
      await fn(Buffer.from('{"partial":'));
    });
    let error;
    try {
      await operation({ region, operationNameComponents })
        .stream(() => undefined, {})
        .in({})
        .with();
    } catch (err) {
      error = err;
    }
    expect(error).to.be.instanceOf(SyntaxError);
  });
});

describe("RPC query ownership", () => {
  afterEach(restore);
  it("retains a reusable frozen query for reads and streams", async () => {
    replace(deps, "operationToken", fake.resolves(null));
    replace(deps, "get", fake.resolves({ statusCode: 204 }));
    replace(deps, "stream", fake.resolves());
    const query = Object.freeze({ id: "root", active: true });
    await operation({ region, operationNameComponents })
      .get(query)
      .in({})
      .with();
    await operation({ region, operationNameComponents })
      .stream(() => undefined, query)
      .in({})
      .with();
    expect(query).to.deep.equal({ id: "root", active: true });
  });
});
