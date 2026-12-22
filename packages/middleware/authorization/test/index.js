import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, fake, replace, match } from "sinon";

import deps from "../deps.js";
import authorizationMiddleware from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

const permissionsLookupFn = "some-permissions-lookup-fn";
const permissions = "some-permissions";
const token = "some-token";

const envNetwork = "some-env-network";
const envService = "some-env-service";
process.env.NETWORK = envNetwork;
process.env.SERVICE = envService;

const session = "some-session";
const scene = "some-scene";
const principal = "some-principal";
const internalTokenFn = "some-internal-token-fn";

describe("Authorization middleware", () => {
  afterEach(() => {
    restore();
  });
  it("should call correctly", async () => {
    const contextObj = "some-context-obj";
    const contextKey = "some-context-key";
    const context = { session, scene, principal, [contextKey]: contextObj };
    const path = "some-path";
    const req = {
      path,
      context,
      token,
    };

    const authorizationFake = fake();
    replace(deps, "authorize", authorizationFake);

    const nextFake = fake();
    const terminatedSessionCheckFake = fake();
    const deletedSceneCheckFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      deletedSceneCheckFn: deletedSceneCheckFake,
      internalTokenFn,
      permissions,
      context: contextKey,
    })(req, null, nextFake);

    expect(authorizationFake).to.have.been.calledWith({
      principal,
      permissionsLookupFn,
      internalTokenFn,
      externalTokenFn: match((fn) => {
        const result = fn();
        return result.token == token && result.type == "Bearer";
      }),
      permissions,
      context: contextObj,
    });
    expect(terminatedSessionCheckFake).to.have.been.calledWith({
      session,
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == token && result.type == "Bearer";
        }),
      },
    });
    expect(deletedSceneCheckFake).to.have.been.calledWith({
      scene,
      principal,
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == token && result.type == "Bearer";
        }),
      },
    });

    expect(nextFake).to.have.been.calledOnce;
  });
  it("should call correctly if node and context.network matches", async () => {
    const network = "some-network";
    const contextObj = {
      network,
    };
    const contextKey = "some-context-key";
    const nodeKey = { root: "node-key-root" };
    const context = {
      network,
      session,
      scene,
      principal,
      connection: { root: "node-connection-root" },
      key: nodeKey,
      [contextKey]: contextObj,
    };
    const path = "some-path";
    const req = {
      path,
      context,
      token,
    };

    const authorizationFake = fake();
    replace(deps, "authorize", authorizationFake);

    const nextFake = fake();
    const terminatedSessionCheckFake = fake();
    const deletedSceneCheckFake = fake();
    const revokedKeyCheckFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      deletedSceneCheckFn: deletedSceneCheckFake,
      revokedKeyCheckFn: revokedKeyCheckFake,
      internalTokenFn,
      permissions,
      context: contextKey,
      node: true,
    })(req, null, nextFake);

    expect(authorizationFake).to.not.have.been.called;
    expect(revokedKeyCheckFake).to.have.been.calledWith({
      key: nodeKey,
      token: { internalFn: internalTokenFn, externalFn: match.func },
    });
    expect(terminatedSessionCheckFake).to.have.been.calledWith({
      session,
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == token && result.type == "Bearer";
        }),
      },
    });
    expect(deletedSceneCheckFake).to.have.been.calledWith({
      scene,
      principal,
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == token && result.type == "Bearer";
        }),
      },
    });

    expect(nextFake).to.have.been.calledOnce;
  });
  it("still authorizes an ordinary session without node connection/key even when node is true", async () => {
    const network = "some-network";
    const contextObj = { network };
    const contextKey = "some-context-key";
    const req = {
      path: "some-path",
      context: {
        network,
        session,
        scene,
        principal,
        [contextKey]: contextObj,
      },
      token,
    };

    const authorizationFake = fake();
    replace(deps, "authorize", authorizationFake);

    const nextFake = fake();
    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: fake(),
      deletedSceneCheckFn: fake(),
      internalTokenFn,
      permissions,
      context: contextKey,
      node: true,
    })(req, null, nextFake);

    expect(authorizationFake).to.have.been.calledOnce;
    expect(nextFake).to.have.been.calledOnce;
  });
  it("should call correctly if node and context.network doesn't match", async () => {
    const contextObj = {
      network: "some-bogus",
    };
    const contextKey = "some-context-key";
    const context = {
      network: "whatever",
      session,
      scene,
      principal,
      [contextKey]: contextObj,
    };
    const path = "some-path";
    const req = {
      path,
      context,
      token,
    };

    const authorizationFake = fake();
    replace(deps, "authorize", authorizationFake);

    const nextFake = fake();
    const terminatedSessionCheckFake = fake();
    const deletedSceneCheckFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      deletedSceneCheckFn: deletedSceneCheckFake,
      internalTokenFn,
      permissions,
      context: contextKey,
      node: true,
    })(req, null, nextFake);

    expect(authorizationFake).to.have.been.calledWith({
      principal,
      permissionsLookupFn,
      internalTokenFn,
      externalTokenFn: match((fn) => {
        const result = fn();
        return result.token == token && result.type == "Bearer";
      }),
      permissions,
      context: contextObj,
    });
    expect(terminatedSessionCheckFake).to.have.been.calledWith({
      session,
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == token && result.type == "Bearer";
        }),
      },
    });
    expect(deletedSceneCheckFake).to.have.been.calledWith({
      scene,
      principal,
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          const result = fn();
          return result.token == token && result.type == "Bearer";
        }),
      },
    });

    expect(nextFake).to.have.been.calledOnce;
  });
  it("should call correctly with optionals", async () => {
    const otherContext = "some-context";
    const path = "some-path";
    const req = {
      path,
      context: otherContext,
      body: {},
    };

    const authorizationFake = fake();
    replace(deps, "authorize", authorizationFake);

    const terminatedSessionCheckFake = fake();
    const deletedSceneCheckFake = fake();

    const nextFake = fake();
    await authorizationMiddleware({
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      deletedSceneCheckFn: deletedSceneCheckFake,
      internalTokenFn,
      permissions,
    })(req, null, nextFake);

    expect(authorizationFake).to.not.have.been.called;
    expect(terminatedSessionCheckFake).to.not.have.been.called;
    expect(deletedSceneCheckFake).to.not.have.been.called;

    expect(nextFake).to.have.been.calledOnce;
  });
  it("should throw correctly", async () => {
    const path = "some-path";
    const req = {
      path,
      context: {},
      body: {},
    };

    const error = new Error();
    const authorizationFake = fake.rejects(error);
    replace(deps, "authorize", authorizationFake);

    const terminatedSessionCheckFake = fake();
    const deletedSceneCheckFake = fake();
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      deletedSceneCheckFn: deletedSceneCheckFake,
      internalTokenFn,
      permissions,
    })(req, null, nextFake);

    expect(nextFake).to.have.been.calledWith(error);
  });
  it("should throw correctly if terminated session check throws", async () => {
    const context = { session };
    const path = "some-path";
    const req = {
      path,
      context,
    };

    const authorizationFake = fake();
    replace(deps, "authorize", authorizationFake);

    const error = new Error();

    const terminatedSessionCheckFake = fake.rejects(error);
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      internalTokenFn,
      permissions,
    })(req, null, nextFake);

    expect(nextFake).to.have.been.calledWith(error);
  });
  it("should refuse a token that lacks the context the route is scoped to", async () => {
    for (const node of [false, true]) {
      const authorizationFake = fake();
      replace(deps, "authorize", authorizationFake);
      const terminatedSessionCheckFake = fake();
      const nextFake = fake();

      await authorizationMiddleware({
        permissionsLookupFn,
        terminatedSessionCheckFn: terminatedSessionCheckFake,
        deletedSceneCheckFn: fake(),
        internalTokenFn,
        permissions,
        context: "some-context-key",
        node,
      })({ context: { session, principal }, token }, null, nextFake);

      expect(nextFake).to.have.been.calledOnce;
      expect(nextFake.firstCall.args[0].statusCode).to.equal(403);
      expect(authorizationFake).to.not.have.been.called;
      expect(terminatedSessionCheckFake).to.not.have.been.called;
      restore();
    }
  });
  it("should let a route without privileges through whatever the context", async () => {
    const authorizationFake = fake();
    replace(deps, "authorize", authorizationFake);
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: fake(),
      deletedSceneCheckFn: fake(),
      internalTokenFn,
      permissions: "none",
      context: "some-context-key",
    })({ context: { session, principal }, token }, null, nextFake);

    expect(nextFake).to.have.been.calledOnceWithExactly();
    expect(authorizationFake).to.have.been.called;
  });
  it("should throw if the key is revoked, with no privileges needed", async () => {
    const key = "some-key";
    const req = { path: "some-path", context: { key } };

    replace(deps, "authorize", fake());

    const error = new Error();
    const revokedKeyCheckFake = fake.rejects(error);
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      revokedKeyCheckFn: revokedKeyCheckFake,
      internalTokenFn,
      permissions: "none",
    })(req, null, nextFake);

    expect(revokedKeyCheckFake).to.have.been.calledOnceWith({
      key,
      token: {
        internalFn: internalTokenFn,
        externalFn: match.func,
      },
    });
    expect(nextFake).to.have.been.calledWith(error);
  });
  it("should not check for a revoked key without a key", async () => {
    const req = { path: "some-path", context: { session } };

    replace(deps, "authorize", fake());

    const revokedKeyCheckFake = fake();
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: fake(),
      revokedKeyCheckFn: revokedKeyCheckFake,
      internalTokenFn,
      permissions,
    })(req, null, nextFake);

    expect(revokedKeyCheckFake).to.not.have.been.called;
    expect(nextFake).to.have.been.calledWith();
  });
  it("should check the key a session comes from, with both ways to ask", async () => {
    const origin = { root: "some-origin-root" };
    const req = { path: "some-path", context: { session, origin }, token };

    replace(deps, "authorize", fake());

    const originKeyCheckFake = fake();
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: fake(),
      originKeyCheckFn: originKeyCheckFake,
      internalTokenFn,
      permissions: "none",
    })(req, null, nextFake);

    expect(originKeyCheckFake).to.have.been.calledOnceWith({
      origin,
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          // The caller's own token, for a network that must ask another.
          expect(fn()).to.deep.equal({ token, type: "Bearer" });
          return true;
        }),
      },
    });
    expect(nextFake).to.have.been.calledOnceWithExactly();
  });
  it("should pass vouchedToken to revokedKeyCheckFn and skip revocation checks when checks is none", async () => {
    replace(deps, "authorize", fake());
    const revokedKeyCheckFake = fake();
    const terminatedSessionCheckFake = fake();
    const deletedSceneCheckFake = fake();
    const originKeyCheckFake = fake();
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      deletedSceneCheckFn: deletedSceneCheckFake,
      revokedKeyCheckFn: revokedKeyCheckFake,
      originKeyCheckFn: originKeyCheckFake,
      internalTokenFn,
      permissions: "none",
    })(
      {
        path: "some-path",
        context: {},
        vouchedBy: { key: { root: "vouch-key" } },
        vouchedToken: "network-vouch-token",
      },
      null,
      nextFake,
    );
    expect(revokedKeyCheckFake).to.have.been.calledOnceWith({
      key: { root: "vouch-key" },
      token: {
        internalFn: internalTokenFn,
        externalFn: match((fn) => {
          expect(fn()).to.deep.equal({
            token: "network-vouch-token",
            type: "Bearer",
          });
          return true;
        }),
      },
    });

    revokedKeyCheckFake.resetHistory();
    nextFake.resetHistory();
    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: terminatedSessionCheckFake,
      deletedSceneCheckFn: deletedSceneCheckFake,
      revokedKeyCheckFn: revokedKeyCheckFake,
      originKeyCheckFn: originKeyCheckFake,
      internalTokenFn,
      permissions: "none",
      checks: "none",
    })(
      {
        path: "some-path",
        context: {
          session,
          scene: { root: "s" },
          key: { root: "k" },
          origin: { root: "o" },
        },
        vouchedBy: { key: { root: "v" } },
      },
      null,
      nextFake,
    );
    expect(terminatedSessionCheckFake).to.not.have.been.called;
    expect(deletedSceneCheckFake).to.not.have.been.called;
    expect(revokedKeyCheckFake).to.not.have.been.called;
    expect(originKeyCheckFake).to.not.have.been.called;
    expect(nextFake).to.have.been.calledOnceWithExactly();
  });
  it("should throw if the key a session comes from is refused, with no privileges needed", async () => {
    const origin = { root: "some-origin-root" };
    const req = { path: "some-path", context: { session, origin }, token };

    replace(deps, "authorize", fake());

    const error = new Error();
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: fake(),
      originKeyCheckFn: fake.rejects(error),
      internalTokenFn,
      permissions: "none",
    })(req, null, nextFake);

    expect(nextFake).to.have.been.calledOnceWithExactly(error);
  });
  it("should ask about no origin key for a session that has none", async () => {
    const req = { path: "some-path", context: { session }, token };

    replace(deps, "authorize", fake());

    const originKeyCheckFake = fake();
    const nextFake = fake();

    await authorizationMiddleware({
      permissionsLookupFn,
      terminatedSessionCheckFn: fake(),
      originKeyCheckFn: originKeyCheckFake,
      internalTokenFn,
      permissions: "none",
    })(req, null, nextFake);

    expect(originKeyCheckFake).to.not.have.been.called;
    expect(nextFake).to.have.been.calledOnceWithExactly();
  });
  describe("a route weighed in a group", () => {
    const group = { root: "some-group", service: "core", network: envNetwork };
    const subject = { domain: "node", service: "system", network: envNetwork };
    const node = { root: "some-node", service: "system", network: envNetwork };
    const run = async (context) => {
      const authorizeFake = fake();
      replace(deps, "authorize", authorizeFake);
      const next = fake();
      await authorizationMiddleware({
        permissionsLookupFn,
        internalTokenFn,
        permissions,
        context: "group",
        subject,
      })({ context: { principal, group, ...context } }, null, next);
      restore();
      const [error] = next.lastCall.args;
      return { statusCode: error && error.statusCode, authorizeFake };
    };
    it("must name the subject its scene is of", () => {
      const make = (options) => () =>
        authorizationMiddleware({ permissionsLookupFn, ...options });
      expect(make({ context: "group", permissions })).to.throw(
        "A route weighed in a group must name the subject its scene is of.",
      );
      // Nothing is weighed, or it is weighed in something else.
      expect(make({ context: "group", permissions: "none" })).to.not.throw();
      expect(make({ context: "some-context", permissions })).to.not.throw();
    });
    it("weighs the role when the token's scene is of the route's subject", async () => {
      const { statusCode, authorizeFake } = await run({ domain: "node", node });
      expect(statusCode).to.be.undefined;
      expect(authorizeFake).to.have.been.calledOnce;
    });
    it("refuses a scene of anything else, before any lookup", async () => {
      for (const context of [
        // In no scene, or in a scene of another kind of thing.
        {},
        { domain: "chat", chat: node },
        // The token carries an entry of that name, but its scene is of
        // something else.
        { domain: "chat", chat: node, node },
        // Of the same name in another service, or on another network.
        { domain: "node", node: { ...node, service: "some-other" } },
        { domain: "node", node: { ...node, network: "some.other" } },
        { domain: "node" },
      ]) {
        const { statusCode, authorizeFake } = await run(context);
        expect(statusCode).to.equal(403);
        expect(authorizeFake).to.not.have.been.called;
      }
    });
  });

  describe("delegated agent tokens", () => {
    const route = {
      kind: "command",
      service: "core",
      domain: "account",
      name: "update",
    };
    const run = async ({ req, options = {} }) => {
      replace(deps, "authorize", fake());
      const next = fake();
      await authorizationMiddleware({
        permissionsLookupFn,
        terminatedSessionCheckFn: fake(),
        deletedSceneCheckFn: fake(),
        revokedKeyCheckFn: fake(),
        originKeyCheckFn: fake(),
        internalTokenFn,
        permissions: "none",
        route,
        ...options,
      })(req, null, next);
      restore();
      return next.firstCall.args[0];
    };

    it("allows delegated call when scope, root, and cost match", async () => {
      const err = await run({
        req: {
          context: { principal },
          body: { root: "root-1", payload: { cost: 5 } },
          claims: {
            act: { sub: "agent-1" },
            scopes: ["core:account:update"],
            allowedRoots: ["root-1"],
            maxCost: 10,
          },
        },
      });
      expect(err).to.equal(undefined);
    });

    it("rejects missing scopes, mismatched scope, disallowed root, and over-budget cost", async () => {
      for (const [label, req, reason] of [
        [
          "act without scopes",
          { context: { principal }, claims: { act: { sub: "agent-1" } } },
          "missing-scope",
        ],
        [
          "wrong scope",
          {
            context: { principal },
            claims: { act: { sub: "agent-1" }, scopes: ["core:other:read"] },
          },
          "missing-scope",
        ],
        [
          "disallowed root",
          {
            context: { principal },
            body: { root: "root-2" },
            claims: {
              act: { sub: "agent-1" },
              scopes: ["core:account:update"],
              allowedRoots: ["root-1"],
            },
          },
          "root-not-allowed",
        ],
        [
          "cost above maxCost",
          {
            context: { principal },
            body: { payload: { cost: 25 } },
            claims: {
              act: { sub: "agent-1" },
              scopes: ["core:account:update"],
              maxCost: 10,
            },
          },
          "max-cost-exceeded",
        ],
      ]) {
        const err = await run({ req });
        expect(err?.statusCode, label).to.equal(403);
        expect(err?.publicInfo?.reason, label).to.equal(reason);
      }
    });

    it("bypasses delegated scope enforcement on checks: none and delegatedCheck routes", async () => {
      const req = {
        context: { principal },
        claims: { act: { sub: "agent-1" }, scopes: ["core:other:read"] },
      };
      expect(await run({ req, options: { checks: "none" } })).to.equal(
        undefined,
      );
      expect(await run({ req, options: { delegatedCheck: true } })).to.equal(
        undefined,
      );
    });
  });
});
