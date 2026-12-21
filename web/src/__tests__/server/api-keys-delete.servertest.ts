import { randomUUID } from "crypto";
import { type NextApiRequest, type NextApiResponse } from "next";

import { type Role } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { createApiKey } from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { handleDeleteApiKey } from "@/src/ee/features/admin-api/server/projects/projectById/apiKeys/apiKeyById";
import { withPrisma } from "@/src/features/context/withPrisma";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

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
        orgId,
        projectId: projectId,
        id: key.id,
      });

      await expect(exists(key.id)).resolves.toBe(false);
    });

    it("forbids a project member without apiKeys:CUD", async () => {
      const key = await createProjectKey(projectId);

      await expect(
        callerFor(member, "MEMBER", "MEMBER").apiKeys.delete({
          scope: "PROJECT",
          orgId,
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
          orgId,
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

    it("forbids another member", async () => {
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

    it("lets an org admin who manages members delete a member's key", async () => {
      const key = await createUserKey(member);

      await callerFor(otherMember, "ADMIN").apiKeys.delete({
        scope: "USER",
        orgId,
        userId: member,
        id: key.id,
      });

      await expect(exists(key.id)).resolves.toBe(false);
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
        orgId,
        projectId: projectId,
        id: key.id,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(exists(key.id)).resolves.toBe(true);
  });

  it("audits the delete as the caller", async () => {
    const key = await createProjectKey(projectId);

    await callerFor(owner, "OWNER").apiKeys.delete({
      scope: "PROJECT",
      orgId,
      projectId: projectId,
      id: key.id,
    });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { resourceType: "apiKey", resourceId: key.id, action: "delete" },
    });
    expect(audit).toMatchObject({ userId: owner, orgId, projectId });
  });

  describe("public API DELETE", () => {
    it("returns 404 for a key of another project", async () => {
      const key = await createProjectKey(otherProjectId);
      const res = mockResponse();

      await handleDeleteApiKey(
        {} as NextApiRequest,
        res,
        projectId,
        key.id,
        serverContextFor(owner, "OWNER"),
      );

      expect(res.status).toHaveBeenCalledWith(404);
      await expect(exists(key.id)).resolves.toBe(true);
    });

    it("deletes the project's key", async () => {
      const key = await createProjectKey(projectId);
      const res = mockResponse();

      await handleDeleteApiKey(
        {} as NextApiRequest,
        res,
        projectId,
        key.id,
        serverContextFor(owner, "OWNER"),
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true });
      await expect(exists(key.id)).resolves.toBe(false);
    });
  });

  function sessionFor(userId: string, orgRole: Role, projectRole?: Role) {
    return createSession({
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
  }

  function callerFor(userId: string, orgRole: Role, projectRole?: Role) {
    const session = sessionFor(userId, orgRole, projectRole);
    const ctx = createInnerTRPCContext({ session, headers: {} });
    return appRouter.createCaller({ ...ctx, prisma });
  }

  function serverContextFor(userId: string, orgRole: Role) {
    const { principal, policies } = sessionFor(userId, orgRole);
    return withPrisma({ principal, policies });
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

  function createUserKey(userId: string) {
    return createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: UserId(userId),
      role: SystemRoleId("VIEWER"),
      createdBy: UserId(userId),
    });
  }
});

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

function mockResponse() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as NextApiResponse & typeof res;
}
