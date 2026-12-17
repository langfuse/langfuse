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

const expectAllRejected = async (
  requests: Array<() => Promise<unknown>>,
  error: { code: string; message?: string },
) => {
  for (const request of requests) {
    await expect(request()).rejects.toMatchObject(error);
  }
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

  it("rejects cross-organization access, missing gateway scopes, and foreign rate limit or assignment IDs", async () => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined,
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });

    const orgA = await createOrganization();
    const orgB = await createOrganization();
    const orgAOwner = await createUser("Org A Owner");
    const orgAMember = await createUser("Org A Member");
    const orgAViewer = await createUser("Org A Viewer");
    const orgANone = await createUser("Org A None");
    const orgBOwner = await createUser("Org B Owner");
    const orgBMember = await createUser("Org B Member");

    await Promise.all([
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgAOwner.id,
        role: Role.OWNER,
      }),
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgAMember.id,
        role: Role.MEMBER,
      }),
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgAViewer.id,
        role: Role.VIEWER,
      }),
      createOrgMembership(prisma, {
        orgId: orgA,
        userId: orgANone.id,
        role: Role.NONE,
      }),
      createOrgMembership(prisma, {
        orgId: orgB,
        userId: orgBOwner.id,
        role: Role.OWNER,
      }),
      createOrgMembership(prisma, {
        orgId: orgB,
        userId: orgBMember.id,
        role: Role.MEMBER,
      }),
    ]);

    const [orgAGroup, orgAKey, orgBKey] = await Promise.all([
      prisma.group.create({
        data: {
          orgId: orgA,
          displayName: "Org A Engineering",
          source: "MANUAL",
        },
      }),
      createGatewayKey(orgA, orgAMember.id),
      createGatewayKey(orgB, orgBMember.id),
    ]);

    const orgAOwnerCaller = createCaller({
      orgId: orgA,
      userId: orgAOwner.id,
      role: Role.OWNER,
    });
    const orgAMemberCaller = createCaller({
      orgId: orgA,
      userId: orgAMember.id,
      role: Role.MEMBER,
    });
    const orgAViewerCaller = createCaller({
      orgId: orgA,
      userId: orgAViewer.id,
      role: Role.VIEWER,
    });
    const orgANoneCaller = createCaller({
      orgId: orgA,
      userId: orgANone.id,
      role: Role.NONE,
    });
    const orgBOwnerCaller = createCaller({
      orgId: orgB,
      userId: orgBOwner.id,
      role: Role.OWNER,
    });

    const rateLimitFields = {
      requestsPerMinute: 60,
      modelPatterns: [],
      callerScope: "per_api_key" as const,
      modelScope: "per_model" as const,
    };
    const orgARateLimit = await orgAOwnerCaller.aiGateway.rateLimits.create({
      orgId: orgA,
      name: "Org A limit",
      ...rateLimitFields,
      assignments: [{ scope: "USER", userId: orgAMember.id }],
    });
    const orgBRateLimit = await orgBOwnerCaller.aiGateway.rateLimits.create({
      orgId: orgB,
      name: "Org B limit",
      ...rateLimitFields,
      assignments: [{ scope: "USER", userId: orgBMember.id }],
    });

    const rateLimitIds = [orgARateLimit.id, orgBRateLimit.id];
    const readRateLimits = () =>
      prisma.gatewayPolicy.findMany({
        where: { id: { in: rateLimitIds }, type: "MODEL_RATE_LIMIT" },
        orderBy: { id: "asc" },
        select: {
          id: true,
          organizationId: true,
          type: true,
          name: true,
          config: true,
          updatedAt: true,
          assignments: {
            select: {
              policyType: true,
              scope: true,
              groupId: true,
              userId: true,
              apiKeyId: true,
            },
            orderBy: { scope: "asc" },
          },
        },
      });
    const rateLimitsBefore = await readRateLimits();
    const auditCountBefore = await prisma.auditLog.count({
      where: { resourceId: { in: rateLimitIds } },
    });

    type Caller = typeof orgAOwnerCaller;
    const allRequests = (caller: Caller, orgId: string, id: string) => [
      () => caller.aiGateway.rateLimits.list({ orgId }),
      () =>
        caller.aiGateway.rateLimits.create({
          orgId,
          name: "Unauthorized limit",
          ...rateLimitFields,
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.rateLimits.update({
          orgId,
          id,
          name: "Unauthorized edit",
          ...rateLimitFields,
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.rateLimits.setAssignments({
          orgId,
          target: { type: "ids", ids: [id] },
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.rateLimits.delete({
          orgId,
          target: { type: "ids", ids: [id] },
        }),
    ];

    // Organization B owner targeting Organization A's orgId is rejected across every procedure.
    await expectAllRejected(
      allRequests(orgBOwnerCaller, orgA, orgARateLimit.id),
      {
        code: "UNAUTHORIZED",
        message: "User is not a member of this organization",
      },
    );

    // Every procedure requires gateway:manage, so members, viewers, and role NONE are all rejected.
    for (const caller of [orgAMemberCaller, orgAViewerCaller, orgANoneCaller]) {
      await expectAllRejected(allRequests(caller, orgA, orgARateLimit.id), {
        code: "FORBIDDEN",
        message:
          "Forbidden, user does not have access to this resource or action",
      });
    }

    // Foreign IDs and search terms under Organization B cannot read or mutate Organization A's rate limit.
    const orgBListed = await orgBOwnerCaller.aiGateway.rateLimits.list({
      orgId: orgB,
      searchQuery: orgARateLimit.name,
    });
    expect(orgBListed.totalCount).toBe(0);
    expect(orgBListed.policies).toEqual([]);

    await expect(
      orgBOwnerCaller.aiGateway.rateLimits.update({
        orgId: orgB,
        id: orgARateLimit.id,
        name: "Cross-org edit",
        ...rateLimitFields,
        assignments: [{ scope: "API_KEY", apiKeyId: orgBKey.id }],
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Rate limit not found",
    });

    for (const target of [
      { type: "ids" as const, ids: [orgARateLimit.id] },
      { type: "matching" as const, searchQuery: orgARateLimit.name },
    ]) {
      expect(
        await orgBOwnerCaller.aiGateway.rateLimits.setAssignments({
          orgId: orgB,
          target,
          assignments: [{ scope: "API_KEY", apiKeyId: orgBKey.id }],
        }),
      ).toEqual({ updatedCount: 0 });
      expect(
        await orgBOwnerCaller.aiGateway.rateLimits.delete({
          orgId: orgB,
          target,
        }),
      ).toEqual({ deletedCount: 0 });
    }

    // Foreign group, user, and API-key assignment targets are rejected under Organization B.
    const foreignAssignments = [
      {
        assignment: { scope: "GROUP" as const, groupId: orgAGroup.id },
        message: "Selected group not found",
      },
      {
        assignment: { scope: "USER" as const, userId: orgAMember.id },
        message: "Selected organization member not found",
      },
      {
        assignment: { scope: "API_KEY" as const, apiKeyId: orgAKey.id },
        message: "Selected gateway key not found",
      },
    ];

    for (const { assignment, message } of foreignAssignments) {
      await expectAllRejected(
        [
          () =>
            orgBOwnerCaller.aiGateway.rateLimits.create({
              orgId: orgB,
              name: `Foreign ${assignment.scope}`,
              ...rateLimitFields,
              assignments: [assignment],
            }),
          () =>
            orgBOwnerCaller.aiGateway.rateLimits.update({
              orgId: orgB,
              id: orgBRateLimit.id,
              name: orgBRateLimit.name,
              ...rateLimitFields,
              assignments: [assignment],
            }),
          () =>
            orgBOwnerCaller.aiGateway.rateLimits.setAssignments({
              orgId: orgB,
              target: { type: "ids", ids: [orgBRateLimit.id] },
              assignments: [assignment],
            }),
        ],
        { code: "NOT_FOUND", message },
      );
    }

    expect(await readRateLimits()).toEqual(rateLimitsBefore);
    expect(
      await prisma.auditLog.count({
        where: { resourceId: { in: rateLimitIds } },
      }),
    ).toBe(auditCountBefore);
  });
});
