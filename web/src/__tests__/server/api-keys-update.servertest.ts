import { randomUUID } from "crypto";

import { type Role } from "@langfuse/shared";
import { prisma, type SystemRole } from "@langfuse/shared/src/db";
import { createApiKey } from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

import { cacheResolvedGatewayKey } from "@/src/__tests__/fixtures/gatewayResolveCache";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { env } from "@/src/env.mjs";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

vi.mock("@/src/env.mjs", async (importOriginal) => {
  const actual = await importOriginal<{ env: typeof env }>();
  return { ...actual, env: { ...actual.env } };
});

const originalGatewayCacheEnabled =
  env.LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED;

describe("apiKeys.update", () => {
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
        name: "Update Org",
        projects: {
          create: [
            { id: projectId, name: "Update Project" },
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
    it("lets an org owner rename them", async () => {
      const key = await createOrgKey();

      await expect(
        callerFor(owner, "OWNER").apiKeys.update({
          scope: "ORGANIZATION",
          orgId,
          id: key.id,
          name: "renamed",
        }),
      ).resolves.toEqual({ id: key.id, name: "renamed" });

      await expect(nameOf(key.id)).resolves.toBe("renamed");
    });

    it("forbids an org admin without organization:CRUD_apiKeys", async () => {
      const key = await createOrgKey();

      await expect(
        callerFor(member, "ADMIN").apiKeys.update({
          scope: "ORGANIZATION",
          orgId,
          id: key.id,
          name: "renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(nameOf(key.id)).resolves.toBe("original");
    });

    it.each(["AI_GATEWAY_INFERENCE", "AI_GATEWAY"] as const)(
      "rejects a blank name on a %s gateway key",
      async (role) => {
        const key = await createOrgKey(role);

        await expect(
          callerFor(owner, "OWNER").apiKeys.update({
            scope: "ORGANIZATION",
            orgId,
            id: key.id,
            name: "  ",
          }),
        ).rejects.toMatchObject({ code: "BAD_REQUEST" });
        await expect(nameOf(key.id)).resolves.toBe("original");
      },
    );

    it("accepts a blank name on a non-gateway key", async () => {
      const key = await createOrgKey();

      await callerFor(owner, "OWNER").apiKeys.update({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
        name: "",
      });

      await expect(nameOf(key.id)).resolves.toBe("");
    });

    it("evicts a renamed gateway key from the gateway cache", async () => {
      Object.assign(env, { LANGFUSE_AI_GATEWAY_CACHE_RESOLVE_ENABLED: "true" });
      const key = await createOrgKey("AI_GATEWAY_INFERENCE");
      const isCached = await cacheResolvedGatewayKey({
        orgId,
        apiKeyId: key.id,
        name: "original",
      });
      await expect(isCached()).resolves.toBe(true);

      await callerFor(owner, "OWNER").apiKeys.update({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
        name: "renamed",
      });

      await expect(isCached()).resolves.toBe(false);
    });
  });

  describe("project keys", () => {
    it("lets a project admin rename them", async () => {
      const key = await createProjectKey(projectId);

      await callerFor(member, "MEMBER", "ADMIN").apiKeys.update({
        scope: "PROJECT",
        projectId: projectId,
        id: key.id,
        name: "renamed",
      });

      await expect(nameOf(key.id)).resolves.toBe("renamed");
    });

    it("forbids a project member without apiKeys:CUD", async () => {
      const key = await createProjectKey(projectId);

      await expect(
        callerFor(member, "MEMBER", "MEMBER").apiKeys.update({
          scope: "PROJECT",
          projectId: projectId,
          id: key.id,
          name: "renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(nameOf(key.id)).resolves.toBe("original");
    });

    it("forbids an admin of another project", async () => {
      const key = await createProjectKey(otherProjectId);

      await expect(
        callerFor(member, "MEMBER", "ADMIN").apiKeys.update({
          scope: "PROJECT",
          projectId: otherProjectId,
          id: key.id,
          name: "renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(nameOf(key.id)).resolves.toBe("original");
    });
  });

  describe("user keys", () => {
    it("lets the bound user rename their own key", async () => {
      const key = await createUserKey(member);

      await callerFor(member, "VIEWER").apiKeys.update({
        scope: "USER",
        userId: member,
        orgId,
        id: key.id,
        name: "renamed",
      });

      await expect(nameOf(key.id)).resolves.toBe("renamed");
    });

    it("forbids another member", async () => {
      const key = await createUserKey(member);

      await expect(
        callerFor(otherMember, "ADMIN").apiKeys.update({
          scope: "USER",
          userId: member,
          orgId,
          id: key.id,
          name: "renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(nameOf(key.id)).resolves.toBe("original");
    });

    it("forbids an org owner renaming a member's key", async () => {
      const key = await createUserKey(member);

      await expect(
        callerFor(owner, "OWNER").apiKeys.update({
          scope: "USER",
          userId: member,
          orgId,
          id: key.id,
          name: "renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(nameOf(key.id)).resolves.toBe("original");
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
      name: "original",
    });

    await expect(
      callerFor(owner, "OWNER").apiKeys.update({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
        name: "renamed",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(nameOf(key.id)).resolves.toBe("original");
    await prisma.organization.delete({ where: { id: otherOrgId } });
  });

  it("returns NOT_FOUND for an in-app agent key", async () => {
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(owner),
      name: "original",
      isInAppAgentKey: true,
    });

    await expect(
      callerFor(owner, "OWNER").apiKeys.update({
        scope: "PROJECT",
        projectId,
        id: key.id,
        name: "renamed",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(nameOf(key.id)).resolves.toBe("original");
  });

  it("returns NOT_FOUND when the input names another scope than the key's", async () => {
    const key = await createProjectKey(projectId);

    await expect(
      callerFor(owner, "OWNER").apiKeys.update({
        scope: "ORGANIZATION",
        orgId,
        id: key.id,
        name: "renamed",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(nameOf(key.id)).resolves.toBe("original");
  });

  it("audits the rename as the caller", async () => {
    const key = await createProjectKey(projectId);

    await callerFor(owner, "OWNER").apiKeys.update({
      scope: "PROJECT",
      projectId,
      id: key.id,
      name: "renamed",
    });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { resourceType: "apiKey", resourceId: key.id, action: "update" },
    });
    expect(audit).toMatchObject({ userId: owner, orgId, projectId });
    expect(JSON.parse(audit.before ?? "null")).toEqual({ note: "original" });
    expect(JSON.parse(audit.after ?? "null")).toEqual({ note: "renamed" });
  });

  describe("legacy updateName procedures", () => {
    it("renames a project key through projectApiKeys.updateName", async () => {
      const key = await createProjectKey(projectId);

      await expect(
        callerFor(owner, "OWNER").projectApiKeys.updateName({
          projectId,
          keyId: key.id,
          name: "renamed",
        }),
      ).resolves.toBeUndefined();

      await expect(nameOf(key.id)).resolves.toBe("renamed");
    });

    it("renames an org key through organizationApiKeys.updateName", async () => {
      const key = await createOrgKey();

      await expect(
        callerFor(owner, "OWNER").organizationApiKeys.updateName({
          orgId,
          keyId: key.id,
          name: "renamed",
        }),
      ).resolves.toBeUndefined();

      await expect(nameOf(key.id)).resolves.toBe("renamed");
    });

    it("forbids renaming a member's user key through organizationApiKeys.updateName", async () => {
      const key = await createUserKey(member);

      await expect(
        callerFor(owner, "OWNER").organizationApiKeys.updateName({
          orgId,
          keyId: key.id,
          name: "renamed",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(nameOf(key.id)).resolves.toBe("original");
    });
  });

  function callerFor(userId: string, orgRole: Role, projectRole?: Role) {
    const session = createSession({
      user: { id: userId },
      organizations: [
        {
          id: orgId,
          role: orgRole,
          projects: [
            { id: projectId, role: projectRole ?? orgRole },
            { id: otherProjectId, role: orgRole },
          ],
        },
      ],
    });
    const ctx = createInnerTRPCContext({ session, headers: {} });
    return appRouter.createCaller({ ...ctx, prisma });
  }

  function createOrgKey(role: SystemRole = "LEGACY_ORGANIZATION_API_KEY") {
    return createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: OrganizationId(orgId),
      role: SystemRoleId(role),
      createdBy: UserId(owner),
      name: "original",
    });
  }

  function createProjectKey(keyProjectId: string) {
    return createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(keyProjectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(owner),
      name: "original",
    });
  }

  function createUserKey(userId: string) {
    return createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: UserId(userId),
      role: SystemRoleId("VIEWER"),
      createdBy: UserId(userId),
      name: "original",
    });
  }
});

async function createUser(label: string) {
  const user = await prisma.user.create({
    data: { email: `api-key-update-${label}-${randomUUID()}@example.test` },
  });
  return user.id;
}

async function nameOf(apiKeyId: string) {
  const apiKey = await prisma.apiKey.findUniqueOrThrow({
    where: { id: apiKeyId },
  });
  return apiKey.note;
}
