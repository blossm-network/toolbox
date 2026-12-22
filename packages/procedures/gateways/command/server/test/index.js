import * as chai from "chai";
import sinonChai from "sinon-chai";
import { createHmac } from "node:crypto";
import { inspect } from "node:util";

import express from "express";

import { restore, replace, fake, match } from "sinon";

import deps from "../deps.js";
import gateway from "../index.js";

chai.use(sinonChai);
const { expect } = chai;

const allow = "some-allow";
const permissionsLookupFn = "some-permissions-fn";
const terminatedSessionCheckFn = "some-terminated-session-check-fn";
const deletedSceneCheckFn = "some-deleted-scene-check-fn";
const revokedKeyCheckFn = "some-revoked-key-check-fn";
const originKeyCheckFn = "some-origin-key-check-fn";
const domain = "some-domain";
const service = "some-service";
const network = "some-network";
const context = "some-context";
const algorithm = "some-algorithm";
const keyClaimsFn = "some-token-claims-fn";
const internalTokenFn = "some-internal-token-fn";
const nodeExternalTokenFn = "some-node-external-token-fn";
const audience = "some-audience";
const redirect = "some-redirect";
const callerHmacSecret = "some-caller-hmac-secret";
const secretFn = async () => callerHmacSecret;

process.env.DOMAIN = domain;
process.env.SERVICE = service;
process.env.NETWORK = network;

