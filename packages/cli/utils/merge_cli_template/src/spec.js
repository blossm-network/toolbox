import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";
import {
  payloadToJsonSchema,
  mongooseSchemaToJsonSchema,
} from "@blossm/validator";
import environmentPrefix from "@blossm/cli-root-dir/environment_prefix.js";
import procedureConfigs from "./procedure_configs.js";

const securitySchemes = {
  bearerAuth: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT (ML-DSA-65)",
    description:
      "Short-lived post-quantum ML-DSA-65 JWT access token (supports RFC 8693 act delegation).",
  },
};

const routeSecurity = (protection = "strict") =>
  protection == "none" ? [] : [{ bearerAuth: [] }];

const toolAnnotations = ({ effects, readOnly = false } = {}) => {
  const list = Array.isArray(effects) ? effects : effects ? [effects] : [];
  return {
    readOnlyHint: readOnly || (list.length > 0 && list.every((e) => e == "read")),
    destructiveHint: list.includes("delete") || list.includes("destructive"),
    idempotentHint: readOnly || list.includes("idempotent"),
  };
};

const commandToolName = ({ service, domain, name }) =>
  [service, domain, name].filter(Boolean).join("_").replace(/[^a-zA-Z0-9_-]/g, "_");

const factResourceUri = ({ service, domain, name }) =>
  `blossm://fact/${[service, domain, name].filter(Boolean).join("/")}`;

const viewResourceUri = ({ context, name }) =>
  `blossm://view/${[context, name].filter(Boolean).join("/")}`;

const commandInputSchema = ({ route, commandConfig }) => {
  const payloadSchema = commandConfig?.payloadSchema
    ? payloadToJsonSchema(commandConfig.payloadSchema)
    : route?.payloadSchema
      ? payloadToJsonSchema(route.payloadSchema)
      : { type: "object", additionalProperties: true };

  return {
    type: "object",
    properties: {
      payload: payloadSchema,
      ...(commandConfig?.root && { root: { type: "string" } }),
      idempotency: { type: "string" },
    },
    required: [
      "payload",
      ...(commandConfig?.root ? ["root"] : []),
    ],
    additionalProperties: false,
  };
};

const buildCommandGatewaySpec = ({ config, procedures = [], host }) => {
  const paths = {};
  const tools = [];
  const { service, domain, commands = [] } = config;

  for (const route of commands) {
    const targetService = route.service || service;
    const commandConfig = procedures.find(
      (p) =>
        p.procedure == "command" &&
        p.name == route.name &&
        p.domain == domain &&
        p.service == targetService,
    );
    const routePath = `/${route.name}`;
    const inputSchema = commandInputSchema({ route, commandConfig });
    const description =
      route.description ||
      commandConfig?.description ||
      `Execute ${targetService}.${domain}.${route.name}`;
    const streaming = route.streaming || commandConfig?.streaming;
    const effects = route.effects || commandConfig?.effects;

    paths[routePath] = {
      post: {
        operationId: commandToolName({
          service: targetService,
          domain,
          name: route.name,
        }),
        summary: description,
        security: routeSecurity(route.protection),
        "x-blossm-procedure": "command",
        "x-blossm-protection": route.protection ?? "strict",
        ...(route.privileges !== undefined && {
          "x-blossm-privileges": route.privileges,
        }),
        ...(effects && { "x-blossm-effects": effects }),
        ...(streaming && { "x-blossm-streaming": streaming }),
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  payload: inputSchema.properties.payload,
                  ...(commandConfig?.root && { root: { type: "string" } }),
                  headers: {
                    type: "object",
                    properties: {
                      issued: { type: "string", format: "date-time" },
                      idempotency: { type: "string" },
                    },
                    required: ["issued"],
                  },
                },
                required: ["payload", "headers"],
              },
            },
          },
        },
        responses: {
          200: {
            description:
              streaming == "sse"
                ? "Server-Sent Events stream"
                : "Command completed",
            content:
              streaming == "sse"
                ? { "text/event-stream": { schema: { type: "string" } } }
                : { "application/json": { schema: { type: "object" } } },
          },
          202: {
            description: "Command accepted and events logged",
            content: { "application/json": { schema: { type: "object" } } },
          },
          204: { description: "Command completed with no content" },
        },
      },
    };

    tools.push({
      name: commandToolName({
        service: targetService,
        domain,
        name: route.name,
      }),
      route: route.name,
      description,
      inputSchema,
      annotations: toolAnnotations({ effects }),
    });
  }

  return {
    name: `command-gateway:${service}.${domain}`,
    openapi: {
      openapi: "3.1.0",
      info: {
        title: `${service}.${domain} Command Gateway`,
        version: "1.0.0",
      },
      ...(host && { servers: [{ url: `https://${host}` }] }),
      components: { securitySchemes },
      paths,
    },
    mcp: { tools, resources: [] },
  };
};

