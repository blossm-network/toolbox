import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "yaml";
import { buildWorkspaceSpecs, buildGatewaySpec } from "../src/spec.js";

describe("Contract-driven OpenAPI 3.1, AsyncAPI 3.0, and MCP spec generation", () => {
  it("generates OpenAPI, AsyncAPI, and MCP manifests from a Blossm workspace", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "blossm-spec-"));
    try {
      const writeYaml = (rel, data) => {
        const full = path.join(dir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, yaml.stringify(data));
      };
      writeYaml("config.yaml", {
        network: "example.test",
        defaultEnv: "development",
        environmentPrefixes: { development: "development." },
      });
      writeYaml("services/core/domains/session/event_store/blossm.yaml", {
        procedure: "event-store",
        service: "core",
        domain: "session",
        actions: ["start", "terminate"],
        schema: { principal: "String" },
      });
      writeYaml("services/core/domains/session/commands/start/blossm.yaml", {
        procedure: "command",
        service: "core",
        domain: "session",
        name: "start",
        description: "Start a new session",
        effects: ["write"],
        payload: {
          email: "email",
          device: {
            type: "object",
            properties: { type: { type: "string", in: ["mobile", "agent"] } },
            optional: true,
          },
        },
      });
      writeYaml("services/core/domains/session/command_gateway/blossm.yaml", {
        procedure: "command-gateway",
        service: "core",
        domain: "session",
        commands: [{ name: "start", protection: "none" }],
      });
      writeYaml("views/stores/items/store/blossm.yaml", {
        procedure: "view-store",
        name: "items",
        schema: {
          title: { type: "String", required: true },
          embedding: { type: "vector", dimensions: 3, metric: "cosine" },
        },
      });
      writeYaml("views/gateway/blossm.yaml", {
        procedure: "view-gateway",
        views: [{ name: "items", procedure: "view-store" }],
      });

      const specs = buildWorkspaceSpecs({ root: dir });
      assert.equal(specs.openapi.openapi, "3.1.0");
      assert.ok(specs.openapi.paths["/c/core/session/start"]);
      assert.ok(specs.openapi.paths["/v/items"]);
      assert.equal(specs.asyncapi.asyncapi, "3.0.0");
      assert.ok(specs.asyncapi.channels["start.session.core"]);
      assert.equal(specs.mcp.protocolVersion, "2025-03-26");
      assert.equal(specs.mcp.tools[0].name, "core_session_start");
      assert.equal(specs.mcp.tools[0].description, "Start a new session");
      assert.equal(specs.mcp.resources[0].uri, "blossm://view/items");
      const payload = {
        type: "object",
        properties: {
          email: { type: "string", format: "email" },
          device: {
            type: "object",
            properties: { type: { type: "string", enum: ["mobile", "agent"] } },
            required: ["type"],
            additionalProperties: false,
          },
        },
        required: ["email"],
        additionalProperties: false,
      };
      assert.deepEqual(specs.mcp.tools[0].inputSchema, {
        type: "object",
        properties: { payload, idempotency: { type: "string" } },
        required: ["payload"],
        additionalProperties: false,
      });
      assert.deepEqual(
        specs.openapi.paths["/c/core/session/start"].post.requestBody.content[
          "application/json"
        ].schema.properties.payload,
        payload,
      );

      const gwSpec = buildGatewaySpec({
        config: {
          procedure: "command-gateway",
          service: "core",
          domain: "session",
          commands: [{ name: "start", protection: "none" }],
        },
        workspace: dir,
      });
      assert.equal(gwSpec.openapi.openapi, "3.1.0");
      assert.ok(gwSpec.openapi.paths["/start"]);
      assert.equal(gwSpec.mcp.tools[0].name, "core_session_start");
      assert.deepEqual(gwSpec.mcp.tools[0].inputSchema.properties.payload, payload);
      assert.deepEqual(
        gwSpec.openapi.paths["/start"].post.requestBody.content[
          "application/json"
        ].schema.properties.payload,
        payload,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