describe("Command gateway", () => {
  afterEach(() => {
    restore();
  });
  it("authenticates and authorizes before parsing bounded uploads", async () => {
    const authentication = () => {};
    const authorization = () => {};
    const upload = () => {};
    const uploader = fake.returns(upload);
    const post = fake.returns({ listen: fake() });
    replace(deps, "server", fake.returns({ post }));
    replace(deps, "authentication", fake.returns(authentication));
    replace(deps, "authorization", fake.returns(authorization));
    replace(deps, "post", fake());
    replace(deps, "uploader", uploader);
    const uploadLimits = { fileSize: 1024 };

    await gateway({
      secretFn,
      commands: [{ name: "upload", multipart: true, uploadLimits }],
      verifyFn: fake(),
    });

    expect(post.firstCall.args[1].preMiddleware.slice(1, -1)).to.deep.equal([
      authentication,
      authorization,
      upload,
    ]);
    expect(uploader).to.have.been.calledWith(uploadLimits);
  });
  it("should call with the correct params", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = "some-authentication";
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization";
    const authorizationFake = fake.returns(authorizationResult);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const gatewayPostResult = "some-post-result";
    const gatewayPostFake = fake.returns(gatewayPostResult);
    replace(deps, "post", gatewayPostFake);

    const privilege = "some-privilege";
    const privileges = [privilege];
    const name = "some-name";
    const commands = [{ name, privileges, context }];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      secretFn,
      commands,
      allow,
      internalTokenFn,
      nodeExternalTokenFn,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      keyClaimsFn,
      algorithm,
      audience,
      redirect,
    });

    expect(gatewayPostFake).to.have.been.calledWith({
      name,
      domain,
      service,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
      redirect,
    });
    expect(gatewayPostFake).to.have.been.calledOnce;
    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith({
      prehook: match((fn) => {
        const app = "some-app";
        fn(app);
        return corsMiddlewareFake.calledWith({
          app,
          allow,
          credentials: true,
          methods: ["POST"],
        });
      }),
    });
    expect(postFake).to.have.been.calledWith(gatewayPostResult, {
      path: `/${name}`,
      preMiddleware: [
        match.func,
        authenticationResult,
        authorizationResult,
        match.func,
      ],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      keyClaimsFn,
      audience,
      algorithm,
      protection: "strict",
      allowBasic: false,
    });
    expect(verifyFnFake).to.have.been.calledWith({ key: "access" });
    expect(authorizationFake).to.have.been.calledWith({
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      internalTokenFn,
      node: false,
      route: { kind: "command", service, domain, name },
      permissions: privileges.map((privilege) => {
        return { service, domain, privilege };
      }),
      context,
    });
  });
  it("should call with the correct params with services", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = "some-authentication";
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization";
    const authorizationFake = fake.returns(authorizationResult);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const gatewayPostResult = "some-post-result";
    const gatewayPostFake = fake.returns(gatewayPostResult);
    replace(deps, "post", gatewayPostFake);

    const privilege = "some-privilege";
    const privileges = [privilege];
    const name = "some-name";
    const commands = [{ name, privileges, context, local: true }];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    const nameService = "some-name-service";
    const serviceFake = fake.returns(nameService);
    const services = {
      [name]: serviceFake,
    };
    await gateway({
      secretFn,
      commands,
      allow,
      internalTokenFn,
      nodeExternalTokenFn,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      keyClaimsFn,
      algorithm,
      audience,
      redirect,
      services,
    });

    expect(gatewayPostFake).to.not.have.been.called;
    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith({
      prehook: match((fn) => {
        const app = "some-app";
        fn(app);
        return corsMiddlewareFake.calledWith({
          app,
          allow,
          credentials: true,
          methods: ["POST"],
        });
      }),
    });
    expect(postFake).to.have.been.calledWith(nameService, {
      path: `/${name}`,
      preMiddleware: [
        match.func,
        authenticationResult,
        authorizationResult,
        match.func,
      ],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      keyClaimsFn,
      audience,
      algorithm,
      protection: "strict",
      allowBasic: false,
    });
    expect(verifyFnFake).to.have.been.calledWith({ key: "access" });
    expect(serviceFake).to.have.been.calledWith({ internalTokenFn });
    expect(authorizationFake).to.have.been.calledWith({
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      internalTokenFn,
      node: false,
      route: { kind: "command", service, domain, name },
      permissions: privileges.map((privilege) => {
        return { service, domain, privilege };
      }),
      context,
    });
  });
  it("should call with the correct params with privileges set to none and network in command", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = "some-authentication";
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization";
    const authorizationFake = fake.returns(authorizationResult);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const gatewayPostResult = "some-post-result";
    const gatewayPostFake = fake.returns(gatewayPostResult);
    replace(deps, "post", gatewayPostFake);

    const privileges = "none";
    const name = "some-name";
    const network = "some-network";
    const commands = [
      {
        name,
        network,
        privileges,
        context,
        basic: true,
        node: true,
        multipart: true,
      },
    ];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    const anyResult = "some-any-results";
    const anyFake = fake.returns(anyResult);

    replace(deps, "uploader", anyFake);

    await gateway({
      secretFn,
      commands,
      allow,
      internalTokenFn,
      nodeExternalTokenFn,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      keyClaimsFn,
      algorithm,
      audience,
      redirect,
    });

    expect(anyFake).to.have.been.calledWith();
    expect(gatewayPostFake).to.have.been.calledWith({
      name,
      network,
      service,
      domain,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
      redirect,
    });
    expect(gatewayPostFake).to.have.been.calledOnce;
    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith({
      prehook: match((fn) => {
        const app = "some-app";
        fn(app);
        return corsMiddlewareFake.calledWith({
          app,
          allow,
          credentials: true,
          methods: ["POST"],
        });
      }),
    });
    expect(postFake).to.have.been.calledWith(gatewayPostResult, {
      path: `/${name}`,
      preMiddleware: [
        match.func,
        authenticationResult,
        authorizationResult,
        anyResult,
        match.func,
      ],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      keyClaimsFn,
      audience,
      algorithm,
      protection: "strict",
      allowBasic: true,
    });
    expect(verifyFnFake).to.have.been.calledWith({ key: "access" });
    expect(authorizationFake).to.have.been.calledWith({
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      internalTokenFn,
      context,
      route: { kind: "command", service, domain, name },
      permissions: "none",
      node: true,
    });
  });
  it("should call with the correct params with a command key and command server", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = "some-authentication";
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization";
    const authorizationFake = fake.returns(authorizationResult);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const gatewayPostResult = "some-post-result";
    const gatewayPostFake = fake.returns(gatewayPostResult);
    replace(deps, "post", gatewayPostFake);

    const name = "some-command-name";
    const key = "some-command-key";
    const otherService = "some-other-server";

    const privilege = "some-privilege";
    const privileges = [privilege];

    const commands = [{ name, privileges, key, service: otherService }];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      secretFn,
      commands,
      allow,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      keyClaimsFn,
      internalTokenFn,
      nodeExternalTokenFn,
      algorithm,
      audience,
      redirect,
      context,
    });

    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      cookieKey: key,
      keyClaimsFn,
      audience,
      algorithm,
      protection: "strict",
      allowBasic: false,
    });

    expect(verifyFnFake).to.have.been.calledWith({ key });
    expect(gatewayPostFake).to.have.been.calledWith({
      name,
      domain,
      service: otherService,
      internalTokenFn,
      nodeExternalTokenFn,
      key,
      redirect,
    });
  });
  it("should call with the correct params with multiple commands with difference protections", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = "some-authentication";
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization";
    const authorizationFake = fake.returns(authorizationResult);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const secondPostFake = fake.returns({
      listen: listenFake,
    });
    const postFake = fake.returns({
      post: secondPostFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const gatewayPostResult = "some-post-result";
    const gatewayPostFake = fake.returns(gatewayPostResult);
    replace(deps, "post", gatewayPostFake);

    const privilege = "some-privilege";
    const privileges = [privilege];
    const name1 = "some-name1";
    const name2 = "some-name2";
    const commands = [
      { name: name1, protection: "none" },
      { name: name2, privileges, context },
    ];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      secretFn,
      commands,
      allow,
      internalTokenFn,
      nodeExternalTokenFn,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      keyClaimsFn,
      algorithm,
      audience,
    });

    expect(gatewayPostFake.getCall(0)).to.have.been.calledWith({
      name: name1,
      domain,
      service,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });
    expect(gatewayPostFake.getCall(1)).to.have.been.calledWith({
      name: name2,
      domain,
      service,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });
    expect(gatewayPostFake).to.have.been.calledTwice;
    expect(postFake).to.have.been.calledWith(gatewayPostResult, {
      path: `/${name1}`,
      preMiddleware: [match.func, authenticationResult, match.func],
    });
    expect(secondPostFake).to.have.been.calledWith(gatewayPostResult, {
      path: `/${name2}`,
      preMiddleware: [
        match.func,
        authenticationResult,
        authorizationResult,
        match.func,
      ],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      keyClaimsFn,
      algorithm,
      audience,
      protection: "strict",
      allowBasic: false,
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      keyClaimsFn,
      algorithm,
      audience,
      protection: "none",
      allowBasic: false,
    });
    expect(verifyFnFake).to.have.been.calledWith({ key: "access" });
    expect(authorizationFake).to.have.been.calledOnce;
    expect(authorizationFake).to.have.been.calledWith({
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      internalTokenFn,
      context,
      route: { kind: "command", service, domain, name: name2 },
      node: false,
      permissions: privileges.map((privilege) => {
        return { service, domain, privilege };
      }),
    });
    expect(authorizationFake).to.have.been.calledOnce;
  });
  it("should call with the correct params with passed in domain and service", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = "some-authentication";
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization";
    const authorizationFake = fake.returns(authorizationResult);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const postFake = fake.returns({
      listen: listenFake,
    });
    const serverFake = fake.returns({
      post: postFake,
    });
    replace(deps, "server", serverFake);

    const gatewayPostResult = "some-post-result";
    const gatewayPostFake = fake.returns(gatewayPostResult);
    replace(deps, "post", gatewayPostFake);

    const privilege = "some-privilege";
    const privileges = [privilege];

    const name = "some-name";
    const commands = [{ name, privileges, context }];

    const otherDomain = "some-other-domain";
    const otherService = "some-other-service";

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      secretFn,
      commands,
      domain: otherDomain,
      service: otherService,
      allow,
      internalTokenFn,
      nodeExternalTokenFn,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      keyClaimsFn,
      redirect,
    });

    expect(gatewayPostFake).to.have.been.calledWith({
      name,
      domain: otherDomain,
      service: otherService,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
      redirect,
    });
    expect(authorizationFake).to.have.been.calledWith({
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      internalTokenFn,
      context,
      route: { kind: "command", service: otherService, domain: otherDomain, name },
      node: false,
      permissions: privileges.map((privilege) => {
        return { service: otherService, domain: otherDomain, privilege };
      }),
    });
  });
  it("should throw correctly", async () => {
    const errorMessage = "error-message";
    const serverFake = fake.throws(new Error(errorMessage));
    replace(deps, "server", serverFake);
    try {
      await gateway({
        secretFn,
        commands: [],
        allow,
        permissionsLookupFn,
        terminatedSessionCheckFn,
        deletedSceneCheckFn,
        revokedKeyCheckFn,
        originKeyCheckFn,
      });
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(e.message).to.equal(errorMessage);
    }
  });
  it("should refuse to start with a vouched route that isn't strictly protected", async () => {
    replace(deps, "server", fake.returns({ post: fake(), listen: fake() }));
    replace(deps, "corsMiddleware", fake());
    try {
      await gateway({
        secretFn,
        commands: [{ name: "some-name", vouched: true, protection: "none" }],
        allow,
      });
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(e.message).to.equal(
        'The vouched route "some-name" must be strictly protected.',
      );
    }
  });
  it("should tell authorization what a route's scene has to be of, where its command is", async () => {
    const server = { post: () => server, listen: fake() };
    replace(deps, "server", fake.returns(server));
    replace(deps, "corsMiddleware", fake());
    replace(deps, "authentication", fake());
    replace(deps, "post", fake());
    const authorizationFake = fake();
    replace(deps, "authorization", authorizationFake);
    process.env.NETWORK = "some.home-network";
    const route = { name: "some-name", context: "group", subject: "node" };
    await gateway({
      secretFn,
      commands: [
        route,
        {
          ...route,
          service: "some-other-service",
          network: "some.core-network",
        },
      ],
      allow,
      service: "some-service",
      verifyFn: fake(),
    });
    expect(
      authorizationFake.getCalls().map((call) => call.args[0].subject),
    ).to.deep.equal([
      { domain: "node", service: "some-service", network: "some.home-network" },
      {
        domain: "node",
        service: "some-other-service",
        network: "some.core-network",
      },
    ]);
  });
  describe("naming the caller", () => {
    const address = "203.0.113.7";
    // The same routes, one the gateway serves itself and one it passes on.
    const start = async (extra = {}) => {
      const posts = [];
      const server = {
        post: (handler, options) => {
          posts.push({ handler, options });
          return server;
        },
        listen: fake(),
      };
      replace(deps, "server", fake.returns(server));
      replace(deps, "corsMiddleware", fake());
      replace(deps, "authentication", fake.returns("some-authentication"));
      replace(deps, "authorization", fake.returns("some-authorization"));
      replace(deps, "post", fake.returns("some-forwarding-handler"));
      await gateway({
        secretFn,
        commands: [{ name: "served", local: true }, { name: "forwarded" }],
        services: { served: () => "some-serving-handler" },
        verifyFn: fake(),
        ...extra,
      });
      return posts;
    };
    const named = (post, header) => {
      const req = { headers: { ...(header && { "x-forwarded-for": header }) } };
      const next = fake();
      post.options.preMiddleware[0](req, {}, next);
      expect(next).to.have.been.calledOnceWithExactly();
      return req;
    };
    afterEach(() => {
      delete process.env.CLIENT_ADDRESS_HOPS;
    });
    it("gives a served route and a forwarded one the same name, first of all", async () => {
      const [served, forwarded] = await start();
      expect(served.handler).to.equal("some-serving-handler");
      expect(forwarded.handler).to.equal("some-forwarding-handler");
      const one = named(served, address).callerHmac;
      expect(one).to.match(/^[0-9a-f]{64}$/);
      expect(named(forwarded, `spoofed, ${address}`).callerHmac).to.equal(one);
      expect(one).to.equal(
        createHmac("sha256", callerHmacSecret)
          .update(`blossm.caller\nipv4:${address}`)
          .digest("hex"),
      );
    });
    it("gives the request no name when no address can be trusted", async () => {
      const [served] = await start();
      expect(named(served)).to.not.have.property("callerHmac");
      expect(named(served, "some-text")).to.not.have.property("callerHmac");
    });
    it("leaves a route it serves itself, and one it passes on, no way to read the address", async () => {
      // A real request through a real server, as the handlers would get it.
      for (const route of ["served", "forwarded"]) {
        const posts = await start();
        const { options } = posts[route == "served" ? 0 : 1];
        const seen = await new Promise((resolve, reject) => {
          const app = express();
          app.set("trust proxy", true);
          app.post("/", options.preMiddleware[0], (req, res) => {
            resolve({
              req: inspect(
                {
                  headers: req.headers,
                  rawHeaders: req.rawHeaders,
                  headersDistinct: req.headersDistinct,
                  ip: req.ip,
                  ips: req.ips,
                  forwarded: req.get("x-forwarded-for"),
                },
                { depth: 5 },
              ),
              callerHmac: req.callerHmac,
            });
            res.end();
          });
          app.use((error, _req, res, _next) => {
            reject(error);
            res.end();
          });
          const listening = app.listen(0, "127.0.0.1", () =>
            fetch(`http://127.0.0.1:${listening.address().port}/`, {
              method: "POST",
              headers: {
                "X-Forwarded-For": `198.51.100.9, ${address}`,
                Forwarded: `for=${address}`,
                "X-Real-IP": address,
                "X-Kept": "some-kept-header",
              },
            })
              .catch(reject)
              .finally(() => listening.close()),
          );
        });
        expect(seen.callerHmac).to.match(/^[0-9a-f]{64}$/);
        expect(seen.req).to.include("some-kept-header");
        for (const gone of [address, "198.51.100.9", "203.", "198."])
          expect(seen.req, route).to.not.include(gone);
        restore();
      }
    });
    it("drops a name the caller wrote into the body, last of all", async () => {
      for (const post of await start()) {
        const drop = post.options.preMiddleware.at(-1);
        const req = {
          headers: {},
          body: { payload: {}, tx: { callerHmac: "a".repeat(64), id: "x" } },
        };
        const next = fake();
        drop(req, {}, next);
        expect(next).to.have.been.calledOnceWithExactly();
        expect(req.body).to.deep.equal({ payload: {}, tx: { id: "x" } });
        expect(req).to.not.have.property("callerHmac");
        for (const body of [undefined, {}, { tx: null }, { tx: "text" }])
          drop({ headers: {}, body }, {}, fake());
      }
    });
    it("drops that name after a multipart body is read", async () => {
      const upload = () => {};
      replace(deps, "uploader", fake.returns(upload));
      const posts = await start({
        commands: [{ name: "served", local: true, multipart: true }],
      });
      const list = posts[0].options.preMiddleware;
      expect(list.indexOf(upload)).to.equal(list.length - 2);
    });
    it("reads the secret once, when it starts", async () => {
      const secretFn = fake.resolves(callerHmacSecret);
      const [served, forwarded] = await start({ secretFn });
      named(served, address);
      named(forwarded, address);
      expect(secretFn).to.have.been.calledOnceWithExactly("caller-hmac-key");
    });
    it("reads as many addresses from the end as it is told were appended", async () => {
      process.env.CLIENT_ADDRESS_HOPS = "2";
      const [served] = await start();
      expect(named(served, `${address}, 35.191.0.1`).callerHmac).to.equal(
        createHmac("sha256", callerHmacSecret)
          .update(`blossm.caller\nipv4:${address}`)
          .digest("hex"),
      );
      expect(named(served, address)).to.not.have.property("callerHmac");
    });
    it("refuses to start when the number appended is not a positive whole number", async () => {
      for (const hops of ["0", "-1", "two", "1.5", ""]) {
        process.env.CLIENT_ADDRESS_HOPS = hops;
        let error;
        await start().catch((e) => (error = e));
        expect(error?.message, hops).to.include("positive whole number");
        restore();
      }
    });
    it("refuses to start without the secret", async () => {
      for (const secretFn of [async () => "", async () => undefined]) {
        let error;
        await start({ secretFn }).catch((e) => (error = e));
        expect(error?.message).to.include("secret");
        restore();
      }
      let error;
      await start({
        secretFn: async () => {
          throw new Error("some-download-error");
        },
      }).catch((e) => (error = e));
      expect(error?.message).to.equal("some-download-error");
    });
  });
  // Everything real but the verifier and the other end: the gateway's own
  // authentication, its forwarding handler, the command rpc and the request
  // it makes. `fetch` stands in for whatever answers the request.
  describe("with a token only another network's key can check", () => {
    const core = "core.network";
    let networkBefore;
    before(() => {
      networkBefore = process.env.NETWORK;
      process.env.NETWORK = network;
    });
    after(() => {
      process.env.NETWORK = networkBefore;
    });
    const part = (value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const future = Math.floor(Date.now() / 1000) + 60;
    const signed = (claims) =>
      [
        part({ alg: algorithm, kid: "access-1" }),
        part({ exp: future, ...claims }),
        part("signature"),
      ].join(".");
    const challengeContext = {
      challenge: {
        root: "some-challenge-root",
        service: "core",
        network: core,
      },
    };
    // As the core signs a challenge: for itself, with a key only it has.
    const challenge = signed({ aud: core, context: challengeContext });
    // What Cloud KMS answers an identity with no role on the key.
    const denied = () =>
      Object.assign(new Error("7 PERMISSION_DENIED"), { code: 7 });
    const answer = {
      name: "answer",
      protection: "none",
      key: "challenge",
      service: "core",
    };

    const start = async ({ command, verifier }) => {
      const posts = [];
      const server = {
        post: (handler, options) => {
          posts.push({ handler, options });
          return server;
        },
        listen: fake(),
      };
      replace(deps, "server", fake.returns(server));
      replace(deps, "corsMiddleware", fake());
      const verifyFn = fake.returns(verifier);
      const fetched = fake(
        async () =>
          new Response(JSON.stringify({ some: "response" }), {
            status: 202,
            headers: { "content-type": "application/json" },
          }),
      );
      replace(globalThis, "fetch", fetched);
      await gateway({
        secretFn,
        commands: [command],
        domain: "challenge",
        audience: network,
        algorithm,
        verifyFn,
        internalTokenFn: async () => ({
          token: "some-internal-token",
          type: "Bearer",
        }),
        nodeExternalTokenFn: async () => ({
          token: "some-node-token",
          type: "Bearer",
        }),
      });
      return { post: posts[0], verifyFn, fetched };
    };
    // The route's middleware in turn, then its handler, as the server runs
    // them. The first error ends the request.
    const call = async ({ handler, options }, carried) => {
      const req = {
        headers: {},
        body: {
          payload: { code: "123456" },
          headers: { issued: new Date().toISOString() },
        },
        ...carried,
      };
      const send = fake();
      const res = { status: fake.returns({ send }), set: fake() };
      try {
        for (const middleware of options.preMiddleware)
          await new Promise((resolve, reject) =>
            middleware(req, res, (error) =>
              error ? reject(error) : resolve(),
            ),
          );
        await handler(req, res);
      } catch (error) {
        return { req, error };
      }
      return { req, status: res.status.firstCall?.args[0] };
    };
    const sent = (fetched) => {
      expect(fetched).to.have.been.calledOnce;
      const [url, { headers, body }] = fetched.firstCall.args;
      return {
        url: `${url}`,
        authorization: new Headers(headers).get("authorization"),
        body: JSON.parse(body),
      };
    };

    for (const protection of ["none", "context"])
      for (const [how, carried] of [
        ["bearer", { headers: { authorization: `Bearer ${challenge}` } }],
        ["cookie", { cookies: { challenge } }],
      ])
        it(`passes a ${how} on to the other network unread, on a route with protection ${protection}`, async () => {
          const verifier = fake.rejects(denied());
          const { post, verifyFn, fetched } = await start({
            command: { ...answer, protection, network: core },
            verifier,
          });
          const { req, error, status } = await call(post, carried);
          expect(error).to.equal(undefined);
          expect(status).to.equal(202);
          // Nothing here checks the token, and nothing here is told what
          // it says.
          expect(verifier).to.not.have.been.called;
          expect(verifyFn).to.not.have.been.called;
          expect(req).to.not.have.property("context");
          expect(req).to.not.have.property("claims");
          expect(req).to.not.have.property("vouchedBy");
          // The token as it came, and the cookie to remove if the other
          // network refuses it.
          expect(req.token).to.equal(challenge);
          expect(req.tokenCookie).to.equal("challenge");
          const { url, authorization, body } = sent(fetched);
          expect(url).to.equal(`https://c.challenge.core.${core}/answer`);
          expect(authorization).to.equal(`Bearer ${challenge}`);
          expect(body).to.have.all.keys("payload", "headers", "tx", "options");
        });
    it("sends the node's own token when the request carries none", async () => {
      const verifier = fake.rejects(denied());
      const { post, fetched } = await start({
        command: { ...answer, network: core },
        verifier,
      });
      const { req, status } = await call(post);
      expect(status).to.equal(202);
      expect(verifier).to.not.have.been.called;
      expect(req).to.not.have.property("token");
      expect(req).to.not.have.property("context");
      expect(sent(fetched).authorization).to.equal("Bearer some-node-token");
    });
    // The core's own gateway: `$core` there is the gateway's own network.
    for (const [where, route] of [
      ["names the gateway's own network", { network }],
      ["names no network", {}],
    ])
      describe(`on a route that ${where}`, () => {
        // Signed for this network, as its own key signs.
        const ownContext = {
          challenge: { root: "some-challenge-root", service: "core", network },
        };
        const own = signed({ aud: network, context: ownContext });
        const carried = { headers: { authorization: `Bearer ${own}` } };
        it("checks the token here and tells the command what it says", async () => {
          const verifier = fake.resolves(true);
          const { post, verifyFn, fetched } = await start({
            command: { ...answer, ...route },
            verifier,
          });
          const { req, status } = await call(post, carried);
          expect(status).to.equal(202);
          expect(verifyFn).to.have.been.calledOnceWithExactly({
            key: "challenge",
          });
          expect(verifier).to.have.been.calledOnce;
          expect(req.context).to.deep.equal(ownContext);
          expect(req.claims).to.include({ aud: network, exp: future });
          const { url, body } = sent(fetched);
          expect(url).to.not.include("/answer");
          expect(body.context).to.deep.equal(ownContext);
          expect(body.token).to.equal(own);
        });
        it("goes on with no caller when the token is not this network's", async () => {
          const verifier = fake.resolves(false);
          const { post, fetched } = await start({
            command: { ...answer, ...route },
            verifier,
          });
          const { req, status } = await call(post, carried);
          expect(status).to.equal(202);
          expect(verifier).to.have.been.calledOnce;
          expect(req).to.not.have.property("context");
          expect(sent(fetched).body).to.not.have.property("context");
        });
        it("fails when the token could not be checked", async () => {
          const verifier = fake.rejects(denied());
          const { post, fetched } = await start({
            command: { ...answer, ...route },
            verifier,
          });
          const { error } = await call(post, carried);
          expect(error?.code).to.equal(7);
          expect(verifier).to.have.been.calledOnce;
          expect(fetched).to.not.have.been.called;
        });
      });
    it("still checks an access token on a route it passes on", async () => {
      const context = { session: { root: "some-session-root" } };
      const access = signed({ aud: network, context });
      const verifier = fake.resolves(true);
      const { post, verifyFn, fetched } = await start({
        command: {
          name: "start",
          protection: "context",
          service: "core",
          network: core,
        },
        verifier,
      });
      const { req, status } = await call(post, {
        headers: { authorization: `Bearer ${access}` },
      });
      expect(status).to.equal(202);
      expect(verifyFn).to.have.been.calledOnceWithExactly({ key: "access" });
      expect(verifier).to.have.been.calledOnce;
      expect(req.context).to.deep.equal(context);
      expect(sent(fetched).authorization).to.equal(`Bearer ${access}`);
    });
    it("fails an access token it could not check on a route it passes on", async () => {
      const verifier = fake.rejects(denied());
      const { post, fetched } = await start({
        command: {
          name: "start",
          protection: "context",
          service: "core",
          network: core,
        },
        verifier,
      });
      const { error } = await call(post, {
        headers: {
          authorization: `Bearer ${signed({ aud: network, context: {} })}`,
        },
      });
      expect(error?.code).to.equal(7);
      expect(fetched).to.not.have.been.called;
    });
    // A route that must know its caller is never passed on unchecked,
    // whatever key it names.
    for (const [kind, protection] of [
      ["strict", "strict"],
      ["limited to a context", { challenge: [challengeContext.challenge] }],
    ])
      it(`never passes on a route that is ${kind} without checking`, async () => {
        for (const verifier of [fake.resolves(false), fake.rejects(denied())]) {
          const { post, verifyFn, fetched } = await start({
            command: { ...answer, protection, network: core },
            verifier,
          });
          const { req, error } = await call(post, {
            headers: {
              authorization: `Bearer ${signed({ aud: network, context: challengeContext })}`,
            },
          });
          expect(verifyFn).to.have.been.calledOnceWithExactly({
            key: "challenge",
          });
          expect(verifier).to.have.been.calledOnce;
          expect(error.statusCode ?? error.code).to.be.oneOf([401, 7]);
          expect(req).to.not.have.property("context");
          expect(fetched).to.not.have.been.called;
          restore();
        }
      });
    it("checks the token on a route with a network that the gateway serves itself", async () => {
      const verifier = fake.resolves(false);
      const posts = [];
      const server = {
        post: (handler, options) => {
          posts.push({ handler, options });
          return server;
        },
        listen: fake(),
      };
      replace(deps, "server", fake.returns(server));
      replace(deps, "corsMiddleware", fake());
      const serving = fake();
      await gateway({
        secretFn,
        commands: [{ ...answer, network: core, local: true }],
        services: { answer: () => serving },
        audience: network,
        algorithm,
        verifyFn: () => verifier,
      });
      const { error } = await call(posts[0], {
        headers: {
          authorization: `Bearer ${signed({ aud: network, context: challengeContext })}`,
        },
      });
      expect(error).to.equal(undefined);
      expect(verifier).to.have.been.calledOnce;
      expect(serving).to.have.been.calledOnce;
    });
    it("carries opaque tokens on protection: opaque routes without validating JWTs", async () => {
      const carryTokenFake = fake.returns("carry-middleware");
      replace(deps, "carryToken", carryTokenFake);
      const authFake = fake();
      replace(deps, "authentication", authFake);
      const posts = [];
      const server = {
        post: (handler, options) => {
          posts.push({ handler, options });
          return server;
        },
        listen: fake(),
      };
      replace(deps, "server", fake.returns(server));
      replace(deps, "corsMiddleware", fake());
      replace(deps, "post", fake.returns("post-handler"));
      await gateway({
        secretFn,
        commands: [{ name: "refresh", key: "refresh", protection: "opaque" }],
        verifyFn: fake(),
      });
      expect(carryTokenFake).to.have.been.calledOnceWithExactly({
        cookieKey: "refresh",
      });
      expect(authFake).to.not.have.been.called;
      expect(posts[0].options.preMiddleware[1]).to.equal("carry-middleware");
    });
  });
});
