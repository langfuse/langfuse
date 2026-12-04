import { randomUUID } from "crypto";
import { prisma, Role } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { GatewayApiKeyAuthenticator } from "@/src/features/ai-gateway/server/auth/gatewayApiKeyAuthenticator";
import { GatewayProviderService } from "@/src/features/ai-gateway/server/provider/connection/gatewayProviderService";
import { GatewayResolveCache } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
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
      name: "Model access policy test",
      ...(cloudConfig ? { cloudConfig } : {}),
    },
  });
  organizationIds.push(organization.id);
  return organization.id;
};

const createUser = async (name: string) => {
  const user = await prisma.user.create({
    data: {
      email: `model-access-${randomUUID()}@example.com`,
      name,
    },
  });
  userIds.push(user.id);
  return user;
};

const createGatewayKey = async (
  orgId: string,
  userId: string | null,
  options?: { allowedModels?: string[] | null; name?: string },
) => {
  const created = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope: userId ? UserId(userId) : OrganizationId(orgId),
    role: SystemRoleId("AI_GATEWAY_INFERENCE"),
    createdBy: "system",
    name: options?.name,
  });
  await prisma.gatewayApiKeyAssociation.create({
    data: {
      apiKeyId: created.id,
      ...(options?.allowedModels !== undefined && options.allowedModels !== null
        ? { allowedModels: options.allowedModels }
        : {}),
    },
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

const createAdminSession = (orgId: string, userId: string) => ({
  ...createSession({
    user: { id: userId },
    organizations: [
      { id: orgId, name: "Model access policy test", role: Role.OWNER },
    ],
  }),
  orgId,
});

const createOpenAiConnection = (
  orgId: string,
  adminUserId: string,
  name = "openai-prod",
) =>
  new GatewayProviderService(prisma, async () => ({
    modelListingDenied: false,
  })).create({
    organizationId: orgId,
    name,
    provider: "OPENAI",
    credential: "sk-test-credential",
    session: createAdminSession(orgId, adminUserId),
  });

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
        name: "Model access policy test",
        role: params.role,
        ...(params.plan ? { plan: params.plan } : {}),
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

describe("AI Gateway model access policies", () => {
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

  it("seeds a deletable Default (Everyone) policy on the first connection, supports narrowing/expanding policies, per-key narrowing, and fail-closed group delete", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });

    const orgId = await createOrganization();
    const admin = await createUser("Admin");
    const intern = await createUser("Intern");
    const alice = await createUser("Alice");
    const bob = await createUser("Bob");
    const carol = await createUser("Carol");

    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const internMembership = await createOrgMembership(prisma, {
      orgId,
      userId: intern.id,
      role: Role.MEMBER,
    });
    const aliceMembership = await createOrgMembership(prisma, {
      orgId,
      userId: alice.id,
      role: Role.MEMBER,
    });
    await createOrgMembership(prisma, {
      orgId,
      userId: bob.id,
      role: Role.MEMBER,
    });
    await createOrgMembership(prisma, {
      orgId,
      userId: carol.id,
      role: Role.MEMBER,
    });

    const internsGroup = await prisma.group.create({
      data: {
        orgId,
        displayName: "Interns",
        source: "MANUAL",
        members: { create: { orgMembershipId: internMembership.id } },
      },
    });
    const engGroup = await prisma.group.create({
      data: {
        orgId,
        displayName: "Engineering",
        source: "MANUAL",
        members: { create: { orgMembershipId: aliceMembership.id } },
      },
    });

    // Creating the first connection automatically seeds the Default (Everyone = `*`) policy.
    await createOpenAiConnection(orgId, admin.id, "openai-prod");
    const internKey = await createGatewayKey(orgId, intern.id);
    const aliceKey = await createGatewayKey(orgId, alice.id);
    const aliceRestrictedKey = await createGatewayKey(orgId, alice.id, {
      allowedModels: ["-*o3*"],
    });
    const bobKey = await createGatewayKey(orgId, bob.id);
    const carolKey = await createGatewayKey(orgId, carol.id);
    const serviceKey = await createGatewayKey(orgId, null, {
      name: "prod-eval-key",
    });

    const authenticator = new GatewayApiKeyAuthenticator(prisma, {
      resolveCache: new GatewayResolveCache(null),
    });
    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });

    const seeded = await adminCaller.aiGateway.modelAccessPolicies.list({
      orgId,
    });
    expect(seeded.policies).toHaveLength(1);
    const defaultPolicy = seeded.policies[0]!;
    expect(defaultPolicy).toMatchObject({
      name: "Default",
      allowedModels: ["*"],
      onlyPricedModels: true,
      assignments: [expect.objectContaining({ scope: "ORGANIZATION" })],
    });
    // Allow unpriced synthetic test model names (`o3-pro`) on Default for this access test.
    await adminCaller.aiGateway.modelAccessPolicies.update({
      orgId,
      id: defaultPolicy.id,
      name: defaultPolicy.name,
      allowedModels: ["*"],
      onlyPricedModels: false,
      assignments: [{ scope: "ORGANIZATION" }],
    });

    // 1. Default = `*`: narrowing `Interns` overrides Default in one step.
    await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Interns only",
      allowedModels: ["openai-prod:gpt-4o-mini"],
      assignments: [{ scope: "GROUP", groupId: internsGroup.id }],
    });

    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: internKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:gpt-4o-mini",
      }),
    ).resolves.toMatchObject({ providerModel: "gpt-4o-mini" });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: internKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:o3-pro",
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: carolKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:o3-pro",
      }),
    ).resolves.toMatchObject({ providerModel: "o3-pro" });

    // 2. Narrow Default to `gpt-4o-mini`; grant Frontier to Engineering, Bob, and serviceKey.
    await adminCaller.aiGateway.modelAccessPolicies.update({
      orgId,
      id: defaultPolicy.id,
      name: defaultPolicy.name,
      allowedModels: ["openai-prod:gpt-4o-mini"],
      assignments: [{ scope: "ORGANIZATION" }],
    });
    await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Frontier models",
      allowedModels: ["openai-prod:gpt-4o-mini", "openai-prod:o3*"],
      assignments: [
        { scope: "GROUP", groupId: engGroup.id },
        { scope: "USER", userId: bob.id },
        { scope: "API_KEY", apiKeyId: serviceKey.id },
      ],
    });

    // Carol falls back to Everyone (gpt-4o-mini allowed, o3-pro denied).
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: carolKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:gpt-4o-mini",
      }),
    ).resolves.toMatchObject({ providerModel: "gpt-4o-mini" });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: carolKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:o3-pro",
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");

    // Alice (group), Bob (user), and serviceKey (API key) can call `o3-pro`.
    for (const key of [aliceKey, bobKey, serviceKey]) {
      await expect(
        authenticator.authenticateRequest({
          fastHashedSecretKey: key.fastHashedSecretKey,
          apiFormat: "openai.responses",
          model: "openai-prod:o3-pro",
        }),
      ).resolves.toMatchObject({ providerModel: "o3-pro" });
    }

    // Per-key narrowing still blocks Alice's restricted key.
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: aliceRestrictedKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:o3-pro",
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");

    // Deleting the group cascades its assignment so Alice falls back to Everyone (`o3-pro` denied).
    await prisma.group.delete({ where: { id: engGroup.id } });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: aliceKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:o3-pro",
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");
  });

  it("allows deleting the Default (Everyone) policy for strict allow-list mode and rewrites connection names on rename", async () => {
    Object.assign(env, {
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
    await createOrgMembership(prisma, {
      orgId,
      userId: member.id,
      role: Role.MEMBER,
    });

    const conn = await createOpenAiConnection(orgId, admin.id, "openai-old");
    const memberKey = await createGatewayKey(orgId, member.id);
    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });

    // Seeded Default is the sole Everyone (default) policy; a second one is rejected.
    const seeded = await adminCaller.aiGateway.modelAccessPolicies.list({
      orgId,
    });
    expect(seeded.defaultPolicyId).toBe(seeded.policies[0]!.id);
    await expect(
      adminCaller.aiGateway.modelAccessPolicies.create({
        orgId,
        name: "Second default",
        allowedModels: ["*"],
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow("Another policy already applies to Everyone (default)");

    // Delete the seeded Default policy -> strict allow-list mode (nobody has access).
    await adminCaller.aiGateway.modelAccessPolicies.delete({
      orgId,
      target: { type: "ids", ids: [seeded.policies[0]!.id] },
    });

    // Adding a second connection must NOT recreate the deleted Default policy.
    await createOpenAiConnection(orgId, admin.id, "openai-second");
    const afterSecondConn =
      await adminCaller.aiGateway.modelAccessPolicies.list({ orgId });
    expect(afterSecondConn.policies).toHaveLength(0);
    expect(afterSecondConn.defaultPolicyId).toBeNull();

    const authenticator = new GatewayApiKeyAuthenticator(prisma, {
      resolveCache: new GatewayResolveCache(null),
    });

    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: memberKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-old:gpt-4o-mini",
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");

    const basicPolicy = await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Basic",
      allowedModels: ["openai-old:gpt-4o*"],
      assignments: [{ scope: "USER", userId: member.id }],
    });

    await new GatewayProviderService(prisma, async () => ({
      modelListingDenied: false,
    })).update({
      organizationId: orgId,
      id: conn.id,
      name: "openai-new",
      session: createAdminSession(orgId, admin.id),
    });

    // Connection rename must bump updatedAt so dialogs opened before the rename fail on save.
    await expect(
      adminCaller.aiGateway.modelAccessPolicies.update({
        orgId,
        id: basicPolicy.id,
        name: "Basic",
        allowedModels: ["openai-old:gpt-4o*"],
        expectedUpdatedAt: basicPolicy.updatedAt,
        assignments: [{ scope: "USER", userId: member.id }],
      }),
    ).rejects.toThrow(
      "This policy changed while the dialog was open. Reload and try again.",
    );

    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: memberKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-new:gpt-4o-mini",
      }),
    ).resolves.toMatchObject({ providerModel: "gpt-4o-mini" });

    // A new default policy can be created once none exists, and stale updates are rejected.
    const restoredDefault =
      await adminCaller.aiGateway.modelAccessPolicies.create({
        orgId,
        name: "Baseline",
        allowedModels: ["openai-new:gpt-4o-mini"],
        assignments: [{ scope: "ORGANIZATION" }],
      });
    await adminCaller.aiGateway.modelAccessPolicies.update({
      orgId,
      id: restoredDefault.id,
      name: "Baseline",
      allowedModels: ["openai-new:gpt-4o*"],
      expectedUpdatedAt: restoredDefault.updatedAt,
      assignments: [{ scope: "ORGANIZATION" }],
    });
    await expect(
      adminCaller.aiGateway.modelAccessPolicies.update({
        orgId,
        id: restoredDefault.id,
        name: "Baseline",
        allowedModels: ["*"],
        expectedUpdatedAt: restoredDefault.updatedAt,
        assignments: [{ scope: "ORGANIZATION" }],
      }),
    ).rejects.toThrow(
      "This policy changed while the dialog was open. Reload and try again.",
    );
    const afterRestore = await adminCaller.aiGateway.modelAccessPolicies.list({
      orgId,
    });
    expect(afterRestore.defaultPolicyId).toBe(restoredDefault.id);
    expect(restoredDefault.assignments).toEqual([
      expect.objectContaining({
        scope: "ORGANIZATION",
        label: "Everyone (default)",
      }),
    ]);
  });

  it("blocks GROUP policy assignments without the groups entitlement", async () => {
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "EU",
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });
    const orgId = await createOrganization();
    const admin = await createUser("Admin");
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const group = await prisma.group.create({
      data: { orgId, displayName: "Eng", source: "MANUAL" },
    });

    const proCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      plan: "cloud:pro",
    });
    const existingPolicy = await proCaller.aiGateway.modelAccessPolicies.create(
      {
        orgId,
        name: "Pro user policy",
        allowedModels: ["openai:gpt-4o"],
        assignments: [{ scope: "USER", userId: admin.id }],
      },
    );

    const groupAssignments = [{ scope: "GROUP" as const, groupId: group.id }];
    await expectAllRejected(
      [
        () =>
          proCaller.aiGateway.modelAccessPolicies.create({
            orgId,
            name: "Pro group policy",
            allowedModels: ["openai:gpt-4o"],
            assignments: groupAssignments,
          }),
        () =>
          proCaller.aiGateway.modelAccessPolicies.update({
            orgId,
            id: existingPolicy.id,
            name: existingPolicy.name,
            allowedModels: ["openai:gpt-4o"],
            assignments: groupAssignments,
          }),
        () =>
          proCaller.aiGateway.modelAccessPolicies.setAssignments({
            orgId,
            target: { type: "ids", ids: [existingPolicy.id] },
            assignments: groupAssignments,
          }),
      ],
      {
        code: "FORBIDDEN",
        message: `Unauthorized, user does not have access to entitlement: ${GATEWAY_GROUPS_ENTITLEMENT}`,
      },
    );
  });

  it("rejects cross-organization access, missing gateway scopes, and foreign policy or assignment IDs", async () => {
    Object.assign(env, {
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
      createGatewayKey(orgA, orgAMember.id, { name: "org-a-key" }),
      createGatewayKey(orgB, orgBMember.id, { name: "org-b-key" }),
    ]);

    const orgAOwnerCaller = createCaller({
      orgId: orgA,
      userId: orgAOwner.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });
    const orgAMemberCaller = createCaller({
      orgId: orgA,
      userId: orgAMember.id,
      role: Role.MEMBER,
      plan: "cloud:enterprise",
    });
    const orgAViewerCaller = createCaller({
      orgId: orgA,
      userId: orgAViewer.id,
      role: Role.VIEWER,
      plan: "cloud:enterprise",
    });
    const orgANoneCaller = createCaller({
      orgId: orgA,
      userId: orgANone.id,
      role: Role.NONE,
      plan: "cloud:enterprise",
    });
    const orgBOwnerCaller = createCaller({
      orgId: orgB,
      userId: orgBOwner.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });

    const orgAPolicy =
      await orgAOwnerCaller.aiGateway.modelAccessPolicies.create({
        orgId: orgA,
        name: "Org A restricted",
        allowedModels: ["openai-a:gpt-4o-mini"],
        assignments: [{ scope: "USER", userId: orgAMember.id }],
      });
    const orgBPolicy =
      await orgBOwnerCaller.aiGateway.modelAccessPolicies.create({
        orgId: orgB,
        name: "Org B restricted",
        allowedModels: ["openai-b:gpt-4o-mini"],
        assignments: [{ scope: "USER", userId: orgBMember.id }],
      });

    const policyIds = [orgAPolicy.id, orgBPolicy.id];
    const readPolicies = () =>
      prisma.gatewayModelAccessPolicy.findMany({
        where: { id: { in: policyIds } },
        orderBy: { id: "asc" },
        select: {
          id: true,
          organizationId: true,
          name: true,
          allowedModels: true,
          onlyPricedModels: true,
          assignments: {
            select: {
              scope: true,
              groupId: true,
              userId: true,
              apiKeyId: true,
            },
            orderBy: { scope: "asc" },
          },
        },
      });
    const policiesBefore = await readPolicies();
    const auditCountBefore = await prisma.auditLog.count({
      where: { resourceId: { in: policyIds } },
    });

    type Caller = typeof orgAOwnerCaller;
    const readRequests = (caller: Caller, orgId: string) => [
      () => caller.aiGateway.modelAccessPolicies.list({ orgId }),
      () => caller.aiGateway.modelAccessPolicies.listMatching({ orgId }),
      () =>
        caller.aiGateway.modelAccessPolicies.getEffectiveForViewer({ orgId }),
      () =>
        caller.aiGateway.modelAccessPolicies.getPricedModels({
          orgId,
          models: ["gpt-4o-mini"],
        }),
    ];
    const adminRequests = (caller: Caller, orgId: string, policyId: string) => [
      () => caller.aiGateway.modelAccessPolicies.getOrgEffective({ orgId }),
      () =>
        caller.aiGateway.modelAccessPolicies.create({
          orgId,
          name: "Unauthorized policy",
          allowedModels: ["*"],
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.modelAccessPolicies.update({
          orgId,
          id: policyId,
          name: "Unauthorized edit",
          allowedModels: ["*"],
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.modelAccessPolicies.setAssignments({
          orgId,
          target: { type: "ids", ids: [policyId] },
          assignments: [{ scope: "ORGANIZATION" }],
        }),
      () =>
        caller.aiGateway.modelAccessPolicies.delete({
          orgId,
          target: { type: "ids", ids: [policyId] },
        }),
    ];

    // Organization B owner targeting Organization A's orgId is rejected across every read and mutation.
    await expectAllRejected(
      [
        ...readRequests(orgBOwnerCaller, orgA),
        ...adminRequests(orgBOwnerCaller, orgA, orgAPolicy.id),
      ],
      {
        code: "UNAUTHORIZED",
        message: "User is not a member of this organization",
      },
    );

    const missingScope = {
      code: "FORBIDDEN",
      message:
        "Forbidden, user does not have access to this resource or action",
    };

    // Caller without gateway:read is rejected from all read procedures.
    await expectAllRejected(
      [
        ...readRequests(orgANoneCaller, orgA),
        () =>
          orgANoneCaller.aiGateway.modelAccessPolicies.getOrgEffective({
            orgId: orgA,
          }),
      ],
      missingScope,
    );

    // Callers without gateway:manage are rejected from org-effective reads and all mutations.
    for (const caller of [orgAMemberCaller, orgAViewerCaller]) {
      await expectAllRejected(
        adminRequests(caller, orgA, orgAPolicy.id),
        missingScope,
      );
    }

    // Foreign policy IDs and search terms under Organization B cannot read or mutate Organization A's policy.
    expect(
      await orgBOwnerCaller.aiGateway.modelAccessPolicies.listMatching({
        orgId: orgB,
        searchQuery: orgAPolicy.name,
      }),
    ).toEqual([]);

    await expect(
      orgBOwnerCaller.aiGateway.modelAccessPolicies.update({
        orgId: orgB,
        id: orgAPolicy.id,
        name: "Cross-org edit",
        allowedModels: ["*"],
        assignments: [{ scope: "API_KEY", apiKeyId: orgBKey.id }],
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Model access policy not found",
    });

    expect(
      await orgBOwnerCaller.aiGateway.modelAccessPolicies.setAssignments({
        orgId: orgB,
        target: { type: "ids", ids: [orgAPolicy.id] },
        assignments: [{ scope: "API_KEY", apiKeyId: orgBKey.id }],
      }),
    ).toEqual({ updatedCount: 0 });

    expect(
      await orgBOwnerCaller.aiGateway.modelAccessPolicies.setAssignments({
        orgId: orgB,
        target: { type: "matching", searchQuery: orgAPolicy.name },
        assignments: [{ scope: "API_KEY", apiKeyId: orgBKey.id }],
      }),
    ).toEqual({ updatedCount: 0 });

    expect(
      await orgBOwnerCaller.aiGateway.modelAccessPolicies.delete({
        orgId: orgB,
        target: { type: "ids", ids: [orgAPolicy.id] },
      }),
    ).toEqual({ deletedCount: 0 });

    expect(
      await orgBOwnerCaller.aiGateway.modelAccessPolicies.delete({
        orgId: orgB,
        target: { type: "matching", searchQuery: orgAPolicy.name },
      }),
    ).toEqual({ deletedCount: 0 });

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
            orgBOwnerCaller.aiGateway.modelAccessPolicies.create({
              orgId: orgB,
              name: `Foreign ${assignment.scope}`,
              allowedModels: ["*"],
              assignments: [assignment],
            }),
          () =>
            orgBOwnerCaller.aiGateway.modelAccessPolicies.update({
              orgId: orgB,
              id: orgBPolicy.id,
              name: orgBPolicy.name,
              allowedModels: ["*"],
              assignments: [assignment],
            }),
          () =>
            orgBOwnerCaller.aiGateway.modelAccessPolicies.setAssignments({
              orgId: orgB,
              target: { type: "ids", ids: [orgBPolicy.id] },
              assignments: [assignment],
            }),
        ],
        { code: "NOT_FOUND", message },
      );
    }

    expect(await readPolicies()).toEqual(policiesBefore);
    expect(
      await prisma.auditLog.count({
        where: { resourceId: { in: policyIds } },
      }),
    ).toBe(auditCountBefore);
  });

  it("enforces onlyPricedModels on Default while allowing unpriced models on custom policies with onlyPricedModels=false, and does not mutate existing policies when new connections are added", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });

    const orgId = await createOrganization();
    const admin = await createUser("Admin");
    const engUser = await createUser("Eng");
    const defaultUser = await createUser("DefaultUser");
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    const engMembership = await createOrgMembership(prisma, {
      orgId,
      userId: engUser.id,
      role: Role.MEMBER,
    });
    await createOrgMembership(prisma, {
      orgId,
      userId: defaultUser.id,
      role: Role.MEMBER,
    });
    const engGroup = await prisma.group.create({
      data: {
        orgId,
        displayName: "Engineering",
        source: "MANUAL",
        members: { create: { orgMembershipId: engMembership.id } },
      },
    });

    await createOpenAiConnection(orgId, admin.id, "openai-a");
    const pricedModelId = randomUUID();
    await prisma.model.create({
      data: {
        id: pricedModelId,
        scope: "ORGANIZATION",
        organizationId: orgId,
        modelName: "gpt-4o-mini",
        matchPattern: "^gpt-4o-mini$",
        unit: "TOKENS",
        pricingTiers: {
          create: {
            name: "Standard",
            isDefault: true,
            priority: 0,
            conditions: [],
            prices: {
              create: {
                modelId: pricedModelId,
                usageType: "input",
                price: "0.00000015",
              },
            },
          },
        },
      },
    });
    const engKey = await createGatewayKey(orgId, engUser.id);
    const defaultKey = await createGatewayKey(orgId, defaultUser.id);
    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });
    const adminSession = createAdminSession(orgId, admin.id);

    // Seeded Default has `onlyPricedModels: true`: priced `gpt-4o-mini` passes, unpriced model fails.
    const authenticator = new GatewayApiKeyAuthenticator(prisma, {
      resolveCache: new GatewayResolveCache(null),
    });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: defaultKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-a:gpt-4o-mini",
      }),
    ).resolves.toMatchObject({ providerModel: "gpt-4o-mini" });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: defaultKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-a:definitely-unpriced-model-xyz",
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");

    // Engineering gets `*` with `onlyPricedModels: false` -> can call unpriced models.
    await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Engineering all",
      allowedModels: ["*"],
      onlyPricedModels: false,
      assignments: [{ scope: "GROUP", groupId: engGroup.id }],
    });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: engKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-a:definitely-unpriced-model-xyz",
      }),
    ).resolves.toMatchObject({
      providerModel: "definitely-unpriced-model-xyz",
    });

    const policies = await adminCaller.aiGateway.modelAccessPolicies.list({
      orgId,
    });
    const defaultPolicy = policies.policies.find((p) => p.name === "Default")!;
    await adminCaller.aiGateway.modelAccessPolicies.update({
      orgId,
      id: defaultPolicy.id,
      name: defaultPolicy.name,
      allowedModels: ["openai-a:gpt-4o"],
      onlyPricedModels: false,
      assignments: [{ scope: "ORGANIZATION" }],
    });

    const providerService = new GatewayProviderService(prisma, async () => ({
      modelListingDenied: false,
    }));
    const connB = await providerService.create({
      organizationId: orgId,
      name: "openai-b",
      provider: "OPENAI",
      credential: "sk-test-2",
      session: adminSession,
    });

    // Adding a new connection does NOT silently widen an explicit Everyone allowlist.
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: defaultKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: `${connB.name}:gpt-4o-mini`,
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");

    // Cross-connection globs like `*gpt-4o-mini*` must NOT be widened with `<conn>:*` on new connections.
    await adminCaller.aiGateway.modelAccessPolicies.update({
      orgId,
      id: defaultPolicy.id,
      name: defaultPolicy.name,
      allowedModels: ["*gpt-4o-mini*"],
      onlyPricedModels: false,
      assignments: [{ scope: "ORGANIZATION" }],
    });
    const connC = await providerService.create({
      organizationId: orgId,
      name: "openai-c",
      provider: "OPENAI",
      credential: "sk-test-3",
      session: adminSession,
    });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: defaultKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: `${connC.name}:gpt-4o-mini`,
      }),
    ).resolves.toMatchObject({ providerModel: "gpt-4o-mini" });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: defaultKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: `${connC.name}:o3-pro`,
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");
  });

  it("persists allowFastMode and maxReasoningLevel and merges them across overlapping policies", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });

    const orgId = await createOrganization();
    const admin = await createUser("Admin");
    const alice = await createUser("Alice");
    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
    });
    await createOrgMembership(prisma, {
      orgId,
      userId: alice.id,
      role: Role.MEMBER,
    });
    await createOpenAiConnection(orgId, admin.id, "openai-a");
    const aliceKey = await createGatewayKey(orgId, alice.id);
    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });

    const defaultPolicy = (
      await adminCaller.aiGateway.modelAccessPolicies.list({ orgId })
    ).policies[0]!;
    expect(defaultPolicy.allowFastMode).toBe(true);
    expect(defaultPolicy.maxReasoningLevel).toBeNull();

    const updatedDefault =
      await adminCaller.aiGateway.modelAccessPolicies.update({
        orgId,
        id: defaultPolicy.id,
        name: defaultPolicy.name,
        allowedModels: ["*"],
        onlyPricedModels: false,
        allowFastMode: false,
        maxReasoningLevel: "low",
        assignments: [{ scope: "ORGANIZATION" }],
      });
    expect(updatedDefault.allowFastMode).toBe(false);
    expect(updatedDefault.maxReasoningLevel).toBe("low");

    const authenticator = new GatewayApiKeyAuthenticator(prisma);
    const defaultAuth = await authenticator.authenticateRequest({
      fastHashedSecretKey: aliceKey.fastHashedSecretKey,
      apiFormat: "openai.responses",
      model: "openai-a:gpt-5",
    });
    expect(defaultAuth.requestOptions).toEqual({
      allowFastMode: false,
      maxReasoningLevel: "low",
    });

    // Two overlapping specific policies replace Everyone: fast mode ORs, unset cap cannot bypass explicit cap.
    await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Alice capped",
      allowedModels: ["*"],
      onlyPricedModels: false,
      allowFastMode: false,
      maxReasoningLevel: "medium",
      assignments: [{ scope: "USER", userId: alice.id }],
    });
    await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Alice fast",
      allowedModels: ["openai-a:*"],
      onlyPricedModels: false,
      allowFastMode: true,
      maxReasoningLevel: null,
      assignments: [{ scope: "USER", userId: alice.id }],
    });

    const mergedAuth = await authenticator.authenticateRequest({
      fastHashedSecretKey: aliceKey.fastHashedSecretKey,
      apiFormat: "openai.responses",
      model: "openai-a:gpt-5",
    });
    expect(mergedAuth.requestOptions).toEqual({
      allowFastMode: true,
      maxReasoningLevel: "medium",
    });

    // Updating a policy without sending request-option fields (e.g. a stale pre-deploy tab) preserves them.
    const renamedDefault =
      await adminCaller.aiGateway.modelAccessPolicies.update({
        orgId,
        id: defaultPolicy.id,
        name: "Default renamed",
        allowedModels: ["*"],
        onlyPricedModels: false,
        assignments: [{ scope: "ORGANIZATION" }],
      });
    expect(renamedDefault.allowFastMode).toBe(false);
    expect(renamedDefault.maxReasoningLevel).toBe("low");
  });
});
