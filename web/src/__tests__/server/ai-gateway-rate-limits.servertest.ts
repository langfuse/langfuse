import { randomUUID } from "crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GatewayProviderService } from "@/src/features/ai-gateway/server/provider/connection/gatewayProviderService";
import { GatewayResolveCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GatewayResolveService } from "@/src/features/ai-gateway/server/resolve/resolveService";
import { GatewayResolveResponseSchema } from "@/src/features/ai-gateway/server/provider/registry";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const organizationIds: string[] = [];
const userIds: string[] = [];

const originalEnv = {
  NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  LANGFUSE_AI_GATEWAY_ENABLED: env.LANGFUSE_AI_GATEWAY_ENABLED,
  LANGFUSE_AI_GATEWAY_DEPLOYED: env.LANGFUSE_AI_GATEWAY_DEPLOYED,
};

const createOrganization = async () => {
  const organization = await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: "Rate limit policy test",
      cloudConfig: { plan: "Enterprise" },
    },
  });
  organizationIds.push(organization.id);
  return organization.id;
};

const createUser = async (name: string) => {
  const user = await prisma.user.create({
    data: {
      email: `rate-limit-${randomUUID()}@example.com`,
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
  plan?: "oss" | "cloud:pro" | "cloud:team" | "cloud:enterprise";
}) => {
  const session = createSession({
    user: { id: params.userId },
    organizations: [
      {
        id: params.orgId,
        name: "Rate limit policy test",
        role: params.role,
        plan: params.plan ?? "cloud:enterprise",
      },
    ],
  });
  return appRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
};

describe("AI Gateway rate limits", () => {
  afterEach(() => {
    Object.assign(env, originalEnv);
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

  it("enforces admin RBAC, supports multiple Everyone rules, rewrites patterns on connection rename, and resolves all matching rules in NONE mode", async () => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });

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
        displayName: "Engineering",
        source: "MANUAL",
        members: {
          create: { orgMembershipId: memberMembership.id },
        },
      },
    });
    const otherGroup = await prisma.group.create({
      data: {
        orgId,
        displayName: "Platform",
        source: "MANUAL",
        members: {
          create: { orgMembershipId: memberMembership.id },
        },
      },
    });

    await prisma.gatewayConfig.create({
      data: { organizationId: orgId, ingestionMode: "NONE" },
    });

    const providerService = new GatewayProviderService(prisma, async () => ({
      modelListingDenied: false,
    }));
    const adminSession = {
      ...createSession({
        user: { id: admin.id },
        organizations: [
          { id: orgId, name: "Rate limit policy test", role: Role.OWNER },
        ],
      }),
      orgId,
    };
    const connection = await providerService.create({
      organizationId: orgId,
      name: "openai-old",
      provider: "OPENAI",
      credential: "sk-test-credential",
      session: adminSession,
    });
    await prisma.gatewayPolicy.updateMany({
      where: { organizationId: orgId, type: "MODEL_ACCESS" },
      data: {
        config: {
          modelPatterns: ["*"],
          onlyPricedModels: false,
          allowFastMode: true,
          maxReasoningLevel: null,
        },
      },
    });

    const memberKey = await createGatewayKey(orgId, member.id);

    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const memberCaller = createCaller({
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });

    // Org members cannot list or create rate limits.
    await expect(
      memberCaller.aiGateway.rateLimits.list({ orgId }),
    ).rejects.toThrow();

    // Multiple rules can apply to Everyone (default).
    const defaultPerKey = await adminCaller.aiGateway.rateLimits.create({
      orgId,
      name: "Default per key",
      requestsPerMinute: 120,
      modelPatterns: [],
      callerScope: "per_api_key",
      modelScope: "per_model",
      assignments: [{ scope: "ORGANIZATION" }],
    });
    const connCap = await adminCaller.aiGateway.rateLimits.create({
      orgId,
      name: "OpenAI ceiling",
      requestsPerMinute: 500,
      modelPatterns: ["openai-old:*"],
      callerScope: "shared",
      modelScope: "per_connection",
      assignments: [{ scope: "ORGANIZATION" }],
    });
    const engPool = await adminCaller.aiGateway.rateLimits.create({
      orgId,
      name: "Engineering pool",
      requestsPerMinute: 60,
      modelPatterns: [],
      callerScope: "per_group",
      modelScope: "shared",
      assignments: [{ scope: "GROUP", groupId: group.id }],
    });

    // Duplicate name is rejected.
    await expect(
      adminCaller.aiGateway.rateLimits.create({
        orgId,
        name: "Default per key",
        requestsPerMinute: 60,
        modelPatterns: [],
        callerScope: "per_api_key",
        modelScope: "per_model",
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow(/already exists/i);

    // Renaming the connection rewrites its prefix in rate limit model patterns.
    await providerService.update({
      organizationId: orgId,
      id: connection.id,
      name: "openai-new",
      session: adminSession,
    });

    const listed = await adminCaller.aiGateway.rateLimits.list({ orgId });
    expect(listed.totalCount).toBe(3);
    expect(
      listed.policies.find((policy) => policy.id === connCap.id)?.modelPatterns,
    ).toEqual(["openai-new:*"]);

    // Resolve returns all 3 matching counters in NONE ingestion mode, with
    // `engPool` scoped only to `group.id` (not `otherGroup.id`).
    const authenticator = new GatewayApiKeyAuthenticator(prisma, {
      resolveCache: new GatewayResolveCache(null),
    });
    const authContext = await authenticator.authenticateRequest({
      fastHashedSecretKey: memberKey.fastHashedSecretKey,
      apiFormat: "openai.responses",
      model: "openai-new:gpt-4o",
    });
    const resolveService = new GatewayResolveService();
    const resolved = GatewayResolveResponseSchema.parse(
      await resolveService.resolve({
        context: authContext,
        apiFormat: "openai.responses",
        pricing: Promise.resolve(null),
        resolveVersion: 2,
      }),
    );

    expect(resolved.ingestion_mode).toBe("none");
    expect(resolved.spend_limits).toEqual([]);
    expect(resolved.rate_limits).toEqual([
      {
        key: `${defaultPerKey.id}:key:${memberKey.id}:model:${connection.id}:gpt-4o:requests:minute`,
        policy_id: defaultPerKey.id,
        name: "Default per key",
        metric: "requests",
        window: "minute",
        limit: 120,
      },
      {
        key: `${engPool.id}:group:${group.id}:all:requests:minute`,
        policy_id: engPool.id,
        name: "Engineering pool",
        metric: "requests",
        window: "minute",
        limit: 60,
      },
      {
        key: `${connCap.id}:shared:conn:${connection.id}:requests:minute`,
        policy_id: connCap.id,
        name: "OpenAI ceiling",
        metric: "requests",
        window: "minute",
        limit: 500,
      },
    ]);
    expect(
      resolved.rate_limits.some((limit) => limit.key.includes(otherGroup.id)),
    ).toBe(false);

    // Stored in unified gateway_policies with limits array in config JSONB.
    const storedPolicy = await prisma.gatewayPolicy.findUniqueOrThrow({
      where: { id: defaultPerKey.id },
      include: { assignments: true },
    });
    expect(storedPolicy.type).toBe("MODEL_RATE_LIMIT");
    expect(storedPolicy.config).toEqual({
      limits: [{ metric: "requests", window: "minute", value: 120 }],
      modelPatterns: [],
      callerScope: "per_api_key",
      modelScope: "per_model",
    });
    expect(storedPolicy.assignments).toHaveLength(1);
    expect(storedPolicy.assignments[0]?.policyType).toBe("MODEL_RATE_LIMIT");

    // Update and delete round-trip.
    const updated = await adminCaller.aiGateway.rateLimits.update({
      orgId,
      id: defaultPerKey.id,
      name: "Default per key",
      requestsPerMinute: 240,
      modelPatterns: [],
      callerScope: "per_api_key",
      modelScope: "per_model",
      expectedUpdatedAt: defaultPerKey.updatedAt,
      assignments: [{ scope: "ORGANIZATION" }],
    });
    expect(updated.requestsPerMinute).toBe(240);

    const deleted = await adminCaller.aiGateway.rateLimits.delete({
      orgId,
      target: { type: "ids", ids: [defaultPerKey.id, connCap.id, engPool.id] },
    });
    expect(deleted.deletedCount).toBe(3);
  });
});
