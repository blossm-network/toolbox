import * as chai from "chai";
import sinonChai from "sinon-chai";
import { restore, fake } from "sinon";
import rolePermissions from "../index.js";

chai.use(sinonChai);

const { expect } = chai;

const network = "some-network";

const roles = [
  {
    id: "some-role-id",
    subject: {
      root: "some-role-root",
      domain: "some-role-domain",
      service: "some-role-service",
      network,
    },
  },
];

const permissionPrivilege = "some-permission-privildge";
const permissionDomain = "some-permission-domain";
const permissionService = "some-permission-service";

const permissions = [
  `${permissionService}:${permissionDomain}:${permissionPrivilege}`,
];

const defaultRole = {
  "some-role-id": {
    permissions,
  },
};

process.env.NETWORK = network;

describe("Role permissions", () => {
  afterEach(() => {
    restore();
  });
  it("should return the correct roles with no custom roles", async () => {
    const result = await rolePermissions({
      roles,
      defaultRoles: { ...defaultRole },
    });
    expect(result).to.deep.equal([
      {
        service: permissionService,
        domain: permissionDomain,
        privilege: permissionPrivilege,
      },
    ]);
  });
  it("should return the no roles with no custom roles and wrong context", async () => {
    const contextRoot = "some-context-root";
    const contextService = "some-context-service";
    const contextNetwork = "some-context-network";

    const result = await rolePermissions({
      roles,
      defaultRoles: { ...defaultRole },
      context: {
        root: contextRoot,
        service: contextService,
        network: contextNetwork,
      },
    });

    expect(result).to.deep.equal([]);
  });
  it("should return the correct roles with no custom roles and context", async () => {
    const contextRoot = "some-context-root";
    const contextService = "some-context-service";

    const result = await rolePermissions({
      roles: [
        ...roles.map((role) => {
          return {
            id: role.id,
            subject: {
              root: contextRoot,
              domain: "some-role-subject-domain",
              service: contextService,
              network,
            },
          };
        }),
      ],
      defaultRoles: { ...defaultRole },
      context: {
        root: contextRoot,
        service: contextService,
        network,
      },
    });

    expect(result).to.deep.equal([
      {
        service: permissionService,
        domain: permissionDomain,
        privilege: permissionPrivilege,
      },
    ]);
  });
  it("should count a role on exactly the context when it is on another network, and no other", async () => {
    const there = {
      root: "some-context-root",
      service: "some-context-service",
      network: "some-other-network",
    };
    const held = (subject) => ({
      id: "some-role-id",
      subject: { ...subject, domain: "some-role-subject-domain" },
    });
    const ask = (subject, context) =>
      rolePermissions({
        roles: [held(subject)],
        defaultRoles: { ...defaultRole },
        ...(context && { context }),
      });

    expect(await ask(there, there)).to.have.length(1);
    // Another root on that network.
    expect(
      await ask({ ...there, root: "some-other-root" }, there),
    ).to.deep.equal([]);
    // No context: only this network's roles.
    expect(await ask(there)).to.deep.equal([]);
  });
  it("should return the correct roles with custom roles", async () => {
    const customRolePermissions = ["some-other-permission"];
    const customRolesPermissionsFnFake = fake.resolves(customRolePermissions);
    const customRole = {
      id: "some-custom-role-id",
      subject: {
        root: "some-custom-role-root",
        domain: "some-custom-role-domain",
        service: "some-custom-role-service",
        network,
      },
    };
    const result = await rolePermissions({
      roles: [...roles, customRole],
      defaultRoles: { ...defaultRole },
      customRolePermissionsFn: customRolesPermissionsFnFake,
    });
    expect(customRolesPermissionsFnFake).to.have.been.calledWith({
      roleId: "some-custom-role-id",
    });
    expect(result).to.deep.equal([
      {
        service: permissionService,
        domain: permissionDomain,
        privilege: permissionPrivilege,
      },
      ...customRolePermissions,
    ]);
  });
  it("should not return the custom role from other network", async () => {
    const customRolePermissions = ["some-other-permission"];
    const customRolesPermissionsFnFake = fake.resolves(customRolePermissions);
    const customRole = {
      id: "some-custom-role-id",
      subject: {
        root: "some-custom-role-root",
        domain: "some-custom-role-domain",
        service: "some-custom-role-service",
        network: "some-random-network",
      },
    };
    const result = await rolePermissions({
      roles: [...roles, customRole],
      defaultRoles: { ...defaultRole },
      customRolePermissionsFn: customRolesPermissionsFnFake,
    });
    expect(customRolesPermissionsFnFake).to.not.have.been.called;
    expect(result).to.deep.equal([
      {
        service: permissionService,
        domain: permissionDomain,
        privilege: permissionPrivilege,
      },
    ]);
  });
  it("should return the correct roles with multiple defaultRoles", async () => {
    const otherPermissionPrivilege = "some-other-permission-privildge";
    const otherPermissionDomain = "some-other-permission-domain";
    const otherPermissionService = "some-other-permission-service";

    const otherPermissions = [
      `${otherPermissionService}:${otherPermissionDomain}:${otherPermissionPrivilege}`,
    ];

    const result = await rolePermissions({
      roles: [...roles, { id: "some-other-role-id", subject: { network } }],
      defaultRoles: {
        ...defaultRole,
        "some-other-role-id": {
          permissions: otherPermissions,
        },
      },
    });
    expect(result).to.deep.equal([
      {
        service: permissionService,
        domain: permissionDomain,
        privilege: permissionPrivilege,
      },
      {
        service: otherPermissionService,
        domain: otherPermissionDomain,
        privilege: otherPermissionPrivilege,
      },
    ]);
  });
});
