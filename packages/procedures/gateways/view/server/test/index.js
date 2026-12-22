import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, replace, fake, stub, match } from "sinon";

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
const context = "some-context";
const network = "some-network";
const algorithm = "some-algorithm";
const audience = "some-audience";
const procedure = "some-procedure";
const reqContext = "some-req-context";
const internalTokenFn = "some-internal-token-fn";
const nodeExternalTokenFn = "some-node-external-token-fn";
const redirect = "some-redirect";

process.env.CONTEXT = context;
process.env.NETWORK = network;

describe("View gateway", () => {
  afterEach(() => {
    restore();
  });
  it("should call with the correct params", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = fake((req, res, done) => done());
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization-result";
    const channelAuthorizationResultFakeResult =
      "some-channel-authorization-result-fake";
    const channelAuthorizationResultFake = fake.returns(
      channelAuthorizationResultFakeResult,
    );
    const authorizationFake = stub()
      .onFirstCall()
      .returns(authorizationResult)
      .onSecondCall()
      .returns(channelAuthorizationResultFake);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const getFake = fake.returns({
      listen: listenFake,
    });
    const channelGetFake = fake.returns({
      get: getFake,
    });
    const serverFake = fake.returns({
      get: channelGetFake,
    });
    replace(deps, "server", serverFake);

    const gatewayGetResult = "some-get-result";
    const gatewayGetFake = fake.returns(gatewayGetResult);
    replace(deps, "get", gatewayGetFake);

    const permissionService = "some-permission-service";
    const permissionDomain = "some-permission-domain";
    const permissionPrivilege = "some-permission-privilege";
    const permissions = [
      `${permissionService}:${permissionDomain}:${permissionPrivilege}`,
    ];

    const name = "some-name";
    const views = [{ name, procedure, permissions }];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      views,
      allow,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      internalTokenFn,
      nodeExternalTokenFn,
      algorithm,
      audience,
      redirect,
    });

    expect(gatewayGetFake).to.have.been.calledWith({
      procedure,
      redirect,
      name,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });
    expect(gatewayGetFake).to.have.been.calledOnce;

    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith({
      prehook: match((fn) => {
        const app = "some-app";
        fn(app);
        return corsMiddlewareFake.calledWith({
          app,
          allow,
          credentials: true,
          methods: ["GET"],
        });
      }),
    });
    expect(channelGetFake).to.have.been.calledWith(deps.channel, {
      path: "/",
      preMiddleware: [
        match((fn) => {
          const req = {
            context: reqContext,
            query: { name, context: "spoofed-query-context" },
          };
          const res = { status: fake.returns({ send: fake() }) };
          const next = fake();
          const result = fn(req, res, next);
          return (
            result == channelAuthorizationResultFakeResult &&
            verifyFnFake.calledWith({ key: "updates" }) &&
            authenticationFake.calledWith({
              verifyFn: match.func,
              audience,
              algorithm,
              protection: "strict",
            }) &&
            authorizationFake.calledWith({
              permissionsLookupFn,
              terminatedSessionCheckFn,
              deletedSceneCheckFn,
              revokedKeyCheckFn,
              originKeyCheckFn,
              internalTokenFn,
              context,
              route: { kind: "view", context, name },
              permissions: [
                {
                  service: permissionService,
                  domain: permissionDomain,
                  privilege: permissionPrivilege,
                },
              ],
            }) &&
            channelAuthorizationResultFake.calledWith(req, res, next) &&
            req.context == reqContext
          );
        }),
      ],
    });
    expect(getFake).to.have.been.calledWith(gatewayGetResult, {
      path: `/${name}/:id?`,
      preMiddleware: [authenticationResult, authorizationResult],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      audience,
      algorithm,
      protection: "strict",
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
      route: { kind: "view", context, name },
      permissions: [
        {
          service: permissionService,
          domain: permissionDomain,
          privilege: permissionPrivilege,
        },
      ],
    });
  });
  it("should call with the correct params with no domain or service in env", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = fake((req, res, done) => done());
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization-result";
    const channelAuthorizationResultFakeResult =
      "some-channel-authorization-result-fake";
    const channelAuthorizationResultFake = fake.returns(
      channelAuthorizationResultFakeResult,
    );
    const authorizationFake = stub()
      .onFirstCall()
      .returns(authorizationResult)
      .onSecondCall()
      .returns(channelAuthorizationResultFake);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const getFake = fake.returns({
      listen: listenFake,
    });
    const channelGetFake = fake.returns({
      get: getFake,
    });
    const serverFake = fake.returns({
      get: channelGetFake,
    });
    replace(deps, "server", serverFake);

    const gatewayGetResult = "some-get-result";
    const gatewayGetFake = fake.returns(gatewayGetResult);
    replace(deps, "get", gatewayGetFake);

    const permissionService = "some-permission-service";
    const permissionDomain = "some-permission-domain";
    const permissionPrivilege = "some-permission-privilege";
    const permissions = [
      `${permissionService}:${permissionDomain}:${permissionPrivilege}`,
    ];
    const name = "some-name";
    const views = [{ name, procedure, permissions }];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    delete process.env.DOMAIN;
    delete process.env.SERVICE;
    await gateway({
      views,
      allow,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      algorithm,
      internalTokenFn,
      nodeExternalTokenFn,
      audience,
      redirect,
    });

    expect(gatewayGetFake).to.have.been.calledWith({
      procedure,
      redirect,
      name,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });
    expect(gatewayGetFake).to.have.been.calledOnce;
    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith({
      prehook: match((fn) => {
        const app = "some-app";
        fn(app);
        return corsMiddlewareFake.calledWith({
          app,
          allow,
          credentials: true,
          methods: ["GET"],
        });
      }),
    });
    expect(getFake).to.have.been.calledWith(gatewayGetResult, {
      path: `/${name}/:id?`,
      preMiddleware: [authenticationResult, authorizationResult],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      audience,
      algorithm,
      protection: "strict",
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
      route: { kind: "view", context, name },
      permissions: [
        {
          service: permissionService,
          domain: permissionDomain,
          privilege: permissionPrivilege,
        },
      ],
    });
  });
  it("should call with the correct params with privileges defaulted to none", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = fake((req, res, done) => done());
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization-result";
    const channelAuthorizationResultFakeResult =
      "some-channel-authorization-result-fake";
    const channelAuthorizationResultFake = fake.returns(
      channelAuthorizationResultFakeResult,
    );
    const authorizationFake = stub()
      .onFirstCall()
      .returns(authorizationResult)
      .onSecondCall()
      .returns(channelAuthorizationResultFake);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const getFake = fake.returns({
      listen: listenFake,
    });
    const channelGetFake = fake.returns({
      get: getFake,
    });
    const serverFake = fake.returns({
      get: channelGetFake,
    });
    replace(deps, "server", serverFake);

    const gatewayGetResult = "some-get-result";
    const gatewayGetFake = fake.returns(gatewayGetResult);
    replace(deps, "get", gatewayGetFake);

    const name = "some-name";
    const views = [{ name, procedure, context }];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      views,
      allow,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      algorithm,
      internalTokenFn,
      nodeExternalTokenFn,
      audience,
      redirect,
    });

    expect(gatewayGetFake).to.have.been.calledWith({
      procedure,
      redirect,
      name,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });

    expect(gatewayGetFake).to.have.been.calledOnce;
    expect(listenFake).to.have.been.calledWith();
    expect(serverFake).to.have.been.calledWith({
      prehook: match((fn) => {
        const app = "some-app";
        fn(app);
        return corsMiddlewareFake.calledWith({
          app,
          allow,
          credentials: true,
          methods: ["GET"],
        });
      }),
    });
    expect(getFake).to.have.been.calledWith(gatewayGetResult, {
      path: `/${name}/:id?`,
      preMiddleware: [authenticationResult, authorizationResult],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      audience,
      algorithm,
      protection: "strict",
    });
    expect(verifyFnFake).to.have.been.calledWith({ key: "access" });
    expect(authorizationFake).to.have.been.calledWith({
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      internalTokenFn,
      route: { kind: "view", context, name },
      permissions: "none",
      context,
    });
  });
  it("should call with the correct params with store key", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = fake((req, res, done) => done());
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization-result";
    const channelAuthorizationResultFakeResult =
      "some-channel-authorization-result-fake";
    const channelAuthorizationResultFake = fake.returns(
      channelAuthorizationResultFakeResult,
    );
    const authorizationFake = stub()
      .onFirstCall()
      .returns(authorizationResult)
      .onSecondCall()
      .returns(channelAuthorizationResultFake);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const getFake = fake.returns({
      listen: listenFake,
    });
    const channelGetFake = fake.returns({
      get: getFake,
    });
    const serverFake = fake.returns({
      get: channelGetFake,
    });
    replace(deps, "server", serverFake);

    const gatewayGetResult = "some-get-result";
    const gatewayGetFake = fake.returns(gatewayGetResult);
    replace(deps, "get", gatewayGetFake);

    const permissionService = "some-permission-service";
    const permissionDomain = "some-permission-domain";
    const permissionPrivilege = "some-permission-privilege";
    const permissions = [
      `${permissionService}:${permissionDomain}:${permissionPrivilege}`,
    ];
    const name = "some-name";
    const key = "some-custom-key";
    const views = [{ name, procedure, permissions, key }];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      views,
      allow,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      algorithm,
      internalTokenFn,
      nodeExternalTokenFn,
      audience,
      redirect,
    });
    expect(gatewayGetFake).to.have.been.calledWith({
      name,
      procedure,
      redirect,
      internalTokenFn,
      nodeExternalTokenFn,
      key,
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      audience,
      algorithm,
      protection: "strict",
      cookieKey: key,
    });
    expect(verifyFnFake).to.have.been.calledWith({ key });
    expect(channelGetFake).to.have.been.calledWith(deps.channel, {
      path: "/",
      preMiddleware: [
        match((fn) => {
          const req = {
            context: reqContext,
            query: { name, context: "spoofed-query-context" },
          };
          const res = { status: fake.returns({ send: fake() }) };
          const next = fake();
          const result = fn(req, res, next);
          return (
            result == channelAuthorizationResultFakeResult &&
            verifyFnFake.calledWith({ key: "updates" }) &&
            authenticationFake.calledWith({
              verifyFn: match.func,
              audience,
              algorithm,
              protection: "strict",
            }) &&
            authorizationFake.calledWith({
              permissionsLookupFn,
              terminatedSessionCheckFn,
              deletedSceneCheckFn,
              revokedKeyCheckFn,
              originKeyCheckFn,
              internalTokenFn,
              context,
              route: { kind: "view", context, name },
              permissions: [
                {
                  service: permissionService,
                  domain: permissionDomain,
                  privilege: permissionPrivilege,
                },
              ],
            }) &&
            channelAuthorizationResultFake.calledWith(req, res, next) &&
            req.context == reqContext
          );
        }),
      ],
    });
  });
  it("should call with the correct params with multiple views with different protections and network", async () => {
    const corsMiddlewareFake = fake();
    replace(deps, "corsMiddleware", corsMiddlewareFake);

    const authenticationResult = fake((req, res, done) => done());
    const authenticationFake = fake.returns(authenticationResult);
    replace(deps, "authentication", authenticationFake);

    const authorizationResult = "some-authorization";
    const authorizationFake = fake.returns(authorizationResult);
    replace(deps, "authorization", authorizationFake);

    const listenFake = fake();
    const thirdGetFake = fake.returns({
      listen: listenFake,
    });
    const secondGetFake = fake.returns({
      get: thirdGetFake,
    });
    const getFake = fake.returns({
      get: secondGetFake,
    });
    const channelGetFake = fake.returns({
      get: getFake,
    });
    const serverFake = fake.returns({
      get: channelGetFake,
    });
    replace(deps, "server", serverFake);

    const gatewayGetResult = "some-get-result";
    const gatewayGetFake = fake.returns(gatewayGetResult);
    replace(deps, "get", gatewayGetFake);

    const permissionService = "some-permission-service";
    const permissionDomain = "some-permission-domain";
    const permissionPrivilege = "some-permission-privilege";
    const permissions = [
      `${permissionService}:${permissionDomain}:${permissionPrivilege}`,
    ];
    const name1 = "some-name1";
    const name2 = "some-name2";
    const name3 = "some-name3";
    const viewNetwork = "some-view-network";
    const views = [
      {
        name: name1,
        procedure,
        protection: "none",
        network: viewNetwork,
      },
      { name: name2, procedure, protection: "none" },
      { name: name3, procedure, permissions },
    ];

    const verifyFnResult = "some-verify-fn";
    const verifyFnFake = fake.returns(verifyFnResult);

    await gateway({
      views,
      allow,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: verifyFnFake,
      algorithm,
      internalTokenFn,
      nodeExternalTokenFn,
      audience,
      redirect,
    });

    expect(gatewayGetFake).to.have.been.calledWith({
      procedure,
      redirect,
      name: name1,
      network: viewNetwork,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });
    expect(gatewayGetFake).to.have.been.calledWith({
      procedure,
      redirect,
      name: name2,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });
    expect(gatewayGetFake).to.have.been.calledWith({
      procedure,
      redirect,
      name: name3,
      internalTokenFn,
      nodeExternalTokenFn,
      key: "access",
    });
    expect(gatewayGetFake).to.have.been.calledThrice;
    expect(getFake).to.have.been.calledWith(gatewayGetResult, {
      path: `/${name1}/:id?`,
      preMiddleware: [authenticationResult],
    });
    expect(secondGetFake).to.have.been.calledWith(gatewayGetResult, {
      path: `/${name2}/:id?`,
      preMiddleware: [authenticationResult],
    });
    expect(thirdGetFake).to.have.been.calledWith(gatewayGetResult, {
      path: `/${name3}/:id?`,
      preMiddleware: [authenticationResult, authorizationResult],
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      audience,
      algorithm,
      protection: "none",
    });
    expect(authenticationFake).to.have.been.calledWith({
      verifyFn: verifyFnResult,
      audience,
      algorithm,
      protection: "strict",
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
      route: { kind: "view", context, name: name3 },
      permissions: [
        {
          service: permissionService,
          domain: permissionDomain,
          privilege: permissionPrivilege,
        },
      ],
    });
  });
  it("returns 404 on GET / for an unknown view name without calling auth", async () => {
    replace(deps, "corsMiddleware", fake());
    const authenticationFake = fake.returns(fake());
    replace(deps, "authentication", authenticationFake);
    const authorizationFake = fake.returns(fake());
    replace(deps, "authorization", authorizationFake);
    let channelMiddleware;
    const server = {
      get: (handler, options) => {
        if (options.path == "/") channelMiddleware = options.preMiddleware[0];
        return server;
      },
      listen: fake(),
    };
    replace(deps, "server", fake.returns(server));
    replace(deps, "get", fake.returns(fake()));

    await gateway({
      views: [{ name: "known", procedure }],
      allow,
      permissionsLookupFn,
      terminatedSessionCheckFn,
      deletedSceneCheckFn,
      revokedKeyCheckFn,
      originKeyCheckFn,
      verifyFn: fake.returns(fake()),
      algorithm,
      internalTokenFn,
      nodeExternalTokenFn,
      audience,
      redirect,
    });

    const send = fake();
    const status = fake.returns({ send });
    const next = fake();
    channelMiddleware({ query: { name: "unknown" } }, { status }, next);
    expect(status).to.have.been.calledOnceWith(404);
    expect(next).to.not.have.been.called;
  });
  it("should throw correctly", async () => {
    const errorMessage = "error-message";
    const serverFake = fake.throws(new Error(errorMessage));
    replace(deps, "server", serverFake);
    try {
      await gateway({
        views: [],
        allow,
        permissionsLookupFn,
        terminatedSessionCheckFn,
        deletedSceneCheckFn,
        revokedKeyCheckFn,
        originKeyCheckFn,
        algorithm,
      });
      //shouldn't get called
      expect(2).to.equal(1);
    } catch (e) {
      expect(e.message).to.equal(errorMessage);
    }
  });
});
