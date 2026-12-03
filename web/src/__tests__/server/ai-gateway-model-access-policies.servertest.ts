import { randomUUID } from "crypto";
import { encrypt } from "@langfuse/shared/encryption";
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
    data: { id: randomUUID(), name: "Model access policy test" },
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

const createOpenAiConnection = async (orgId: string, name = "openai-prod") =>
  prisma.gatewayAiConnection.create({
    data: {
      organizationId: orgId,
      name,
      provider: "OPENAI",
      encryptedCredential: encrypt("sk-test-credential"),
      displaySecret: "sk-...test",
      status: "ENABLED",
    },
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

  it("enforces Default exclusions, additive Group/User/API-key policies, per-key narrowing, and fail-closed group deletion", async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_ENABLED: "true",
      LANGFUSE_AI_GATEWAY_DEPLOYED: "true",
    });

    const orgId = await createOrganization();
    const admin = await createUser("Admin");
    const alice = await createUser("Alice");
    const bob = await createUser("Bob");
    const carol = await createUser("Carol");

    await createOrgMembership(prisma, {
      orgId,
      userId: admin.id,
      role: Role.OWNER,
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

    const group = await prisma.group.create({
      data: {
        orgId,
        displayName: "Engineering",
        source: "MANUAL",
        members: { create: { orgMembershipId: aliceMembership.id } },
      },
    });

    await createOpenAiConnection(orgId, "openai-prod");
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

    // Untouched org: everyone can access all enabled models.
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: carolKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:o3-pro",
      }),
    ).resolves.toMatchObject({ providerModel: "o3-pro" });

    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });

    // Create "Frontier models" and atomically exclude its patterns from Default.
    await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Frontier models",
      allowedModels: ["openai-prod:o3*"],
      assignments: [
        { scope: "GROUP", groupId: group.id },
        { scope: "USER", userId: bob.id },
        { scope: "API_KEY", apiKeyId: serviceKey.id },
      ],
      excludeFromDefault: true,
    });

    // Default now excludes `openai-prod:o3*` while keeping `gpt-4o-mini` open.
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

    // Alice (group), Bob (user), and serviceKey (API key) are allowed `o3-pro`.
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

    // Deleting the group cascades its assignment and fails closed for Alice.
    await prisma.group.delete({ where: { id: group.id } });
    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: aliceKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-prod:o3-pro",
      }),
    ).rejects.toThrow("Model is not allowed for this provider connection");
  });

  it("supports strict allow-list Default (`[]`) and rewrites connection names on rename", async () => {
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

    const conn = await createOpenAiConnection(orgId, "openai-old");
    const memberKey = await createGatewayKey(orgId, member.id);
    const adminCaller = createCaller({
      orgId,
      userId: admin.id,
      role: Role.OWNER,
      plan: "cloud:enterprise",
    });

    // Lock Default down to allow-list (`[]`).
    await adminCaller.aiGateway.modelAccessPolicies.updateDefault({
      orgId,
      allowedModels: [],
    });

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

    // Grant member access to `openai-old:gpt-4o*`.
    await adminCaller.aiGateway.modelAccessPolicies.create({
      orgId,
      name: "Basic",
      allowedModels: ["openai-old:gpt-4o*"],
      assignments: [{ scope: "USER", userId: member.id }],
    });

    // Rename the connection and verify policy patterns rewrite atomically.
    const adminSession = createSession({
      user: { id: admin.id },
      organizations: [
        { id: orgId, name: "Model access policy test", role: Role.OWNER },
      ],
    });
    await new GatewayProviderService(prisma, async () => ({
      modelListingDenied: false,
    })).update({
      organizationId: orgId,
      id: conn.id,
      name: "openai-new",
      session: { ...adminSession, orgId },
    });

    await expect(
      authenticator.authenticateRequest({
        fastHashedSecretKey: memberKey.fastHashedSecretKey,
        apiFormat: "openai.responses",
        model: "openai-new:gpt-4o-mini",
      }),
    ).resolves.toMatchObject({ providerModel: "gpt-4o-mini" });
  });

  it("blocks GROUP policy assignments without the groups entitlement", async () => {
    Object.assign(env, { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "EU" });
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

    await expect(
      proCaller.aiGateway.modelAccessPolicies.create({
        orgId,
        name: "Pro group policy",
        allowedModels: ["openai:gpt-4o"],
        assignments: [{ scope: "GROUP", groupId: group.id }],
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
