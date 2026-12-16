import { randomUUID } from "crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { GatewayMcpResolveService } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveService";
import { GatewayMcpServerService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerService";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const organizationIds: string[] = [];
const userIds: string[] = [];

const originalEnv = {
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  LANGFUSE_AI_GATEWAY_ENABLED: env.LANGFUSE_AI_GATEWAY_ENABLED,
  LANGFUSE_AI_GATEWAY_DEPLOYED: env.LANGFUSE_AI_GATEWAY_DEPLOYED,
};

const createOrganization = async (
  cloudConfig: { plan: string } | undefined = { plan: "Enterprise" },
) => {
  const organization = await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: "MCP access policy test",
      ...(cloudConfig ? { cloudConfig } : {}),
    },
  });
  organizationIds.push(organization.id);
  await prisma.gatewayConfig.create({
    data: {
      organizationId: organization.id,
      ingestionMode: "NONE",
    },
  });
  return organization.id;
};

const createUser = async (name: string) => {
  const user = await prisma.user.create({
    data: {
      email: `mcp-access-${randomUUID()}@example.com`,
      name,
    },
  });
  userIds.push(user.id);
  return user;
};

const createGatewayKey = async (orgId: string, userId: string | null) => {
  const created = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope: userId ? UserId(userId) : OrganizationId(orgId),
    role: SystemRoleId("AI_GATEWAY_INFERENCE"),
    createdBy: "system",
  });
  await prisma.gatewayApiKeyAssociation.create({
    data: { apiKeyId: created.id },
  });
  const stored = await prisma.apiKey.findUniqueOrThrow({
    where: { id: created.id },
    select: { id: true, fastHashedSecretKey: true },
  });
  return {
    id: stored.id,
    fastHashedSecretKey: stored.fastHashedSecretKey!,
  };
};

const createCaller = (params: {
  orgId: string;
  userId: string;
  role: Role;
  entitlements?: string[];
}) => {
  const session = createSession({
    user: { id: params.userId },
    organizations: [
      {
        id: params.orgId,
        name: "MCP access policy test",
        role: params.role,
        ...(params.entitlements
          ? { entitlements: params.entitlements as never }
          : {}),
      },
    ],
  });
  return appRouter.createCaller(
    createInnerTRPCContext({
      session,
      headers: {},
    }),
  );
};