const buildFactGatewaySpec = ({ config, procedures = [], host }) => {
  const paths = {};
  const resources = [];
  const { service, domain, facts = [] } = config;

  for (const route of facts) {
    const targetService = route.service || service;
    const factConfig = procedures.find(
      (p) =>
        p.procedure == "fact" &&
        p.name == route.name &&
        p.domain == domain &&
        p.service == targetService,
    );
    const routePath = route.path || `/${route.name}`;
    const description =
      route.description ||
      factConfig?.description ||
      `Read fact ${[targetService, domain, route.name].filter(Boolean).join(".")}`;
    const uri = factResourceUri({
      service: targetService,
      domain,
      name: route.name,
    });

    paths[routePath] = {
      get: {
        operationId: [targetService, domain, route.name]
          .filter(Boolean)
          .join("_"),
        summary: description,
        security: routeSecurity(route.protection),
        "x-blossm-procedure": "fact",
        "x-blossm-protection": route.protection ?? "strict",
        ...(route.privileges !== undefined && {
          "x-blossm-privileges": route.privileges,
        }),
        responses: {
          200: {
            description: "Fact response",
            content: { "application/json": { schema: { type: "object" } } },
          },
        },
      },
    };

    resources.push({
      uri,
      route: route.name,
      name: route.name,
      description,
      mimeType: "application/json",
    });
  }

  return {
    name: `fact-gateway:${[service, domain].filter(Boolean).join(".") || "root"}`,
    openapi: {
      openapi: "3.1.0",
      info: {
        title: `${[service, domain].filter(Boolean).join(".") || "Root"} Fact Gateway`,
        version: "1.0.0",
      },
      ...(host && { servers: [{ url: `https://${host}` }] }),
      components: { securitySchemes },
      paths,
    },
    mcp: { tools: [], resources },
  };
};

const buildViewGatewaySpec = ({ config, procedures = [], host }) => {
  const paths = {};
  const resources = [];
  const { context, views = [] } = config;

  for (const route of views) {
    const viewConfig = procedures.find(
      (p) =>
        (p.procedure == "view-store" || p.procedure == "view-composite") &&
        p.name == route.name &&
        (p.context || undefined) == (context || undefined),
    );
    const itemSchema = viewConfig?.schema
      ? mongooseSchemaToJsonSchema(viewConfig.schema)
      : { type: "object", additionalProperties: true };
    const description =
      route.description ||
      viewConfig?.description ||
      `Read view ${[context, route.name].filter(Boolean).join(".")}`;
    const uri = viewResourceUri({ context, name: route.name });

    paths[`/${route.name}`] = {
      get: {
        operationId: [context, route.name].filter(Boolean).join("_"),
        summary: description,
        security: routeSecurity(route.protection),
        "x-blossm-procedure": route.procedure || "view-store",
        "x-blossm-protection": route.protection ?? "strict",
        parameters: [
          { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 10000 } },
          { name: "cursor", in: "query", schema: { type: "string" } },
          { name: "includeCount", in: "query", schema: { type: "boolean" } },
          { name: "text", in: "query", schema: { type: "string" } },
          { name: "vector", in: "query", schema: { type: "string" } },
          { name: "vectorField", in: "query", schema: { type: "string" } },
        ],
        responses: {
          200: {
            description: "View results",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    content: viewConfig?.one
                      ? itemSchema
                      : { type: "array", items: itemSchema },
                    updates: { type: "string", format: "uri" },
                    nextCursor: { type: "string" },
                    count: { type: "integer" },
                  },
                },
              },
            },
          },
        },
      },
    };

    resources.push({
      uri,
      route: route.name,
      name: route.name,
      description,
      mimeType: "application/json",
    });
  }

  return {
    name: `view-gateway:${context || "root"}`,
    openapi: {
      openapi: "3.1.0",
      info: {
        title: `${context || "Root"} View Gateway`,
        version: "1.0.0",
      },
      ...(host && { servers: [{ url: `https://${host}` }] }),
      components: { securitySchemes },
      paths,
    },
    mcp: { tools: [], resources },
  };
};

// Generates gateway-scoped OpenAPI 3.1 + MCP metadata embedded into config.json.
export const buildGatewaySpec = ({ config, workspace }) => {
  const procedures = workspace
    ? procedureConfigs(workspace).map(({ config: p }) => p)
    : [];
  switch (config.procedure) {
    case "command-gateway":
      return buildCommandGatewaySpec({ config, procedures });
    case "fact-gateway":
      return buildFactGatewaySpec({ config, procedures });
    case "view-gateway":
      return buildViewGatewaySpec({ config, procedures });
    default:
      return undefined;
  }
};

