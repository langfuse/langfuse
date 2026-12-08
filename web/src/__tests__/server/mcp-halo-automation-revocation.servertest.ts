import { randomUUID } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import {
  createApiKey,
  createBasicAuthHeader,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import { deleteApiKeys } from "@langfuse/shared/src/server/auth/apiKeys";
import {
  GroupId,
  OrganizationId,
  ProjectId,
  SystemRoleId,
} from "@langfuse/shared/rbac";
import { assignRole } from "@langfuse/shared/rbac/server";
import { IN_APP_AGENT_MCP_TOOL_OVERRIDE_HEADER } from "@langfuse/shared/in-app-agent";
import * as auth from "@/src/features/public-api/server/enforceAuth";
import mcpHandler from "@/src/pages/api/public/mcp";

it("rejects a revoked automation credential even when authentication is stale", async () => {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  const userId = randomUUID();
  const authSpy = vi.spyOn(auth, "enforceAuth");
  try {
    await prisma.organization.update({
      where: { id: orgId },
      data: { aiFeaturesEnabled: true },
    });
    await prisma.user.create({
      data: { id: userId, email: `${userId}@example.com` },
    });
    const membership = await createOrgMembership(prisma, {
      orgId,
      userId,
      role: "NONE",
    });
    const group = await prisma.group.create({
      data: { orgId, displayName: "Halo owners", source: "MANUAL" },
    });
    await prisma.groupMembership.create({
      data: { groupId: group.id, orgMembershipId: membership.id },
    });
    await assignRole(prisma, {
      tenantId: OrganizationId(orgId),
      ownerId: ProjectId(projectId),
      principalId: GroupId(group.id),
      roleId: SystemRoleId("VIEWER"),
      tags: [],
      expiresAt: null,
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
        createdByUserId: userId,
        name: "Test automation",
        instruction: "List datasets",
        maxDurationSeconds: 60,
        scheduleCursor: new Date(),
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
        requestedDurationSeconds: 60,
        status: "RUNNING",
      },
    });
    await prisma.inAppAgentRun.create({
      data: {
        id: runId,
        projectId,
        conversationId: runId,
        mcpApiKeyId: key.id,
        status: "RUNNING",
        leaseExpiresAt: expiresAt,
        expiresAt,
      },
    });

    await prisma.haloAutomationRun.update({
      where: { id: runId },
      data: { agentRunId: runId, agentRunProjectId: projectId },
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

    await prisma.groupMembership.deleteMany({
      where: { groupId: group.id, orgMembershipId: membership.id },
    });
    expect((await request())._getStatusCode()).toBe(403);
    await prisma.groupMembership.create({
      data: { groupId: group.id, orgMembershipId: membership.id },
    });
    expect((await request())._getStatusCode()).toBe(200);

    await deleteApiKeys(prisma, {
      projectId,
      id: key.id,
      isInAppAgentKey: true,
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
    await prisma.user.deleteMany({ where: { id: userId } });
  }
});