describe("AI Gateway MCP access policies", () => {
  afterEach(() => {
    const mutableEnv = env as Record<string, unknown>;
    Object.assign(mutableEnv, originalEnv);
  });

  afterAll(async () => {
    if (organizationIds.length > 0) {
      await prisma.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
    }
    if (userIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
  });

  const enableGatewayMcpEnv = () => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "STAGING",
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });
  };

  it("seeds a Default Everyone policy on first MCP server creation and enforces single-default uniqueness", async () => {
    enableGatewayMcpEnv();
    const orgId = await createOrganization();
    const admin = await createUser("Admin");
    const adminSession = {
      ...createSession({
        user: { id: admin.id },
        organizations: [{ id: orgId, name: "Test", role: Role.OWNER }],
      }),
      orgId,
    };

    const serverService = new GatewayMcpServerService(prisma);
    await serverService.create({
      organizationId: orgId,
      name: "github",
      url: "https://1.1.1.1/mcp",
      session: adminSession,
    });
    await serverService.create({
      organizationId: orgId,
      name: "linear",
      url: "https://1.1.1.1/linear",
      session: adminSession,
    });

    const caller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      entitlements: [GATEWAY_GROUPS_ENTITLEMENT],
    });

    const listed = await caller.aiGateway.mcpAccessPolicies.list({ orgId });
    expect(listed.policies).toHaveLength(1);
    expect(listed.policies[0]).toMatchObject({
      name: "Default",
      patterns: ["*"],
      readOnlyOnly: false,
    });
    expect(listed.defaultPolicyId).toBe(listed.policies[0]!.id);

    // Attempting to assign a second policy to Everyone (default) is rejected.
    await expect(
      caller.aiGateway.mcpAccessPolicies.create({
        orgId,
        name: "Second default",
        patterns: ["github:*"],
        readOnlyOnly: true,
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow(/Everyone \(default\)/);
  });

  it("replaces Everyone with specific assignments, unions matching policies, and enforces /mcp/resolve", async () => {
    enableGatewayMcpEnv();
    const orgId = await createOrganization();
    const admin = await createUser("Admin");
    const member = await createUser("Member");
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const memberMembership = await createOrgMembership(prisma, {
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });

    const group = await prisma.group.create({
      data: {
        orgId,
        displayName: "Support",
        source: "MANUAL",
        members: { create: { orgMembershipId: memberMembership.id } },
      },
    });

    const memberKey = await createGatewayKey(orgId, member.id);
    const otherKey = await createGatewayKey(orgId, admin.id);

    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      entitlements: [GATEWAY_GROUPS_ENTITLEMENT],
    });
    const memberCaller = createCaller({
      orgId,
      userId: member.id,
      role: Role.MEMBER,
      entitlements: [GATEWAY_GROUPS_ENTITLEMENT],
    });

    // Members cannot create MCP access policies or list the admin catalog.
    await expect(
      memberCaller.aiGateway.mcpAccessPolicies.create({
        orgId,
        name: "Member attempt",
        patterns: ["*"],
        readOnlyOnly: false,
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow();

    const adminSession = {
      ...createSession({
        user: { id: admin.id },
        organizations: [{ id: orgId, name: "Test", role: Role.OWNER }],
      }),
      orgId,
    };
    const serverService = new GatewayMcpServerService(prisma);
    await serverService.create({
      organizationId: orgId,
      name: "github",
      url: "https://1.1.1.1/github",
      session: adminSession,
    });
    await serverService.create({
      organizationId: orgId,
      name: "linear",
      url: "https://1.1.1.1/linear",
      session: adminSession,
    });

    // Support group gets read-only linear:* (replaces Default Everyone=*).
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Support agents",
      patterns: ["linear:*", "-*:delete_*"],
      readOnlyOnly: true,
      assignments: [{ scope: "GROUP", groupId: group.id }],
    });
    // Key-specific policy unions with Support group for linear:create_issue.
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Support writer key",
      patterns: ["linear:create_issue"],
      readOnlyOnly: false,
      assignments: [{ scope: "API_KEY", apiKeyId: memberKey.id }],
    });

    const resolveService = new GatewayMcpResolveService(prisma);

    // Admin (no specific policy) falls back to Default (*) -> can resolve github.
    const adminGithub = await resolveService.resolve({
      fastHashedSecretKey: otherKey.fastHashedSecretKey,
      serverName: "github",
      requestBytes: 64,
    });
    expect(adminGithub.tool_policies).toEqual([
      { patterns: ["*"], read_only_only: false },
    ]);

    // Member in Support group has Default replaced -> github is rejected with 403 mcp_server_not_allowed.
    await expect(
      resolveService.resolve({
        fastHashedSecretKey: memberKey.fastHashedSecretKey,
        serverName: "github",
        requestBytes: 64,
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "mcp_server_not_allowed",
    });

    // Member resolving linear gets the union of both matching policies.
    const memberLinear = await resolveService.resolve({
      fastHashedSecretKey: memberKey.fastHashedSecretKey,
      serverName: "linear",
      requestBytes: 64,
    });
    expect(memberLinear.tool_policies).toEqual([
      { patterns: ["linear:*", "-*:delete_*"], read_only_only: true },
      { patterns: ["linear:create_issue"], read_only_only: false },
    ]);

    // Deleting the Default policy denies callers without a specific policy.
    const listBeforeDelete = await adminCaller.aiGateway.mcpAccessPolicies.list(
      { orgId },
    );
    await adminCaller.aiGateway.mcpAccessPolicies.delete({
      orgId,
      target: { type: "ids", ids: [listBeforeDelete.defaultPolicyId!] },
    });
    await expect(
      resolveService.resolve({
        fastHashedSecretKey: otherKey.fastHashedSecretKey,
        serverName: "github",
        requestBytes: 64,
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "mcp_server_not_allowed",
    });
  });
});