// Generates workspace-wide OpenAPI 3.1, AsyncAPI 3.0, and MCP manifests.
export const buildWorkspaceSpecs = ({ root, env } = {}) => {
  const configFile = path.join(root, "config.yaml");
  const rootConfig = fs.existsSync(configFile)
    ? yaml.parse(fs.readFileSync(configFile, "utf8"))
    : {};
  const targetEnv = env || rootConfig.defaultEnv || "development";
  const prefix = rootConfig.network
    ? environmentPrefix(targetEnv, rootConfig)
    : "";
  const network = rootConfig.network ? `${prefix}${rootConfig.network}` : undefined;
  const procedures = procedureConfigs(root).map(({ config }) => config);

  const openApiPaths = {};
  const allTools = [];
  const allResources = [];

  for (const proc of procedures) {
    if (proc.procedure == "command-gateway") {
      const host = network ? `c.${proc.domain}.${proc.service}.${network}` : undefined;
      const spec = buildCommandGatewaySpec({ config: proc, procedures, host });
      for (const [p, def] of Object.entries(spec.openapi.paths)) {
        openApiPaths[`/c/${proc.service}/${proc.domain}${p}`] = {
          ...def,
          ...(host && { servers: [{ url: `https://${host}` }] }),
        };
      }
      allTools.push(...spec.mcp.tools);
    } else if (proc.procedure == "fact-gateway") {
      const host = network
        ? `f${proc.domain ? `.${proc.domain}` : ""}${proc.service ? `.${proc.service}` : ""}.${network}`
        : undefined;
      const spec = buildFactGatewaySpec({ config: proc, procedures, host });
      for (const [p, def] of Object.entries(spec.openapi.paths)) {
        const prefixPath = `/f${proc.service ? `/${proc.service}` : ""}${proc.domain ? `/${proc.domain}` : ""}`;
        openApiPaths[`${prefixPath}${p}`] = {
          ...def,
          ...(host && { servers: [{ url: `https://${host}` }] }),
        };
      }
      allResources.push(...spec.mcp.resources);
    } else if (proc.procedure == "view-gateway") {
      const host = network
        ? `v${proc.context ? `.${proc.context}` : ""}.${network}`
        : undefined;
      const spec = buildViewGatewaySpec({ config: proc, procedures, host });
      for (const [p, def] of Object.entries(spec.openapi.paths)) {
        const prefixPath = `/v${proc.context ? `/${proc.context}` : ""}`;
        openApiPaths[`${prefixPath}${p}`] = {
          ...def,
          ...(host && { servers: [{ url: `https://${host}` }] }),
        };
      }
      allResources.push(...spec.mcp.resources);
    }
  }

  const asyncChannels = {};
  const asyncOperations = {};
  for (const proc of procedures) {
    if (proc.procedure == "event-store") {
      const stateSchema = proc.schema
        ? mongooseSchemaToJsonSchema(proc.schema)
        : { type: "object", additionalProperties: true };
      for (const action of proc.actions || []) {
        const channelId = `${action}.${proc.domain}.${proc.service}`;
        asyncChannels[channelId] = {
          address: channelId,
          messages: {
            [action]: {
              name: action,
              contentType: "application/json",
              payload: stateSchema,
            },
          },
        };
        asyncOperations[`publish_${channelId.replace(/\./g, "_")}`] = {
          action: "send",
          channel: { $ref: `#/channels/${channelId}` },
        };
      }
    } else if (proc.procedure == "command" || proc.procedure == "projection") {
      for (const entry of proc.events || []) {
        for (const action of entry.actions || []) {
          const channelId = `${action}.${entry.domain}.${entry.service}`;
          const opName = `consume_${proc.procedure}_${proc.name || "proc"}_${channelId}`.replace(
            /[^a-zA-Z0-9_]/g,
            "_",
          );
          asyncOperations[opName] = {
            action: "receive",
            channel: { $ref: `#/channels/${channelId}` },
          };
        }
      }
    }
  }

  return {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: `${rootConfig.network || "Blossm"} Platform API`,
        version: "1.0.0",
      },
      components: { securitySchemes },
      paths: openApiPaths,
    },
    asyncapi: {
      asyncapi: "3.0.0",
      info: {
        title: `${rootConfig.network || "Blossm"} Event & Realtime Streams`,
        version: "1.0.0",
      },
      channels: asyncChannels,
      operations: asyncOperations,
    },
    mcp: {
      protocolVersion: "2025-03-26",
      tools: allTools,
      resources: allResources,
    },
  };
};
