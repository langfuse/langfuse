import { randomUUID } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { prisma } from "@langfuse/shared/src/db";
import {
  createApiKey,
  createBasicAuthHeader,
  createOrgProjectAndApiKey,
  redis,
} from "@langfuse/shared/src/server";
import { deleteInAppAgentMcpApiKeyFromDb } from "@langfuse/shared/src/server/auth/apiKeys";
import { OrganizationId, ProjectId, SystemRoleId } from "@langfuse/shared/rbac";
import { IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER } from "@langfuse/shared/in-app-agent";
import * as auth from "@/src/features/public-api/server/shadowAuth";
import mcpHandler from "@/src/pages/api/public/mcp";

it("rejects a revoked automation credential even when authentication is stale", async () => {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  const authSpy = vi.spyOn(auth, "shadowAuth");
  try {
    await prisma.organization.update({
      where: { id: orgId },
      data: { aiFeaturesEnabled: true },
    });
    const expiresAt = new Date(Date.now() + 60_000);
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: "system",
      isInAppAgentKey: true,
      expiresAt,
    });
    const automation = await prisma.haloAutomation.create({
      data: {
        projectId,
        name: "Test automation",
        instruction: "List datasets",
        capabilities: ["datasets:read"],
        maxDurationSeconds: 60,
        evaluatedThrough: new Date(),
      },
    });
    const runId = randomUUID();
    await prisma.inAppAgentConversation.create({
      data: { id: runId, projectId },
    });
    await prisma.haloAutomationRun.create({
      data: {
        id: runId,
        automationId: automation.id,
        conversationId: runId,
        instruction: automation.instruction,
        capabilities: ["datasets:read"],
        requestedDurationSeconds: 60,
        status: "RUNNING",
      },
    });
    await prisma.inAppAgentRun.create({
      data: {
        id: runId,
        projectId,
        conversationId: runId,
        haloAutomationRunId: runId,
        mcpApiKeyId: key.id,
        status: "RUNNING",
        leaseExpiresAt: expiresAt,
        expiresAt,
      },
    });

    const request = async () => {
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method: "POST",
        headers: {
          host: "localhost:3000",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: createBasicAuthHeader(key.publicKey, key.secretKey),
          [IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER]: JSON.stringify({
            toolNames: ["listDatasets"],
          }),
        },
        body: {
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0.0" },
          },
          id: 1,
        },
      });
      await mcpHandler(req, res);
      return res;
    };

    expect((await request())._getStatusCode()).toBe(200);
    const authenticated = await authSpy.mock.results[0].value;
    expect(authenticated.success).toBe(true);

    await deleteInAppAgentMcpApiKeyFromDb({
      prisma,
      projectId,
      id: key.id,
      redis,
    });
    await prisma.inAppAgentRun.update({
      where: { id_projectId: { id: runId, projectId } },
      data: { mcpApiKeyId: null },
    });
    // Simulate a request that authenticated just before revocation.
    authSpy.mockResolvedValueOnce(authenticated);
    const response = await request();
    expect(response._getStatusCode()).toBe(403);
    expect(response._getJSONData().error).toBe(
      "The Halo automation credential is inactive.",
    );
  } finally {
    authSpy.mockRestore();
    await prisma.organization.delete({ where: { id: orgId } });
  }
});
