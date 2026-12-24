import { randomUUID } from "crypto";

import { type Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { createApiKey } from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

import { cacheResolvedGatewayKey } from "@/src/__tests__/fixtures/gatewayResolveCache";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { authenticator } from "@/src/features/apiKeys/server/authenticator";
import { AuthenticatorCache } from "@/src/features/apiKeys/server/authenticatorCache";
import { parseAuthorizationHeader } from "@/src/features/apiKeys/fns/parseAuthorizationHeader";
import { env } from "@/src/env.mjs";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

vi.mock("@/src/env.mjs", async (importOriginal) => {
  const actual = await importOriginal<{ env: typeof env }>();
  return { ...actual, env: { ...actual.env } };
});

const originalGatewayCacheEnabled =
  env.LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED;

describe("apiKeys.delete", () => {
  let orgId: string;
  let projectId: string;
  let otherProjectId: string;
  let owner: string;
  let member: string;
  let otherMember: string;

  beforeEach(async () => {
    orgId = randomUUID();
    projectId = randomUUID();
    otherProjectId = randomUUID();
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "Delete Org",
        projects: {
          create: [
            { id: projectId, name: "Delete Project" },
            { id: otherProjectId, name: "Other Project" },
          ],
        },
      },
    });
    [owner, member, otherMember] = await Promise.all(
      ["owner", "member", "other"].map(createUser),
    );
  });

  afterEach(async () => {
    Object.assign(env, {
      LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED: originalGatewayCacheEnabled,
    });
    await prisma.organization.delete({ where: { id: orgId } });
    await prisma.user.deleteMany({
      where: { id: { in: [owner, member, otherMember] } },
    });
  });

  describe("organization keys", () => {
    it("lets an org owner delete them", async () => {
      const key = await createOrgKey();

      await callerFor(owner, "OWNER").apiKeys.delete({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
      });

      await expect(exists(key.id)).resolves.toBe(false);
    });

    it("forbids an org admin without organization:CRUD_apiKeys", async () => {
      const key = await createOrgKey();

      await expect(
        callerFor(member, "ADMIN").apiKeys.delete({
          scope: "ORGANIZATION",
          orgId,
          id: key.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(exists(key.id)).resolves.toBe(true);
    });
  });

  describe("project keys", () => {
    it("lets a project admin delete them", async () => {
      const key = await createProjectKey(projectId);

      await callerFor(member, "MEMBER", "ADMIN").apiKeys.delete({
        scope: "PROJECT",
        projectId: projectId,
        id: key.id,
      });

      await expect(exists(key.id)).resolves.toBe(false);
      await expect(
        prisma.roleAssignment.count({ where: { apiKeyId: key.id } }),
      ).resolves.toBe(0);
    });

    it("forbids a project member without apiKeys:CUD", async () => {
      const key = await createProjectKey(projectId);

      await expect(
        callerFor(member, "MEMBER", "MEMBER").apiKeys.delete({
          scope: "PROJECT",
          projectId: projectId,
          id: key.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(exists(key.id)).resolves.toBe(true);
    });

    it("forbids an admin of another project", async () => {
      const key = await createProjectKey(otherProjectId);

      await expect(
        callerFor(member, "MEMBER", "ADMIN").apiKeys.delete({
          scope: "PROJECT",
          projectId: otherProjectId,
          id: key.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(exists(key.id)).resolves.toBe(true);
    });
  });

  describe("user keys", () => {
    it("lets the bound user delete their own key", async () => {
      const key = await createUserKey(member);

      await callerFor(member, "VIEWER").apiKeys.delete({
        scope: "USER",
        orgId,
        userId: member,
        id: key.id,
      });

      await expect(exists(key.id)).resolves.toBe(false);
    });

    it("forbids a member deleting another member's key", async () => {
      const key = await createUserKey(member);

      await expect(
        callerFor(otherMember, "MEMBER").apiKeys.delete({
          scope: "USER",
          orgId,
          userId: member,
          id: key.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(exists(key.id)).resolves.toBe(true);
    });

    it("returns NOT_FOUND when the key is bound to another user", async () => {
      const key = await createUserKey(member);

      await expect(
        callerFor(otherMember, "MEMBER").apiKeys.delete({
          scope: "USER",
          orgId,
          userId: otherMember,
          id: key.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(exists(key.id)).resolves.toBe(true);
    });

    it("forbids an org admin deleting a member's key", async () => {
      const key = await createUserKey(member);

      await expect(
        callerFor(otherMember, "ADMIN").apiKeys.delete({
          scope: "USER",
          orgId,
          userId: member,
          id: key.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(exists(key.id)).resolves.toBe(true);
    });

    it("lets an org owner delete a member's key", async () => {
      const key = await createUserKey(member);

      await callerFor(owner, "OWNER").apiKeys.delete({
        scope: "USER",
        orgId,
        userId: member,
        id: key.id,
      });

      await expect(exists(key.id)).resolves.toBe(false);
    });
  });

  it("returns NOT_FOUND for a key of another organization", async () => {
    const otherOrgId = randomUUID();
    await prisma.organization.create({
      data: { id: otherOrgId, name: "Other Org" },
    });
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(otherOrgId),
      scope: OrganizationId(otherOrgId),
      role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
      createdBy: UserId(owner),
    });

    await expect(
      callerFor(owner, "OWNER").apiKeys.delete({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(exists(key.id)).resolves.toBe(true);
    await prisma.organization.delete({ where: { id: otherOrgId } });
  });

  it("returns NOT_FOUND for a project key claimed under another project", async () => {
    const key = await createProjectKey(projectId);

    await expect(
      callerFor(member, "MEMBER", "MEMBER", "ADMIN").apiKeys.delete({
        scope: "PROJECT",
        projectId: otherProjectId,
        id: key.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(exists(key.id)).resolves.toBe(true);
  });

  it("returns NOT_FOUND for a user key claimed as an organization key", async () => {
    const key = await createUserKey(member);

    await expect(
      callerFor(owner, "OWNER").apiKeys.delete({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(exists(key.id)).resolves.toBe(true);
  });

  it("returns NOT_FOUND for a gateway key", async () => {
    const key = await createOrgKey();
    await prisma.gatewayApiKeyAssociation.create({
      data: { apiKeyId: key.id, metadata: {} },
    });

    await expect(
      callerFor(owner, "OWNER").apiKeys.delete({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(exists(key.id)).resolves.toBe(true);
  });

  it("returns NOT_FOUND for an in-app agent key", async () => {
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(owner),
      isInAppAgentKey: true,
    });

    await expect(
      callerFor(owner, "OWNER").apiKeys.delete({
        scope: "PROJECT",
        projectId: projectId,
        id: key.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(exists(key.id)).resolves.toBe(true);
  });

  it("audits the delete as the caller", async () => {
    const key = await createProjectKey(projectId);
    const { fastHashedSecretKey } = await prisma.apiKey.findUniqueOrThrow({
      where: { id: key.id },
    });

    await callerFor(owner, "OWNER").apiKeys.delete({
      scope: "PROJECT",
      projectId: projectId,
      id: key.id,
    });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { resourceType: "apiKey", resourceId: key.id, action: "delete" },
    });
    expect(audit).toMatchObject({
      userId: owner,
      userOrgRole: SystemRoleId("OWNER"),
      orgId,
      projectId,
    });
    const before = JSON.parse(audit.before!);
    expect(before.fastHashedSecretKey).toBe(fastHashedSecretKey);
    expect(before).not.toHaveProperty("hashedSecretKey");
  });

  it("keeps a deleted key rejected when a request that read it before the delete caches it afterwards", async () => {
    const key = await createProjectKey(projectId);
    const authorization = `Basic ${Buffer.from(`${key.publicKey}:${key.secretKey}`).toString("base64")}`;
    const authenticate = () =>
      authenticator.authenticate({ headers: { authorization } });
    await expect(authenticate()).resolves.toMatchObject({ success: true });
    const credential = parseAuthorizationHeader(authorization);
    const staleContext = await new AuthenticatorCache().get(credential);
    expect(staleContext).not.toBeNull();

    await callerFor(owner, "OWNER").apiKeys.delete({
      scope: "PROJECT",
      projectId,
      id: key.id,
    });
    await new AuthenticatorCache().set(credential, staleContext!);

    await expect(authenticate()).resolves.toMatchObject({ success: false });
  });

  it("stops a deleted gateway key from resolving through the gateway cache", async () => {
    Object.assign(env, { LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED: "true" });
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: OrganizationId(orgId),
      role: SystemRoleId("AI_GATEWAY_INFERENCE"),
      createdBy: UserId(owner),
      name: "Cached gateway key",
    });
    const isCached = await cacheResolvedGatewayKey({
      orgId,
      apiKeyId: key.id,
      name: "Cached gateway key",
    });
    await expect(isCached()).resolves.toBe(true);

    await callerFor(owner, "OWNER").apiKeys.delete({
      scope: "ORGANIZATION",
      orgId,
      id: key.id,
    });

    await expect(isCached()).resolves.toBe(false);
  });

  it("lets an owner on a plan without admin-api still list and revoke existing org keys", async () => {
    const key = await createOrgKey();
    const caller = callerForSession(
      createSession({
        user: { id: owner },
        organizations: [{ id: orgId, role: "OWNER", plan: "cloud:hobby" }],
      }),
    );

    const { apiKeys } = await caller.apiKeys.list({
      orgId,
      scopes: ["ORGANIZATION"],
      page: 0,
      limit: 50,
    });
    expect(apiKeys.map(({ id }) => id)).toContain(key.id);
    await caller.apiKeys.delete({ scope: "ORGANIZATION", orgId, id: key.id });

    await expect(exists(key.id)).resolves.toBe(false);
  });

  function sessionFor(
    userId: string,
    orgRole: Role,
    projectRole?: Role,
    otherProjectRole?: Role,
  ) {
    return createSession({
      user: { id: userId },
      organizations: [
        {
          id: orgId,
          role: orgRole,
          projects: [
            { id: projectId, role: projectRole ?? orgRole },
            { id: otherProjectId, role: otherProjectRole ?? orgRole },
          ],
        },
      ],
    });
  }

  function callerFor(
    userId: string,
    orgRole: Role,
    projectRole?: Role,
    otherProjectRole?: Role,
  ) {
    return callerForSession(
      sessionFor(userId, orgRole, projectRole, otherProjectRole),
    );
  }

  function createOrgKey() {
    return createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: OrganizationId(orgId),
      role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
      createdBy: UserId(owner),
    });
  }

  function createProjectKey(keyProjectId: string) {
    return createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(keyProjectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(owner),
    });
  }

  async function createUserKey(userId: string) {
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: UserId(userId),
      role: SystemRoleId("AI_GATEWAY_INFERENCE"),
      createdBy: UserId(userId),
    });
    await prisma.gatewayApiKeyAssociation.create({
      data: { apiKeyId: key.id, metadata: {} },
    });
    return key;
  }
});

function callerForSession(session: ReturnType<typeof createSession>) {
  const ctx = createInnerTRPCContext({ session, headers: {} });
  return appRouter.createCaller({ ...ctx, prisma });
}

async function createUser(label: string) {
  const user = await prisma.user.create({
    data: { email: `api-key-delete-${label}-${randomUUID()}@example.test` },
  });
  return user.id;
}

async function exists(apiKeyId: string) {
  const apiKey = await prisma.apiKey.findUnique({ where: { id: apiKeyId } });
  return apiKey !== null;
}
