import { IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER } from "@langfuse/shared/in-app-agent";
import { createInAppAgentMcpRunOverride } from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import { z } from "zod";
import { defineHaloOnlyTool } from "@/src/features/mcp/core/define-halo-only-tool";
import { isInAppAgentToolAllowed } from "@/src/features/mcp/server/dashboardWidgets/authoringAccess";
import type { AuthorizedServerContext } from "@/src/features/mcp/types";
import { getInAppAgentContext } from "@/src/pages/api/public/mcp";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";

describe("MCP route in-app-agent context", () => {
  const createRequest = (overrideHeader?: string) => {
    const { req } = createMocks<NextApiRequest, NextApiResponse>({
      method: "POST",
      headers:
        overrideHeader === undefined
          ? {}
          : {
              [IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER]: overrideHeader,
            },
    });

    return req;
  };

  it("returns undefined for non in-app-agent keys", () => {
    const req = createRequest('{"toolName":"upsertDataset"}');

    expect(getInAppAgentContext(req, false)).toBeUndefined();
    expect(getInAppAgentContext(req, undefined)).toBeUndefined();
  });

  it("defaults to read permissions when no override header is present", () => {
    const req = createRequest();

    expect(getInAppAgentContext(req, true)).toEqual({ permissions: "read" });
  });

  it("falls back to read permissions for malformed override headers", () => {
    const malformedJsonReq = createRequest("not-json");
    const invalidToolReq = createRequest('{"toolName":"notAMcpTool"}');

    expect(getInAppAgentContext(malformedJsonReq, true)).toEqual({
      permissions: "read",
    });
    expect(getInAppAgentContext(invalidToolReq, true)).toEqual({
      permissions: "read",
    });
  });

  it("returns the tool allowlist for valid override headers", async () => {
    const overrideHeader = await createInAppAgentMcpRunOverride({
      toolNames: ["upsertDataset", "createDashboardWidget"],
    });
    const req = createRequest(overrideHeader);

    expect(getInAppAgentContext(req, true)).toEqual({
      permissions: "tool-allowlist",
      allowedToolNames: ["upsertDataset", "createDashboardWidget"],
    });
  });

  // Accept continuations queued by workers that still emit one tool.
  it("still resolves the pre-allowlist single-tool header", () => {
    const req = createRequest('{"toolName":"upsertDataset"}');

    expect(getInAppAgentContext(req, true)).toEqual({
      permissions: "tool-allowlist",
      allowedToolNames: ["upsertDataset"],
    });
  });

  it("allows pre-approved automation tools in dashboard and Halo-only MCP guards while rejecting unapproved ones", async () => {
    const automationContext = {
      permissions: "automation" as const,
      automationId: "auto-1",
      owner: { id: "owner-1", v4BetaEnabled: true },
      allowedToolNames: new Set([
        "saveDashboardWidget",
        "patchReportDraft",
      ] as const),
      assertToolAccess: async () => undefined,
    };

    expect(
      isInAppAgentToolAllowed(automationContext, "saveDashboardWidget"),
    ).toBe(true);
    expect(isInAppAgentToolAllowed(automationContext, "deleteDashboard")).toBe(
      false,
    );
    expect(
      isInAppAgentToolAllowed({ permissions: "read" }, "saveDashboardWidget"),
    ).toBe(false);

    const [definition, handler] = defineHaloOnlyTool({
      name: "patchReportDraft",
      description: "Test report tool",
      action: "reports:CUD",
      baseSchema: z.object({}),
      inputSchema: z.object({}),
      handler: async (_input, ctx) => ({ userId: ctx.userId }),
    });

    const baseServerContext = {
      projectId: "proj-1",
      orgId: "org-1",
      apiKeyId: "halo-automation:auto-1",
      inAppAgent: automationContext,
      auth: {
        principal: {
          kind: "apiKey",
          scope: "PROJECT",
          presentation: "privateKey",
          apiKeyId: "temp-key-1",
          publicKey: "pk-1",
          userId: null,
          isInAppAgentKey: true,
          boundResource: { orgId: "org-1", projectId: "proj-1" },
          organizations: [],
        },
        policies: [],
      },
    } as unknown as AuthorizedServerContext;

    expect(definition.isAvailable?.(baseServerContext)).toBe(true);
    await expect(handler({}, baseServerContext, {} as never)).resolves.toEqual({
      userId: "owner-1",
    });

    const withoutGrant = {
      ...baseServerContext,
      inAppAgent: {
        ...automationContext,
        allowedToolNames: new Set(["getReport"]),
      },
    } as unknown as AuthorizedServerContext;
    await expect(handler({}, withoutGrant, {} as never)).rejects.toMatchObject({
      httpCode: 403,
    });
  });
});
