import deps from "./deps.js";

export default async ({
  permissions = [],
  context = {},
  subject,
  password = "asdfasdfasdf",
  email,
} = {}) => {
  const accountRoot = deps.uuid();
  const roleRoot = deps.uuid();
  const roleId = deps.uuid();
  const principalRoot = deps.uuid();
  const sessionRoot = deps.uuid();

  // Create the account for the token.
  await deps
    .eventStore({
      domain: "account",
      service: "core",
    })
    .add({
      eventData: [
        {
          event: deps.createEvent({
            root: accountRoot,
            payload: {
              principal: {
                root: principalRoot,
                service: "core",
                network: process.env.NETWORK,
              },
              password: await deps.hash(password),
              email,
            },
            action: "register",
            domain: "account",
            service: "core",
            network: process.env.NETWORK,
          }),
        },
      ],
    });

  // Add permissions to the role
  // and add role to the principal.
  await Promise.all([
    deps
      .eventStore({
        domain: "role",
        service: "core",
      })
      .add({
        eventData: [
          {
            event: deps.createEvent({
              root: roleRoot,
              payload: {
                id: roleId,
                network: process.env.NETWORK,
                permissions,
              },
              action: "create",
              domain: "role",
              service: "core",
              network: process.env.NETWORK,
            }),
          },
        ],
      }),
    deps
      .eventStore({
        domain: "principal",
        service: "core",
      })
      .add({
        eventData: [
          {
            event: deps.createEvent({
              root: principalRoot,
              payload: {
                roles: [
                  {
                    id: roleId,
                    subject: subject || {
                      root: principalRoot,
                      domain: "principal",
                      service: "core",
                      network: process.env.NETWORK,
                    },
                  },
                ],
              },
              action: "add-roles",
              domain: "principal",
              service: "core",
              network: process.env.NETWORK,
            }),
          },
        ],
      }),
  ]);

  // Add a session.
  await deps
    .eventStore({
      domain: "session",
      service: "core",
    })
    .add({
      eventData: [
        {
          event: deps.createEvent({
            root: sessionRoot,
            payload: {},
            action: "start",
            domain: "session",
            service: "core",
            network: process.env.NETWORK,
          }),
        },
      ],
    });

  const principal = {
    root: principalRoot,
    service: "core",
    network: process.env.NETWORK,
  };
  const session = {
    context: {
      network: process.env.NETWORK,
      ...context,
      session: {
        root: sessionRoot,
        service: "core",
        network: process.env.NETWORK,
      },
    },
    claims: {
      iss: `https://f.${process.env.CORE_NETWORK || process.env.NETWORK}`,
      aud: `${process.env.NETWORK}`,
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
  };

  // Give the session its principal. This writes and signs nothing.
  await deps
    .command({ name: "upgrade", domain: "session", service: "core" })
    .set(session)
    .issue({ principal }, { root: sessionRoot });

  // Sign for what the session now holds.
  const { body } = await deps
    .command({ name: "access", domain: "session", service: "core" })
    .set({ ...session, context: { ...session.context, principal } })
    .issue({});

  return { token: body.accessToken };
};

// Shared by generated gateway integration suites; route protection and grants
// must agree before a valid fixture token can exercise the HTTP boundary.
export const gatewayTokenOptions = (
  {
    protection = "strict",
    privileges,
    permissions,
    context: routeContext,
    service: routeService,
  },
  {
    context = {},
    contextName,
    domain = process.env.DOMAIN,
    service = process.env.SERVICE,
  } = {},
) => {
  if (
    protection !== "strict" &&
    !(typeof protection === "object" && protection !== null)
  )
    return;
  const tokenContext = {
    ...context,
    ...(typeof protection === "object" &&
      Object.fromEntries(
        Object.entries(protection).map(([key, values]) => [key, values[0]]),
      )),
  };
  const subjectName = routeContext || contextName;
  const grants = permissions === undefined ? privileges : permissions;
  return {
    permissions: !Array.isArray(grants)
      ? []
      : grants.map((grant) => {
          if (permissions === undefined)
            return { privilege: grant, domain, service: routeService || service };
          const [grantService, grantDomain, privilege] = grant.split(":");
          return { service: grantService, domain: grantDomain, privilege };
        }),
    context: tokenContext,
    ...(tokenContext[subjectName] && {
      subject: { ...tokenContext[subjectName], domain: subjectName },
    }),
  };
};
