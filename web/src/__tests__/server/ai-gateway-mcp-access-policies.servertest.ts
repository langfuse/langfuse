import { generateKeyPairSync, randomUUID } from "node:crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { GatewayMcpResolveService } from "@/src/features/ai-gateway/server/mcp/resolve/gatewayMcpResolveService";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const organizationIds: string[] = [];
const userIds: string[] = [];

const originalEnv = {
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  LANGFUSE_AI_GATEWAY_ENABLED: env.LANGFUSE_AI_GATEWAY_ENABLED,
  LANGFUSE_AI_GATEWAY_DEPLOYED: env.LANGFUSE_AI_GATEWAY_DEPLOYED,
  LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: env.LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY,
  LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: env.LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY,
  LANGFUSE_AI_GATEWAY_JWT_KEY_ID: env.LANGFUSE_AI_GATEWAY_JWT_KEY_ID,
  LANGFUSE_AI_GATEWAY_JWT_ISSUER: env.LANGFUSE_AI_GATEWAY_JWT_ISSUER,
  LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: env.LANGFUSE_AI_GATEWAY_JWT_AUDIENCE,
};

const signingKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
const gatewayPrivateKey = signingKeys.privateKey
  .export({ format: "pem", type: "pkcs8" })
  .toString();
const gatewayPublicKey = signingKeys.publicKey
  .export({ format: "pem", type: "spki" })
  .toString();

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

const createCaller = (params: { orgId: string; userId: string; role: Role }) =>
  appRouter.createCaller(
    createInnerTRPCContext({
      session: createSession({
        user: { id: params.userId },
        organizations: [
          {
            id: params.orgId,
            name: "MCP access policy test",
            role: params.role,
            plan: "cloud:enterprise",
          },
        ],
      }),
      headers: {},
    }),
  );

const setupOrgWithServers = async (serverNames: readonly string[]) => {
  const org = await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: "MCP access policy test",
      cloudConfig: { plan: "Enterprise" },
    },
  });
  organizationIds.push(org.id);
  const project = await prisma.project.create({
    data: {
      id: randomUUID(),
      name: "MCP access policy test project",
      orgId: org.id,
    },
  });
  await prisma.gatewayConfig.create({
    data: {
      organizationId: org.id,
      defaultIngestionProjectId: project.id,
      ingestionMode: "USAGE",
    },
  });

  const admin = await createUser("Admin");
  const adminCaller = createCaller({
    orgId: org.id,
    userId: admin.id,
    role: Role.OWNER,
  });

  for (const name of serverNames) {
    await adminCaller.aiGateway.mcp.create({
      orgId: org.id,
      name,
      url: `https://1.1.1.1/${name}`,
    });
  }

  return { orgId: org.id, admin, adminCaller };
};

describe("AI Gateway MCP access policies", () => {
  beforeEach(() => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "STAGING",
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
      LANGFUSE_AI_GATEWAY_JWT_PRIVATE_KEY: gatewayPrivateKey,
      LANGFUSE_AI_GATEWAY_JWT_PUBLIC_KEY: gatewayPublicKey,
      LANGFUSE_AI_GATEWAY_JWT_KEY_ID: "current",
      LANGFUSE_AI_GATEWAY_JWT_ISSUER: "test-issuer",
      LANGFUSE_AI_GATEWAY_JWT_AUDIENCE: "test-audience",
    });
  });

  afterEach(() => {
    Object.assign(env, originalEnv);
  });

  afterAll(async () => {
    if (organizationIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { orgId: { in: organizationIds } },
      });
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

  it("seeds a Default Everyone policy on first MCP server creation and enforces single-default uniqueness", async () => {
    const { orgId, adminCaller } = await setupOrgWithServers([
      "github",
      "linear",
    ]);

    const listed = await adminCaller.aiGateway.mcpAccessPolicies.list({
      orgId,
    });
    expect(listed.policies).toHaveLength(1);
    expect(listed.policies[0]).toMatchObject({
      name: "Default",
      patterns: ["*"],
    });
    expect(listed.defaultPolicyId).toBe(listed.policies[0]!.id);

    // Attempting to assign a second policy to Everyone (default) is rejected.
    await expect(
      adminCaller.aiGateway.mcpAccessPolicies.create({
        orgId,
        name: "Second default",
        patterns: ["github:*"],
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow(/Everyone \(default\)/);
  });

  it("replaces Everyone with specific assignments, unions matching policies, and enforces /mcp/resolve", async () => {
    const { orgId, admin, adminCaller } = await setupOrgWithServers([
      "github",
      "linear",
    ]);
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

    const [memberKey, adminKey] = await Promise.all([
      createGatewayKey(orgId, member.id),
      createGatewayKey(orgId, admin.id),
    ]);
    const memberCaller = createCaller({
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });

    // Members cannot list or create MCP access policies.
    await expect(
      memberCaller.aiGateway.mcpAccessPolicies.list({ orgId }),
    ).rejects.toThrow();
    await expect(
      memberCaller.aiGateway.mcpAccessPolicies.create({
        orgId,
        name: "Member attempt",
        patterns: ["*"],
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow();

    // Support group gets linear:* minus deletes (plus an unrelated server pattern
    // that /mcp/resolve must strip when resolving linear).
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Support agents",
      patterns: ["linear:*", "slack:list_*", "-slack:delete_*", "-*:delete_*"],
      assignments: [{ scope: "GROUP", groupId: group.id }],
    });
    // Key-specific policy unions with Support group for linear:create_issue.
    await adminCaller.aiGateway.mcpAccessPolicies.create({
      orgId,
      name: "Support writer key",
      patterns: ["linear:create_issue"],
      assignments: [{ scope: "API_KEY", apiKeyId: memberKey.id }],
    });

    const resolveService = new GatewayMcpResolveService(prisma);
    const resolveServer = (fastHashedSecretKey: string, serverName: string) =>
      resolveService.resolve({
        fastHashedSecretKey,
        serverName,
        requestBytes: 64,
      });

    // Admin (no specific policy) falls back to Default (*) -> can resolve github.
    const adminGithub = await resolveServer(
      adminKey.fastHashedSecretKey,
      "github",
    );
    expect(adminGithub.tool_policies).toEqual([
      { includes: ["*"], excludes: [] },
    ]);

    // Member in Support group has Default replaced -> github is rejected with 403 mcp_server_not_allowed.
    await expect(
      resolveServer(memberKey.fastHashedSecretKey, "github"),
    ).rejects.toMatchObject({
      status: 403,
      code: "mcp_server_not_allowed",
    });

    // Member resolving linear gets the union of both matching policies.
    const memberLinear = await resolveServer(
      memberKey.fastHashedSecretKey,
      "linear",
    );
    expect(memberLinear.tool_policies).toEqual([
      { includes: ["linear:*"], excludes: ["*:delete_*"] },
      { includes: ["linear:create_issue"], excludes: [] },
    ]);

    // Deleting the Default policy denies callers without a specific policy.
    const { defaultPolicyId } =
      await adminCaller.aiGateway.mcpAccessPolicies.list({ orgId });
    await adminCaller.aiGateway.mcpAccessPolicies.delete({
      orgId,
      target: { type: "ids", ids: [defaultPolicyId!] },
    });
    await expect(
      resolveServer(adminKey.fastHashedSecretKey, "github"),
    ).rejects.toMatchObject({
      status: 403,
      code: "mcp_server_not_allowed",
    });
  });
});
